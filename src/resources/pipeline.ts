import { request } from "@/apis/request";
import {
  createEmptyResults,
  normalizeHeader,
  type ImportResults,
} from "@/internalTypes/common";
import type { ProcessedRow } from "@/internalTypes/importConfig";
import type { Code } from "@/types/base/code/code";
import valueSetApi from "@/types/valueSet/valueSetApi";
import { sendBatch } from "@/Utils/batchWrites";
import { parseCsvText } from "@/Utils/csv";
import { toCsvString } from "@/Utils/export";
import { batchFetchAll } from "@/Utils/importHelpers";
import { BATCH_LIMIT, runBatchedWrites } from "@/Utils/runBatchedWrites";

import {
  columnsOf,
  type ImportCtx,
  type ImportRow,
  type ResourceSpec,
} from "./spec";

// Specs are stored with their own R/P; the pipeline only passes them through.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySpec = ResourceSpec<any, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = ProcessedRow<ImportRow<any>>;

export type Outcome =
  | { status: "created" | "updated" | "skipped" }
  | { status: "failed"; reason: string };

const message = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

export function parseInput(
  text: string,
  spec: AnySpec,
  ctx: ImportCtx,
): { error: string } | { rows: Row[] } {
  const { headers, rows } = parseCsvText(text);
  if (headers.length === 0) return { error: "CSV is empty or missing headers" };

  const index = new Map(headers.map((h, i) => [normalizeHeader(h), i]));
  const missing = spec.required.filter((c) => !index.has(normalizeHeader(c)));
  if (missing.length > 0) {
    return { error: `Missing required headers: ${missing.join(", ")}` };
  }

  const columns = columnsOf(spec);
  return {
    rows: rows.map((cells, i) => {
      const record = Object.fromEntries(
        columns.map((c) => {
          const at = index.get(normalizeHeader(c));
          return [c, at === undefined ? "" : (cells[at] ?? "").trim()];
        }),
      );
      const { data, errors } = spec.parse(record, ctx);
      return {
        rowIndex: i + 2, // 1-indexed, after the header row
        raw: cells,
        errors,
        data: { record, key: record[spec.keyColumn], payload: data },
      };
    }),
  };
}

export async function validate(
  rows: Row[],
  spec: AnySpec,
  ctx: ImportCtx,
): Promise<Row[]> {
  const extra = new Map<string, string[]>();
  const add = (key: string, reason: string) =>
    extra.set(key, [...(extra.get(key) ?? []), reason]);

  const rowsByKey = new Map<string, number[]>();
  for (const row of rows) {
    rowsByKey.set(row.data.key, [
      ...(rowsByKey.get(row.data.key) ?? []),
      row.rowIndex,
    ]);
  }
  const duplicates = new Map<Row, string>();
  for (const row of rows) {
    const same = rowsByKey.get(row.data.key)!;
    if (row.data.key && same.length > 1)
      duplicates.set(
        row,
        `Duplicate ${spec.keyColumn} "${row.data.key}" (rows ${same.join(", ")})`,
      );
  }

  const valid = rows.filter((r) => r.errors.length === 0).map((r) => r.data);
  for (const { key, reason } of (await spec.validate?.(valid, ctx)) ?? []) {
    add(key, reason);
  }

  return rows.map((row) => {
    const more = [
      ...(duplicates.has(row) ? [duplicates.get(row)!] : []),
      ...(extra.get(row.data.key) ?? []),
    ];
    return more.length ? { ...row, errors: [...row.errors, ...more] } : row;
  });
}

export async function upsert(
  spec: AnySpec,
  rows: Row[],
  ctx: ImportCtx,
  onProgress: (done: number) => void,
): Promise<Outcome[]> {
  let existing: Map<string, unknown>;
  try {
    const { route, pathParams, queryParams } = spec.listRequest(ctx);
    const items = await batchFetchAll(route, { pathParams, queryParams });
    existing = new Map(items.map((item) => [spec.keyOf(item), item]));
    ctx = {
      ...ctx,
      ...(await spec.prepare?.(
        rows.map((r) => r.data),
        ctx,
      )),
    };
  } catch (error) {
    const reason = `Couldn't prepare the import: ${message(error, "request failed")}`;
    return rows.map(() => ({ status: "failed", reason }));
  }

  const outcomes: Outcome[] = new Array(rows.length);
  const writes = rows.flatMap((r, i) => {
    const request = spec.write(
      { record: r.data.record, payload: r.data.payload },
      existing.get(r.data.key),
      ctx,
    );
    if (request) return [{ i, request }];
    outcomes[i] = { status: "skipped" };
    return [];
  });
  onProgress(rows.length - writes.length);

  for (let start = 0; start < writes.length; start += BATCH_LIMIT) {
    const chunk = writes.slice(start, start + BATCH_LIMIT);
    const results = await runBatchedWrites(
      chunk.map((w) => w.request),
      sendBatch,
    );
    results.forEach((result, k) => {
      const { i } = chunk[k];
      outcomes[i] = result.ok
        ? { status: existing.has(rows[i].data.key) ? "updated" : "created" }
        : { status: "failed", reason: result.reason };
    });
    onProgress(rows.length - writes.length + start + chunk.length);
  }
  return outcomes;
}

export function summarize(rows: Row[], outcomes: Outcome[]): ImportResults {
  const results = createEmptyResults();
  outcomes.forEach((outcome, i) => {
    results.processed++;
    results[outcome.status]++;
    if (outcome.status === "failed") {
      results.failures.push({
        rowIndex: rows[i].rowIndex,
        identifier: rows[i].data.key,
        reason: outcome.reason,
      });
    }
  });
  return results;
}

export function resultsCsv(spec: AnySpec, rows: Row[], outcomes: Outcome[]) {
  const columns = columnsOf(spec);
  return toCsvString(
    ["row", ...columns, "import_status", "import_error"],
    rows.map((row, i) => [
      String(row.rowIndex),
      ...columns.map((c) => row.data.record[c]),
      outcomes[i].status,
      outcomes[i].status === "failed" ? outcomes[i].reason : "",
    ]),
  );
}

export async function validateCodes<P>(
  rows: ImportRow<P>[],
  codesOf: (payload: P) => [label: string, code: Code | null | undefined][],
): Promise<{ key: string; reason: string }[]> {
  const sig = (c: Code) => `${c.system} | ${c.code}`;
  const unique = new Map<string, Code>();
  for (const row of rows) {
    for (const [, c] of codesOf(row.payload as P)) {
      if (c?.system && c.code) unique.set(sig(c), c);
    }
  }

  const invalid = new Set<string>();
  await Promise.all(
    [...unique].map(([s, c]) =>
      request(valueSetApi.lookup, {
        body: { system: c.system, code: c.code },
        silent: true,
      }).catch(() => invalid.add(s)),
    ),
  );

  return rows.flatMap((row) =>
    codesOf(row.payload as P)
      .filter(([, c]) => c?.system && c.code && invalid.has(sig(c)))
      .map(([label, c]) => ({
        key: row.key,
        reason: `Invalid code: ${label} (${sig(c!)})`,
      })),
  );
}
