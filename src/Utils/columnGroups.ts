/**
 * Numbered column groups: one value per cell instead of packed lists, so a
 * stray comma or a missing item can't shift values onto the wrong entry.
 *
 *   qualification_1_degree | qualification_1_issuer | qualification_2_degree ...
 *
 * Header matching already ignores case and punctuation, so
 * "Qualification 1 Degree" maps to qualification_1_degree.
 */

/** Groups declared per prefix; headers beyond this are ignored. */
export const MAX_COLUMN_GROUPS = 10;

/** Header names for groups 1..MAX_COLUMN_GROUPS, to add to a header map. */
export function columnGroupHeaders(
  prefix: string,
  fields: readonly string[],
): string[] {
  return Array.from({ length: MAX_COLUMN_GROUPS }, (_, i) =>
    fields.map((field) => `${prefix}_${i + 1}_${field}`),
  ).flat();
}

export interface ColumnGroup<F extends string> {
  /** The group's number as written in the header, e.g. 2 for qualification_2_*. */
  n: number;
  values: Record<F, string>;
}

/**
 * Read the filled groups of a row. Fully empty groups are skipped, so a gap
 * (group 1 and 3 filled) is fine. Values are trimmed.
 */
export function readColumnGroups<F extends string>(
  get: (header: string) => string | undefined,
  prefix: string,
  fields: readonly F[],
): ColumnGroup<F>[] {
  const groups: ColumnGroup<F>[] = [];
  for (let n = 1; n <= MAX_COLUMN_GROUPS; n++) {
    const values = Object.fromEntries(
      fields.map((field) => [
        field,
        (get(`${prefix}_${n}_${field}`) ?? "").trim(),
      ]),
    ) as Record<F, string>;
    if (Object.values(values).some(Boolean)) groups.push({ n, values });
  }
  return groups;
}

const YES = new Set(["yes", "y", "true", "1"]);
const NO = new Set(["no", "n", "false", "0"]);

/** "Yes"/"y"/"TRUE"/"1" → true, "no"/"n"/"false"/"0" → false, blank → undefined, else null. */
export function parseYesNo(value: string): boolean | undefined | null {
  const v = value.trim().toLowerCase();
  if (!v) return undefined;
  if (YES.has(v)) return true;
  if (NO.has(v)) return false;
  return null;
}

/** Lowercase and drop spaces, dashes, dots and underscores, for forgiving matches. */
export const looseKey = (value: string) =>
  value.toLowerCase().replace(/[\s._-]/g, "");
