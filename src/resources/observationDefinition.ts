import { z } from "zod";

import {
  CodeSchema,
  normalizeHeader,
  SlugSchema,
} from "@/internalTypes/common";
import type { Code } from "@/types/base/code/code";
import {
  ConditionOperation,
  type Condition,
} from "@/types/base/condition/condition";
import {
  InterpretationType,
  type CustomValueSet,
  type Interpretation,
  type QualifiedRange,
} from "@/types/base/qualifiedRange/qualifiedRange";
import {
  OBSERVATION_DEFINITION_CATEGORY,
  ObservationDefinitionStatus,
  QuestionType,
  type ObservationDefinitionComponentCreateSpec,
  type ObservationDefinitionCreateSpec,
  type ObservationDefinitionReadSpec,
} from "@/types/emr/observationDefinition/observationDefinition";
import observationDefinitionApi from "@/types/emr/observationDefinition/observationDefinitionApi";
import valueSetApi from "@/types/valueSet/valueSetApi";
import { writeRequest } from "@/Utils/batchWrites";
import { parseCsvText } from "@/Utils/csv";
import { stripFacilitySlugPrefix } from "@/Utils/export";
import { batchFetchAll, formatCode } from "@/Utils/importHelpers";
import {
  COMPONENT_CSV_HEADERS,
  OBSERVATION_QUALIFIED_RANGE_CSV_HEADERS as RANGE_COLUMNS,
  SAMPLE_COMPONENTS,
  SAMPLE_DEFINITIONS,
} from "@/Utils/observationDefinitionConstants";

import { recordsFrom } from "./pipeline";
import {
  bool,
  code,
  codeCols,
  codeRecord,
  column,
  opt,
  str,
  zodParse,
  type CsvRecord,
  type InputRow,
  type ReadResult,
  type ResourceSpec,
} from "./spec";

const REQUIRED = [
  "title",
  "slug_value",
  "description",
  "category",
  "permitted_data_type",
  "code_system",
  "code_value",
  "code_display",
];
const OPTIONAL = [
  "status",
  ...codeCols("body_site"),
  ...codeCols("method"),
  ...codeCols("permitted_unit"),
  "derived_from_uri",
  ...RANGE_COLUMNS,
];
const COMPONENT_REQUIRED = ["observation_slug", "code_value", "code_display"];
const GENDERS = ["male", "female", "transgender", "non_binary"];
const AGE_UNITS = ["years", "months", "days"];
const BAND_FIELDS = [
  "range_valueset",
  "range_highlight",
  "range_code",
  "range_icon",
  "range_color",
];
const CODED_SETS = [
  "normal_coded_value_set",
  "critical_coded_value_set",
  "abnormal_coded_value_set",
] as const;
/** Set once per age/gender condition; repeated on its band rows */
const GROUP_FIELDS = [
  ...CODED_SETS,
  "default_interpretation_display",
  "default_interpretation_highlight",
];
// FHIR v3 ObservationInterpretation codes (N, H, L, ...), read by care_fe
const INTERPRETATION_CODE_SYSTEM =
  "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation";

type BandInterpretation = Interpretation & { icon?: string; color?: string };
/** The backend spells this field `valuset`; the local CustomValueSet type says `valueset` */
type ValuesetInterpretation = {
  interpretation: BandInterpretation;
  valuset: string;
};

const UNDETECTED =
  'Could not detect which file is definitions vs components. Make sure one file has an "observation_slug" header.';

function combine(files: { name: string; text: string }[]): ReadResult {
  const csvs = files.map((f) => parseCsvText(f.text));
  const has = (headers: string[], columns: readonly string[]) =>
    headers.some((h) =>
      columns.some((c) => normalizeHeader(c) === normalizeHeader(h)),
    );
  const isComponents = (headers: string[]) =>
    has(headers, ["observation_slug"]);
  const defs = csvs.filter((c) => !isComponents(c.headers));
  const comps = csvs.filter((c) => isComponents(c.headers));
  if (defs.length !== 1 || comps.length > 1) return { error: UNDETECTED };

  const { headers, rows } = defs[0];
  if (headers.length === 0) return { error: "CSV is empty or missing headers" };
  const read = recordsFrom(headers, rows, REQUIRED, [...REQUIRED, ...OPTIONAL]);
  if ("error" in read) return read;

  const components = new Map<string, CsvRecord[]>();
  if (comps[0]) {
    const c = recordsFrom(
      comps[0].headers,
      comps[0].rows,
      COMPONENT_REQUIRED,
      COMPONENT_CSV_HEADERS,
    );
    if ("error" in c) return { error: `Components file: ${c.error}` };
    c.records.forEach((record, i) => {
      const slug = record.observation_slug;
      components.set(slug, [
        ...(components.get(slug) ?? []),
        { ...record, _row: String(i + 2) },
      ]);
    });
  }

  // With range columns, rows repeating a slug and title add range bands to one definition
  const hasRanges = has(headers, RANGE_COLUMNS);
  const definitions = new Map<string, InputRow>();
  read.records.forEach((record, i) => {
    const rowIndex = i + 2;
    const key =
      hasRanges && record.slug_value
        ? `${record.slug_value}\0${record.title}`
        : `row ${rowIndex}`;
    const band = { ...record, _row: String(rowIndex) };
    const existing = definitions.get(key);
    if (existing) {
      existing.groups!.ranges.push(band);
      return;
    }
    definitions.set(key, {
      record,
      rowIndex,
      raw: rows[i],
      groups: {
        ranges: [band],
        components: components.get(record.slug_value) ?? [],
      },
    });
  });
  return { rows: [...definitions.values()] };
}

function rangeError(r: CsvRecord) {
  if ((r.age_min || r.age_max) && !r.age_op)
    return "age_op is required when age_min/age_max is set";
  if (r.age_op && !AGE_UNITS.includes(r.age_op.toLowerCase()))
    return `Invalid age_op "${r.age_op}" (must be years/months/days)`;
  if (r.gender && !GENDERS.includes(r.gender.toLowerCase()))
    return `Invalid gender "${r.gender}" (must be male/female/transgender/non_binary)`;
  if (
    r.range_display &&
    r.range_min &&
    r.range_max &&
    Number(r.range_min) > Number(r.range_max)
  )
    return "Range min must be ≤ max";
  for (const c of ["range_highlight", "default_interpretation_highlight"])
    if (r[c] && typeof bool(r[c]) !== "boolean")
      return `Invalid ${c} "${r[c]}" (must be true/false)`;
  const bandOnly = BAND_FIELDS.filter((c) => r[c]);
  if (!r.range_display && bandOnly.length > 0)
    return `range_display is required when ${bandOnly.join("/")} is set`;
  if (r.range_valueset && (r.range_min || r.range_max))
    return "range_valueset cannot be combined with range_min/range_max";
}

const interpretation = (
  display: string,
  highlight = "",
  code = "",
  icon = "",
  color = "",
): BandInterpretation => ({
  display,
  highlight: bool(highlight) as boolean | undefined,
  code: code
    ? { system: INTERPRETATION_CODE_SYSTEM, code: code.toUpperCase(), display }
    : undefined,
  icon: opt(icon),
  color: opt(color),
});

const bandInterpretation = (b: CsvRecord) =>
  interpretation(
    b.range_display,
    b.range_highlight,
    b.range_code,
    b.range_icon,
    b.range_color,
  );

/** Rows with the same age/gender condition form one qualified range of bands. */
function qualifiedRanges(
  rows: CsvRecord[],
  errors: string[],
  label: string,
): QualifiedRange[] {
  const byCondition = new Map<string, CsvRecord[]>();
  for (const r of rows) {
    if (RANGE_COLUMNS.every((c) => !r[c])) continue;
    const error = rangeError(r);
    if (error) {
      errors.push(`${label} row ${r._row}: ${error}`);
      continue;
    }
    const key = [r.age_min, r.age_max, r.age_op, r.gender].join("|");
    byCondition.set(key, [...(byCondition.get(key) ?? []), r]);
  }

  return [...byCondition.values()].flatMap((group) => {
    const fields: CsvRecord = {};
    for (const r of group) {
      for (const c of GROUP_FIELDS) {
        if (r[c] && fields[c] && r[c] !== fields[c]) {
          errors.push(
            `${label} row ${r._row}: ${c} "${r[c]}" conflicts with "${fields[c]}" from an earlier row with the same age/gender condition`,
          );
          return [];
        }
        fields[c] ||= r[c];
      }
    }
    const bands = group.filter((r) => r.range_display);
    const numeric = bands.filter((b) => !b.range_valueset);
    const coded = bands.filter((b) => b.range_valueset);
    const codedSets = Object.fromEntries(
      CODED_SETS.filter((c) => fields[c]).map((c) => [c, fields[c]]),
    );
    const isCoded = coded.length > 0 || Object.keys(codedSets).length > 0;
    if (numeric.length > 0 && isCoded) {
      errors.push(
        `${label} row ${group[0]._row}: Cannot mix numeric ranges (range_min/range_max) with valuesets for the same age/gender condition`,
      );
      return [];
    }
    const hasDefault = !!(
      fields.default_interpretation_display ||
      fields.default_interpretation_highlight
    );
    if (numeric.length === 0 && !isCoded && !hasDefault) return [];
    const { age_min, age_max, age_op, gender } = group[0];
    const conditions: Condition[] = [];
    if (age_min || age_max) {
      conditions.push({
        metric: "patient_age",
        operation: ConditionOperation.in_range,
        value: {
          min: Number(age_min) || 0,
          max: Number(age_max) || 0,
          value_type: age_op.toLowerCase() || "years",
        },
      });
    }
    if (gender) {
      conditions.push({
        metric: "patient_gender",
        operation: ConditionOperation.equality,
        value: gender.toLowerCase(),
      });
    }
    const valuesets: ValuesetInterpretation[] = coded.map((b) => ({
      interpretation: bandInterpretation(b),
      valuset: b.range_valueset,
    }));
    return [
      {
        ranges: numeric.map((b) => ({
          interpretation: bandInterpretation(b),
          ...(b.range_min ? { min: b.range_min } : {}),
          ...(b.range_max ? { max: b.range_max } : {}),
        })),
        _interpretation_type: isCoded
          ? InterpretationType.valuesets
          : InterpretationType.ranges,
        ...codedSets,
        ...(valuesets.length > 0
          ? {
              valueset_interpretation: valuesets as unknown as CustomValueSet[],
            }
          : {}),
        ...(hasDefault
          ? {
              default_interpretation: interpretation(
                fields.default_interpretation_display,
                fields.default_interpretation_highlight,
              ),
            }
          : {}),
        ...(conditions.length > 0 ? { conditions } : {}),
      } as QualifiedRange,
    ];
  });
}

const questionType = (value: string) =>
  Object.values(QuestionType).find(
    (t) => t.toLowerCase() === value.toLowerCase(),
  );

/** Rows with the same code form one component; each row may add a range band. */
function components(rows: CsvRecord[], errors: string[]) {
  const byCode = new Map<string, CsvRecord[]>();
  for (const r of rows) {
    const error =
      !r.code_value || !r.code_display
        ? "Missing code_value or code_display"
        : r.permitted_data_type && !questionType(r.permitted_data_type)
          ? `Invalid permitted_data_type "${r.permitted_data_type}"`
          : !r.unit_code !== !r.unit_display
            ? "Permitted unit requires both unit_code and unit_display"
            : undefined;
    if (error) {
      errors.push(`Components row ${r._row}: ${error}`);
      continue;
    }
    byCode.set(r.code_value, [...(byCode.get(r.code_value) ?? []), r]);
  }

  return [...byCode.values()].map(
    (group): ObservationDefinitionComponentCreateSpec => {
      const r = group[0];
      return {
        code: {
          system: r.code_system || "http://loinc.org",
          code: r.code_value,
          display: r.code_display,
        },
        permitted_data_type: questionType(r.permitted_data_type)!,
        permitted_unit: r.unit_code
          ? {
              system: r.unit_system || "http://unitsofmeasure.org",
              code: r.unit_code,
              display: r.unit_display,
            }
          : null,
        qualified_ranges: qualifiedRanges(group, errors, "Components"),
      };
    },
  );
}

const PayloadSchema = z.object({
  title: z.string().min(1, "Title is required"),
  slug_value: SlugSchema,
  description: z.string().min(1, "Description is required"),
  category: z.enum(OBSERVATION_DEFINITION_CATEGORY as [string, ...string[]], {
    errorMap: () => ({
      message: `Category must be one of: ${OBSERVATION_DEFINITION_CATEGORY.join(", ")}`,
    }),
  }),
  permitted_data_type: z.nativeEnum(QuestionType, {
    errorMap: () => ({
      message: `Permitted data type must be one of: ${Object.values(QuestionType).join(", ")}`,
    }),
  }),
  status: z.nativeEnum(ObservationDefinitionStatus),
  code: CodeSchema,
});

function optionalCode(r: CsvRecord, prefix: string, errors: string[]) {
  const c = code(r, prefix);
  if (!c || (!c.code && !c.display)) return null;
  if (!c.code) errors.push(`${prefix}: code is required when display is set`);
  if (!c.display)
    errors.push(`${prefix}: display is required when code is set`);
  if (!c.system)
    errors.push(`${prefix}: system is required when code or display is set`);
  return { ...c, code: formatCode(c.code)! };
}

function parse(
  r: CsvRecord,
  facilityId: string | undefined,
  groups: Record<string, CsvRecord[]> | undefined,
) {
  const errors: string[] = [];
  const ranges = qualifiedRanges(groups?.ranges ?? [], errors, "Definitions");
  const component = components(groups?.components ?? [], errors);
  if (ranges.length > 0 && component.length > 0) {
    errors.push(
      "Component detected, qualified ranges must be defined at the component level.",
    );
  }
  const optional = {
    body_site: optionalCode(r, "body_site", errors),
    method: optionalCode(r, "method", errors),
    permitted_unit: optionalCode(r, "permitted_unit", errors),
  };

  const parsed = zodParse(PayloadSchema, {
    title: r.title,
    slug_value: r.slug_value,
    description: r.description,
    category: r.category,
    permitted_data_type: r.permitted_data_type,
    status: r.status || ObservationDefinitionStatus.active,
    code: {
      system: r.code_system,
      code: formatCode(r.code_value),
      display: r.code_display,
    },
  });
  const all = [...parsed.errors, ...errors];
  if (all.length > 0 || !parsed.data) return { errors: all };
  return {
    errors: [],
    data: {
      ...parsed.data,
      ...optional,
      component,
      qualified_ranges: ranges,
      derived_from_uri: opt(r.derived_from_uri),
      facility: facilityId!,
    } as ObservationDefinitionCreateSpec,
  };
}

/** One record per range band, or one record when there are no bands. */
function rangeRecords(ranges: QualifiedRange[] | undefined): CsvRecord[] {
  const records = (ranges ?? []).flatMap((qr) => {
    const condition: CsvRecord = {};
    for (const c of qr.conditions ?? []) {
      if (c.metric === "patient_age") {
        const v = c.value as {
          min?: number;
          max?: number;
          value_type?: string;
        };
        condition.age_min = str(v.min);
        condition.age_max = str(v.max);
        condition.age_op = v.value_type ?? "";
      } else if (c.metric === "patient_gender") {
        condition.gender = str(c.value);
      }
    }
    Object.assign(condition, {
      normal_coded_value_set: qr.normal_coded_value_set ?? "",
      critical_coded_value_set: qr.critical_coded_value_set ?? "",
      abnormal_coded_value_set: qr.abnormal_coded_value_set ?? "",
      default_interpretation_display: qr.default_interpretation?.display ?? "",
      default_interpretation_highlight: qr.default_interpretation
        ? str(!!qr.default_interpretation.highlight)
        : "",
    });
    const band = (i: BandInterpretation | undefined, extra: CsvRecord) => ({
      ...condition,
      range_display: i?.display ?? "",
      range_highlight: str(i?.highlight),
      range_code: i?.code?.code ?? "",
      range_icon: i?.icon ?? "",
      range_color: i?.color ?? "",
      ...extra,
    });
    const bands = [
      ...(qr.ranges ?? []).map((b) =>
        band(b.interpretation, {
          range_min: str(b.min),
          range_max: str(b.max),
        }),
      ),
      ...(
        (qr.valueset_interpretation ??
          []) as unknown as ValuesetInterpretation[]
      ).map((v) => band(v.interpretation, { range_valueset: v.valuset ?? "" })),
    ];
    return bands.length === 0 ? [condition] : bands;
  });
  return records.length > 0 ? records : [{}];
}

/** Valueset slugs a definition's qualified ranges point to (root + components) */
const valuesetsOf = (p: ObservationDefinitionCreateSpec) => [
  ...new Set(
    [
      ...(p.qualified_ranges ?? []),
      ...(p.component ?? []).flatMap((c) => c.qualified_ranges ?? []),
    ].flatMap((qr) =>
      [
        ...CODED_SETS.map((c) => qr[c]),
        ...(
          (qr.valueset_interpretation ??
            []) as unknown as ValuesetInterpretation[]
        ).map((v) => v.valuset),
      ].filter((s): s is string => !!s),
    ),
  ),
];

const keyOf = (read: ObservationDefinitionReadSpec) =>
  read.slug_config?.slug_value ?? stripFacilitySlugPrefix(read.slug ?? "");

const optionalRecord = (prefix: string, c?: Code | null) =>
  codeRecord(prefix, c ?? undefined);

function toRecord(read: ObservationDefinitionReadSpec): CsvRecord {
  return {
    title: read.title,
    slug_value: keyOf(read),
    description: read.description ?? "",
    category: read.category ?? "",
    status: read.status ?? "",
    code_system: read.code?.system ?? "",
    code_value: read.code?.code ?? "",
    code_display: read.code?.display ?? "",
    permitted_data_type: read.permitted_data_type ?? "",
    ...optionalRecord("body_site", read.body_site),
    ...optionalRecord("method", read.method),
    ...optionalRecord("permitted_unit", read.permitted_unit),
    derived_from_uri: read.derived_from_uri ?? "",
  };
}

export const observationDefinition: ResourceSpec<
  ObservationDefinitionReadSpec,
  ObservationDefinitionCreateSpec
> = {
  name: "Observation Definition",
  plural: "Observation Definitions",
  fileName: "observation_definitions",
  dataset: "observation-definition",
  description:
    "Upload the definitions CSV, and optionally a components CSV (the file with an observation_slug column). Select both files at once. Each range row is one band; rows with the same age/gender condition form one qualified range. For coded results put a valueset slug in range_valueset (instead of range_min/range_max) or use the *_coded_value_set columns; the valuesets must already exist.",

  required: REQUIRED,
  optional: OPTIONAL,
  review: [
    { header: "Title", value: column("title") },
    { header: "Slug", value: column("slug_value") },
    { header: "Category", value: column("category") },
    { header: "Status", value: (row) => row.payload?.status ?? "" },
    { header: "Data Type", value: column("permitted_data_type") },
    {
      header: "Components",
      value: (row) => String(row.payload?.component.length ?? 0),
    },
    {
      header: "Valuesets",
      value: (row) => (row.payload ? valuesetsOf(row.payload).join(", ") : ""),
    },
  ],
  sample: SAMPLE_DEFINITIONS,
  samples: [
    {
      name: "sample_observation_definitions.csv",
      headers: [...REQUIRED, ...OPTIONAL],
      rows: SAMPLE_DEFINITIONS,
    },
    {
      name: "sample_observation_components.csv",
      headers: COMPONENT_CSV_HEADERS,
      rows: SAMPLE_COMPONENTS,
    },
  ],

  keyColumn: "slug_value",
  combine,
  parse: (r, { facilityId }, groups) => parse(r, facilityId, groups),
  // The backend stores valueset slugs unchecked; an unknown one fails only when observations are interpreted
  validate: async (rows) => {
    if (!rows.some((r) => valuesetsOf(r.payload!).length > 0))
      return { errors: [] };
    const known = new Set(
      (await batchFetchAll<{ slug: string }>(valueSetApi.list)).map(
        (v) => v.slug,
      ),
    );
    return {
      errors: rows.flatMap(({ key, payload }) => {
        const missing = valuesetsOf(payload!).filter((s) => !known.has(s));
        return missing.length > 0
          ? [{ key, reason: `Valueset not found: ${missing.join(", ")}` }]
          : [];
      }),
    };
  },

  listRequest: ({ facilityId }) => ({
    route: observationDefinitionApi.listObservationDefinition,
    queryParams: { facility: facilityId! },
  }),
  keyOf,
  toRecord,
  exportFiles: (items) => [
    {
      name: "observation_definitions",
      headers: [...REQUIRED, ...OPTIONAL],
      rows: items.flatMap((item) =>
        rangeRecords(item.qualified_ranges).map((range, i) => ({
          // band rows after the first repeat only the title and slug
          ...(i === 0
            ? toRecord(item)
            : { title: item.title, slug_value: keyOf(item) }),
          ...range,
        })),
      ),
    },
    {
      name: "observation_components",
      headers: COMPONENT_CSV_HEADERS,
      rows: items.flatMap((item) =>
        (item.component ?? []).flatMap((c) =>
          rangeRecords(c.qualified_ranges).map((range) => ({
            observation_slug: keyOf(item),
            code_system: c.code.system ?? "",
            code_value: c.code.code ?? "",
            code_display: c.code.display ?? "",
            permitted_data_type: c.permitted_data_type ?? "",
            unit_system: c.permitted_unit?.system ?? "",
            unit_code: c.permitted_unit?.code ?? "",
            unit_display: c.permitted_unit?.display ?? "",
            ...range,
          })),
        ),
      ),
    },
  ],
  write: ({ payload }, existing) =>
    existing
      ? writeRequest(
          observationDefinitionApi.updateObservationDefinition,
          { observationSlug: existing.slug },
          payload,
        )
      : writeRequest(
          observationDefinitionApi.createObservationDefinition,
          {},
          payload,
        ),
};
