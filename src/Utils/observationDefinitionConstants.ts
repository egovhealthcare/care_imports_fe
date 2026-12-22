/**
 * Constants and sample data for Observation Definition CSV imports.
 *
 * The import uses two CSVs:
 *  1. Definitions CSV — multiple rows per definition, one per qualified range.
 * First row populated with definition-level fields; subsequent rows for same definition have empty definition-level fields and only component/range fields populated.
 *  2. Components CSV  — one row per component range band, linked via observation_slug.
 */

/* ------------------------------------------------------------------ */
/*  Definitions CSV                                                    */
/* ------------------------------------------------------------------ */

export const OBSERVATION_QUALIFIED_RANGE_CSV_HEADERS = [
  "age_min",
  "age_max",
  "age_op",
  "gender",
  "range_display",
  "range_min",
  "range_max",
  "range_valueset",
  "range_highlight",
  "range_code",
  "range_icon",
  "range_color",
  "normal_coded_value_set",
  "critical_coded_value_set",
  "abnormal_coded_value_set",
  "default_interpretation_display",
  "default_interpretation_highlight",
];

export const OBSERVATION_DEFINITION_CSV_HEADERS = [
  "title",
  "slug_value",
  "description",
  "category",
  "status",
  "code_system",
  "code_value",
  "code_display",
  "permitted_data_type",
  "body_site_system",
  "body_site_code",
  "body_site_display",
  "method_system",
  "method_code",
  "method_display",
  "permitted_unit_system",
  "permitted_unit_code",
  "permitted_unit_display",
  "derived_from_uri",
  ...OBSERVATION_QUALIFIED_RANGE_CSV_HEADERS,
] as const;

/* ------------------------------------------------------------------ */
/*  Components CSV                                                     */
/* ------------------------------------------------------------------ */

export const COMPONENT_CSV_HEADERS = [
  "observation_slug",
  "code_system",
  "code_value",
  "code_display",
  "permitted_data_type",
  "unit_system",
  "unit_code",
  "unit_display",
  ...OBSERVATION_QUALIFIED_RANGE_CSV_HEADERS,
] as const;

/* ------------------------------------------------------------------ */
/*  Sample data                                                        */
/* ------------------------------------------------------------------ */

const SAMPLE_DEFINITIONS_ROWS: string[][] = [
  [
    "Complete Blood Count",
    "complete-blood-count",
    "CBC panel with Hemoglobin and Hematocrit",
    "laboratory",
    "active",
    "http://loinc.org",
    "58410-2",
    "CBC panel",
    "quantity",
    "", // body_site_system
    "", // body_site_code
    "", // body_site_display
    "", // method_system
    "", // method_code
    "", // method_display
    "", // permitted_unit_system
    "", // permitted_unit_code
    "", // permitted_unit_display
    "", // derived_from_uri
  ],
  [
    "Fasting Blood Sugar",
    "fasting-blood-sugar",
    "Fasting blood glucose",
    "laboratory",
    "active",
    "http://loinc.org",
    "1558-6",
    "Glucose [Moles/volume] in Serum or Plasma",
    "quantity",
    "http://snomed.info/sct",
    "368208006",
    "Left upper arm structure",
    "http://snomed.info/sct",
    "28233006",
    "Venipuncture",
    "http://unitsofmeasure.org",
    "mmol/L",
    "mmol/L",
    "http://loinc.org/1558-6",
  ],
  [
    "Urinalysis",
    "urinalysis",
    "Urine dipstick panel",
    "laboratory",
    "active",
    "http://loinc.org",
    "24356-8",
    "Urinalysis complete panel",
    "string",
  ],
];

const glucoseBand = (
  range_display: string,
  range_min: string,
  range_max: string,
  range_code: string,
  range_highlight: string,
  range_icon: string,
  range_color: string,
) => ({
  title: "Fasting Blood Sugar",
  slug_value: "fasting-blood-sugar",
  range_display,
  range_min,
  range_max,
  range_code,
  range_highlight,
  range_icon,
  range_color,
  default_interpretation_display: "Not interpreted",
  default_interpretation_highlight: "false",
});

/** Root-level bands for fasting-blood-sugar; rows sharing slug and title add bands */
const SAMPLE_GLUCOSE_BANDS = [
  glucoseBand("Low", "", "3.9", "L", "true", "arrow-down", "#fca5a5"),
  glucoseBand("Normal", "3.9", "5.5", "N", "false", "", ""),
  glucoseBand("High", "5.5", "", "H", "true", "arrow-up", "#dc2626"),
];

/**
 * Sample component rows.  Each row is one range band for one component.
 * Rows sharing (observation_slug, code_value, age/gender conditions) form
 * a single qualified_range; rows sharing (observation_slug, code_value) form
 * a single component.
 */
const SAMPLE_COMPONENT_ROWS: string[][] = [
  // ── Hemoglobin, male 12-18, Low/Normal/High ──
  [
    "complete-blood-count",
    "http://loinc.org",
    "LP32067-8",
    "Hemoglobin",
    "quantity",
    "http://unitsofmeasure.org",
    "g/dL",
    "gram per deciliter",
    "12",
    "18",
    "years",
    "male",
    "Low",
    "",
    "12.00",
  ],
  [
    "complete-blood-count",
    "http://loinc.org",
    "LP32067-8",
    "Hemoglobin",
    "quantity",
    "http://unitsofmeasure.org",
    "g/dL",
    "gram per deciliter",
    "12",
    "18",
    "years",
    "male",
    "Normal",
    "12.00",
    "16.00",
  ],
  [
    "complete-blood-count",
    "http://loinc.org",
    "LP32067-8",
    "Hemoglobin",
    "quantity",
    "http://unitsofmeasure.org",
    "g/dL",
    "gram per deciliter",
    "12",
    "18",
    "years",
    "male",
    "High",
    "16.00",
    "",
  ],
  // ── Hemoglobin, female 12-18, Low/Normal/High ──
  [
    "complete-blood-count",
    "http://loinc.org",
    "LP32067-8",
    "Hemoglobin",
    "quantity",
    "http://unitsofmeasure.org",
    "g/dL",
    "gram per deciliter",
    "12",
    "18",
    "years",
    "female",
    "Low",
    "",
    "14.00",
  ],
  [
    "complete-blood-count",
    "http://loinc.org",
    "LP32067-8",
    "Hemoglobin",
    "quantity",
    "http://unitsofmeasure.org",
    "g/dL",
    "gram per deciliter",
    "12",
    "18",
    "years",
    "female",
    "Normal",
    "14.00",
    "18.00",
  ],
  [
    "complete-blood-count",
    "http://loinc.org",
    "LP32067-8",
    "Hemoglobin",
    "quantity",
    "http://unitsofmeasure.org",
    "g/dL",
    "gram per deciliter",
    "12",
    "18",
    "years",
    "female",
    "High",
    "18.00",
    "",
  ],
  // ── Hematocrit, unconditional, Low/Normal/High ──
  [
    "complete-blood-count",
    "http://loinc.org",
    "LP15101-6",
    "Hematocrit",
    "quantity",
    "http://unitsofmeasure.org",
    "%",
    "percent",
    "",
    "",
    "",
    "",
    "Low",
    "",
    "36.00",
  ],
  [
    "complete-blood-count",
    "http://loinc.org",
    "LP15101-6",
    "Hematocrit",
    "quantity",
    "http://unitsofmeasure.org",
    "%",
    "percent",
    "",
    "",
    "",
    "",
    "Normal",
    "36.00",
    "48.00",
  ],
  [
    "complete-blood-count",
    "http://loinc.org",
    "LP15101-6",
    "Hematocrit",
    "quantity",
    "http://unitsofmeasure.org",
    "%",
    "percent",
    "",
    "",
    "",
    "",
    "High",
    "48.00",
    "",
  ],
];

const toRecords = (headers: readonly string[], rows: string[][]) =>
  rows.map((row) =>
    Object.fromEntries(headers.map((h, i) => [h, row[i] ?? ""])),
  );

const [cbc, glucose, urinalysis] = toRecords(
  OBSERVATION_DEFINITION_CSV_HEADERS,
  SAMPLE_DEFINITIONS_ROWS,
);

export const SAMPLE_DEFINITIONS = [
  cbc,
  { ...glucose, ...SAMPLE_GLUCOSE_BANDS[0] },
  ...SAMPLE_GLUCOSE_BANDS.slice(1),
  urinalysis,
];

const urineComponent = (code_value: string, code_display: string) => ({
  observation_slug: "urinalysis",
  code_system: "http://loinc.org",
  code_value,
  code_display,
  permitted_data_type: "string",
});

/** Coded interpretations; the valueset slugs must already exist on the server */
const SAMPLE_URINE_COMPONENTS = [
  {
    ...urineComponent("5792-7", "Glucose [Mass/volume] in Urine by Test strip"),
    normal_coded_value_set: "urine-dipstick-negative",
    abnormal_coded_value_set: "urine-dipstick-trace",
    critical_coded_value_set: "urine-dipstick-positive",
  },
  {
    ...urineComponent("20454-5", "Protein [Presence] in Urine by Test strip"),
    range_display: "Negative",
    range_valueset: "urine-dipstick-negative",
    range_code: "NEG",
    range_highlight: "false",
  },
  {
    ...urineComponent("20454-5", "Protein [Presence] in Urine by Test strip"),
    range_display: "Positive",
    range_valueset: "urine-dipstick-positive",
    range_code: "POS",
    range_highlight: "true",
    range_icon: "alert-triangle",
    range_color: "#dc2626",
  },
];

export const SAMPLE_COMPONENTS = [
  ...toRecords(COMPONENT_CSV_HEADERS, SAMPLE_COMPONENT_ROWS),
  ...SAMPLE_URINE_COMPONENTS,
];
