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
import { runBatchedWrites, type WriteRequest } from "@/Utils/runBatchedWrites";

import {
  columnsOf,
  type CsvRecord,
  type ImportCtx,
  type ImportRow,
  type InputFile,
  type InputRow,
  type ReadResult,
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

/** Rows as records keyed by `columns`; fails when a required column is missing. */
export function recordsFrom(
  headers: string[],
  rows: string[][],
  required: readonly string[],
  columns: readonly string[],
): { error: string } | { records: CsvRecord[] } {
  const index = new Map(headers.map((h, i) => [normalizeHeader(h), i]));
  const missing = required.filter((c) => !index.has(normalizeHeader(c)));
  if (missing.length > 0) {
    return { error: `Missing required headers: ${missing.join(", ")}` };
  }
  return {
    records: rows.map((cells) =>
      Object.fromEntries(
        columns.map((c) => {
          const at = index.get(normalizeHeader(c));
          return [c, at === undefined ? "" : (cells[at] ?? "").trim()];
        }),
      ),
    ),
  };
}

export function readRecords(files: InputFile[], spec: AnySpec): ReadResult {
  if (spec.combine) return spec.combine(files);
  if (files.length !== 1) return { error: "Upload one CSV file" };

  const { headers, rows } = parseCsvText(files[0].text);
  if (headers.length === 0) return { error: "CSV is empty or missing headers" };

  if (spec.legacy?.detect(headers)) {
    try {
      const records = spec.legacy.convert(headers, rows);
      return {
        rows: records.map((record, i) => ({
          record,
          rowIndex: i + 2,
          raw: Object.values(record),
        })),
        notice: spec.legacy.note,
      };
    } catch (error) {
      return { error: message(error, "Couldn't read this CSV") };
    }
  }

  const read = recordsFrom(headers, rows, spec.required, columnsOf(spec));
  if ("error" in read) return read;
  return {
    rows: read.records.map((record, i) => ({
      record,
      rowIndex: i + 2, // 1-indexed, after the header row
      raw: rows[i],
    })),
  };
}

export function parseRows(
  input: InputRow[],
  spec: AnySpec,
  ctx: ImportCtx,
): Row[] {
  return input.map(({ record, rowIndex, raw, groups }) => {
    const { data, errors } = spec.parse(record, ctx, groups);
    return {
      rowIndex,
      raw,
      errors,
      data: {
        record,
        key: spec.rowKey
          ? spec.rowKey(record)
          : spec.hierarchy
            ? hierarchyKey(record[spec.keyColumn])
            : record[spec.keyColumn],
        payload: data,
      },
    };
  });
}

/** Hierarchy ids are file-local, so "B1" and "b1" are the same row */
const hierarchyKey = (id: string | undefined) => (id ?? "").toLowerCase();

function hierarchyErrors(rows: Row[], parentColumn: string) {
  const parentOf = new Map(
    rows.map((r) => [r.data.key, hierarchyKey(r.data.record[parentColumn])]),
  );
  const errors = new Map<string, string>();
  for (const [key, parent] of parentOf) {
    if (!parent) continue;
    if (!parentOf.has(parent)) {
      errors.set(key, `Parent "${parent}" not found in the file`);
      continue;
    }
    const path = [key];
    for (let at = parent; at; at = parentOf.get(at) ?? "") {
      if (at === key) {
        errors.set(key, `Circular reference: ${[...path, key].join(" → ")}`);
        break;
      }
      if (path.length > parentOf.size) break; // cycle above this row
      path.push(at);
    }
  }
  return errors;
}

export async function validate(
  rows: Row[],
  spec: AnySpec,
  ctx: ImportCtx,
): Promise<{ rows: Row[]; lookups?: ImportCtx["lookups"] }> {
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

  if (spec.hierarchy) {
    for (const [key, reason] of hierarchyErrors(
      rows,
      spec.hierarchy.parentColumn,
    )) {
      add(key, reason);
    }
  }

  const valid = rows.filter((r) => r.errors.length === 0).map((r) => r.data);
  const checked = await spec.validate?.(valid, ctx);
  for (const { key, reason } of checked?.errors ?? []) add(key, reason);

  const checkedRows = rows.map((row) => {
    const more = [
      ...(duplicates.has(row) ? [duplicates.get(row)!] : []),
      ...(extra.get(row.data.key) ?? []),
    ];
    return more.length ? { ...row, errors: [...row.errors, ...more] } : row;
  });
  return { rows: checkedRows, lookups: checked?.lookups };
}

export async function upsert(
  spec: AnySpec,
  rows: Row[],
  ctx: ImportCtx,
  onProgress: (done: number) => void,
): Promise<Outcome[]> {
  let existing: Map<string, unknown>;
  try {
    const items = spec.existing
      ? await spec.existing(
          rows.map((r) => r.data),
          ctx,
        )
      : await batchFetchAll(
          spec.listRequest!(ctx).route,
          spec.listRequest!(ctx),
        );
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
  const parentColumn = spec.hierarchy?.parentColumn;
  const parentOf = (r: Row) =>
    parentColumn ? hierarchyKey(r.data.record[parentColumn]) : "";
  const byKey = new Map(rows.map((r) => [r.data.key, r]));
  const depth = new Map<Row, number>();
  const depthOf = (r: Row): number => {
    if (!depth.has(r)) {
      const parent = parentOf(r) ? byKey.get(parentOf(r)) : undefined;
      depth.set(r, parent ? depthOf(parent) + 1 : 0);
    }
    return depth.get(r)!;
  };
  const levels: number[][] = [];
  rows.forEach((r, i) => (levels[depthOf(r)] ??= []).push(i));

  const ids = new Map<string, string>();
  const rowIds: string[] = [];
  let done = 0;
  for (const level of levels) {
    const writes: { i: number; request: WriteRequest; found: unknown }[] = [];
    for (const i of level) {
      const { record, key, payload } = rows[i].data;
      const parent = parentOf(rows[i]);
      const parentId = parent ? ids.get(parent) : undefined;
      if (parent && !parentId) {
        outcomes[i] = {
          status: "failed",
          reason: `Parent "${parent}" wasn't imported`,
        };
        continue;
      }
      const rowCtx = { ...ctx, parentId };
      const found = existing.get(
        spec.matchKey ? spec.matchKey(record, rowCtx) : key,
      );
      if (found) ids.set(key, idOf(found));
      try {
        const request = spec.write({ record, payload }, found, rowCtx);
        if (request) writes.push({ i, request, found });
        else outcomes[i] = { status: "skipped" };
      } catch (error) {
        outcomes[i] = { status: "failed", reason: message(error, "Failed") };
      }
    }

    const results = await runBatchedWrites(
      writes.map((w) => w.request),
      sendBatch,
    );
    const followUps: { i: number; request: WriteRequest }[] = [];
    results.forEach((result, k) => {
      const { i, found } = writes[k];
      if (!result.ok) {
        outcomes[i] = { status: "failed", reason: result.reason };
        return;
      }
      outcomes[i] = { status: found ? "updated" : "created" };
      const id = idOf(result.data);
      if (!id) return;
      ids.set(rows[i].data.key, id);
      rowIds[i] = id;
      if (!found) {
        spec
          .afterCreate?.(rows[i].data.record, id, ctx)
          .forEach((request) => followUps.push({ i, request }));
      }
    });
    (
      await runBatchedWrites(
        followUps.map((f) => f.request),
        sendBatch,
      )
    ).forEach((result, k) => {
      if (!result.ok) {
        outcomes[followUps[k].i] = {
          status: "failed",
          reason: `Created, but a follow-up write failed: ${result.reason}`,
        };
      }
    });

    done += level.length;
    onProgress(done);
  }

  if (spec.finish) {
    const created = rows.flatMap((r, i) =>
      outcomes[i].status === "created"
        ? [{ i, record: r.data.record, id: rowIds[i] ?? "" }]
        : [],
    );
    let reasons: (string | undefined)[];
    try {
      reasons = await spec.finish(created, ctx);
    } catch (error) {
      reasons = created.map(() => message(error, "request failed"));
    }
    reasons.forEach((reason, k) => {
      if (reason) {
        outcomes[created[k].i] = {
          status: "failed",
          reason: `Created, but ${reason}`,
        };
      }
    });
  }
  return outcomes;
}

export async function mapInChunks<T, U>(
  items: T[],
  size: number,
  fn: (item: T) => Promise<U>,
): Promise<U[]> {
  const out: U[] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  }
  return out;
}

const idOf = (item: unknown) => (item as { id?: string } | undefined)?.id ?? "";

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
