import type { ComponentType } from "react";
import type { z } from "zod";

import { validateRow } from "@/internalTypes/common";
import type { Code } from "@/types/base/code/code";
import type {
  ResourceCategoryRead,
  ResourceCategoryResourceType,
} from "@/types/base/resourceCategory/resourceCategory";
import type { WriteRequest } from "@/Utils/runBatchedWrites";

export type CsvRecord = Record<string, string>;

export interface ImportCtx {
  facilityId?: string;
  /** Picked in the category picker; overrides the file's category */
  category?: ResourceCategoryRead;
  categorySlugs?: Map<string, string>;
  departmentIds?: Map<string, string>;
  /** Name/slug → server slug maps built in prepare */
  lookups?: Record<string, Map<string, string>>;
  /** Values from the spec's setup section */
  options?: Record<string, string>;
  /** Server id of the row's parent, for specs with a hierarchy */
  parentId?: string;
}

export interface InputFile {
  name: string;
  text: string;
}

export interface InputRow {
  record: CsvRecord;
  rowIndex: number;
  raw: string[];
  /** Extra rows that belong to this record, e.g. from a second file */
  groups?: Record<string, CsvRecord[]>;
}

export type ReadResult =
  | { error: string }
  | { rows: InputRow[]; notice?: string };

export interface CsvFile {
  name: string;
  headers: readonly string[];
  rows: CsvRecord[];
}

export interface ParseResult<P> {
  data?: P;
  errors: string[];
}

export interface ImportRow<P> {
  record: CsvRecord;
  key: string;
  payload?: P;
}

export interface ResourceSpec<R, P> {
  name: string;
  plural: string;
  fileName: string;
  /** Key in the dataset repo's index.json, when it can hold a dataset */
  dataset?: string;
  /** Without a facility, items are created at instance level */
  instanceLevel?: boolean;
  categoryPicker?: ResourceCategoryResourceType;

  required: readonly string[];
  optional: readonly string[];
  review: {
    header: string;
    value: (row: ImportRow<P>, ctx: ImportCtx) => string;
  }[];
  sample: CsvRecord[];
  description?: string;

  keyColumn: string;
  /** Row key when one column isn't enough; empty keys skip the duplicate check */
  rowKey?: (record: CsvRecord) => string;
  /** Rows link to a parent row's keyColumn; parents are written first */
  hierarchy?: { parentColumn: string };
  /** Finds the existing item for a row when the key column alone can't; must equal keyOf(read) */
  matchKey?: (record: CsvRecord, ctx: ImportCtx) => string;
  /** Inputs shown above the uploader; their values reach ctx.options */
  setup?: ComponentType<{
    facilityId?: string;
    options: Record<string, string>;
    onChange: (options: Record<string, string>) => void;
  }>;
  reviewNote?: string;
  /** Converts an older CSV layout into this spec's columns */
  legacy?: {
    detect: (headers: string[]) => boolean;
    convert: (headers: string[], rows: string[][]) => CsvRecord[];
    note: string;
  };
  exportNote?: string;
  /** Replaces the one-file reader, for resources spread over several files */
  combine?: (files: InputFile[]) => ReadResult;
  /** Sample files when there is more than one; spec.sample is used otherwise */
  samples?: CsvFile[];
  /** Export files when one row per item doesn't fit */
  exportFiles?: (items: R[]) => CsvFile[];
  parse: (
    record: CsvRecord,
    ctx: ImportCtx,
    groups?: Record<string, CsvRecord[]>,
  ) => ParseResult<P>;
  /** Cross-row and server checks before review; lookups found here reach the writes */
  validate?: (
    rows: ImportRow<P>[],
    ctx: ImportCtx,
  ) => Promise<{
    errors: { key: string; reason: string }[];
    lookups?: ImportCtx["lookups"];
  }>;
  /** Runs once before writing; its result is merged into ctx */
  prepare?: (
    rows: ImportRow<P>[],
    ctx: ImportCtx,
  ) => Promise<Partial<ImportCtx>>;

  /** Lists existing items; resources without one list use `existing` and have no export */
  listRequest?: (ctx: ImportCtx) => {
    route: { path: string; method: string };
    pathParams?: Record<string, string>;
    queryParams?: Record<string, string | number | boolean>;
  };
  /** Existing items for the rows being imported, when there's no single list */
  existing?: (rows: ImportRow<P>[], ctx: ImportCtx) => Promise<R[]>;
  /** Fetches the full item for export when the list leaves fields out */
  detail?: (read: R, ctx: ImportCtx) => Promise<R>;
  keyOf: (read: R) => string;
  toRecord: (read: R) => CsvRecord;
  write: (
    row: { record: CsvRecord; payload: P },
    existing: R | undefined,
    ctx: ImportCtx,
  ) => WriteRequest | undefined; // undefined skips the row
  /** Extra writes for a newly created item, e.g. links to other resources */
  afterCreate?: (
    record: CsvRecord,
    id: string,
    ctx: ImportCtx,
  ) => WriteRequest[];
  /** Runs once after all writes with the created items; returns a failure reason per item */
  finish?: (
    created: { record: CsvRecord; id: string }[],
    ctx: ImportCtx,
  ) => Promise<(string | undefined)[]>;
}

export const column =
  (name: string) =>
  ({ record }: ImportRow<unknown>) =>
    record[name];

export const columnsOf = (spec: {
  required: readonly string[];
  optional: readonly string[];
}) => [...spec.required, ...spec.optional];

export const codeCols = (prefix: string) => [
  `${prefix}_system`,
  `${prefix}_code`,
  `${prefix}_display`,
];

export const quantityCols = (prefix: string) => [
  `${prefix}_value`,
  ...codeCols(`${prefix}_unit`),
];

export const opt = (value: string | undefined) => value || undefined;

/** All blank → undefined; partly filled is kept so validation names the missing part. */
export function code(r: CsvRecord, prefix: string): Code | undefined {
  const c = {
    system: r[`${prefix}_system`] ?? "",
    code: r[`${prefix}_code`] ?? "",
    display: r[`${prefix}_display`] ?? "",
  };
  return c.system || c.code || c.display ? c : undefined;
}

export function quantity(r: CsvRecord, prefix: string) {
  const value = r[`${prefix}_value`] ?? "";
  const unit = code(r, `${prefix}_unit`);
  return value || unit
    ? { value, unit: unit ?? { system: "", code: "", display: "" } }
    : undefined;
}

/** true/false/yes/no/1/0; anything else is passed on for validation to reject. */
export function bool(value: string | undefined): boolean | string | undefined {
  const v = value?.toLowerCase();
  if (!v) return undefined;
  if (["true", "yes", "1"].includes(v)) return true;
  if (["false", "no", "0"].includes(v)) return false;
  return value;
}

export function compact<T extends Record<string, unknown>>(
  obj: T,
): T | undefined {
  const entries = Object.entries(obj).filter(([, v]) => v !== undefined);
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}

export function zodParse<P>(
  schema: z.ZodType<P, z.ZodTypeDef, unknown>,
  value: unknown,
): ParseResult<P> {
  const result = validateRow(schema as z.ZodSchema<P>, value);
  return result.success
    ? { data: result.data, errors: [] }
    : { errors: result.errors };
}

export const str = (value: unknown) =>
  value === undefined || value === null ? "" : String(value);

export const codeRecord = (prefix: string, c?: Code | null) => ({
  [`${prefix}_system`]: c?.system ?? "",
  [`${prefix}_code`]: c?.code ?? "",
  [`${prefix}_display`]: c?.display ?? "",
});

export const quantityRecord = (
  prefix: string,
  q?: { value: string; unit: Code } | null,
) => ({
  [`${prefix}_value`]: str(q?.value),
  ...codeRecord(`${prefix}_unit`, q?.unit),
});

/** Drops numbered-group columns past the first (tax_2_code, …) that no row fills */
export const usedColumns = (headers: readonly string[], rows: CsvRecord[]) =>
  headers.filter(
    (c) => !/_([2-9]|\d{2,})_/.test(c) || rows.some((r) => r[c]?.trim()),
  );
