import {
  buildHeaderMapping,
  SlugSchema,
  validateNoDuplicateSlugs,
} from "@/internalTypes/common";
import { ReviewColumn } from "@/internalTypes/importConfig";
import {
  ProductKnowledgeCreate,
  ProductKnowledgeStatus,
  ProductKnowledgeType,
  ProductName,
  ProductNameTypes,
  StorageGuideline,
  UCUM_TIME_UNITS_CODES,
} from "@/types/inventory/productKnowledge/productKnowledge";
import {
  columnGroupHeaders,
  looseKey,
  readColumnGroups,
} from "@/Utils/columnGroups";
import { splitCsvList } from "@/Utils/csv";
import { z } from "zod";

// ─── Code Systems ──────────────────────────────────────────────────
export const SNOMED_SYSTEM = "http://snomed.info/sct";
export const UCUM_SYSTEM = "http://unitsofmeasure.org";

// ─── Dosage Units Lookup ───────────────────────────────────────────
export const DOSAGE_UNITS_CODES = [
  { system: UCUM_SYSTEM, code: "{tbl}", display: "tablets" },
  { system: UCUM_SYSTEM, code: "{Capsule}", display: "capsules" },
  { system: UCUM_SYSTEM, code: "mL", display: "milliliter" },
  { system: UCUM_SYSTEM, code: "mg", display: "milligram" },
  { system: UCUM_SYSTEM, code: "g", display: "gram" },
  { system: UCUM_SYSTEM, code: "ug", display: "microgram" },
  { system: UCUM_SYSTEM, code: "L", display: "liter" },
  { system: UCUM_SYSTEM, code: "[iU]", display: "international unit" },
  { system: UCUM_SYSTEM, code: "{count}", display: "count" },
  { system: UCUM_SYSTEM, code: "[drp]", display: "drop" },
  { system: UCUM_SYSTEM, code: "mg/mL", display: "milligram per milliliter" },
] as const;

// ─── Required & Optional Headers ───────────────────────────────────
export const PK_REQUIRED_HEADERS = [
  "resourceCategory",
  "slug",
  "name",
  "productType",
  "baseUnitDisplay",
] as const;

export const PK_OPTIONAL_HEADERS = [
  "codeDisplay",
  "codeValue",
  "dosageFormDisplay",
  "dosageFormCode",
  "routeCode",
  "routeDisplay",
  "alternateIdentifier",
  "status",
] as const;

export const PK_ALL_HEADERS = [
  ...PK_REQUIRED_HEADERS,
  ...PK_OPTIONAL_HEADERS,
] as const;

// ─── Numbered column groups (one value per cell) ───────────────────
export const ALTERNATE_NAME_PREFIX = "alternate_name";
export const ALTERNATE_NAME_FIELDS = ["value", "type"] as const;
export const STORAGE_GUIDELINE_PREFIX = "storage_guideline";
export const STORAGE_GUIDELINE_FIELDS = [
  "note",
  "duration",
  "duration_unit",
] as const;

// ─── Header Mapping (normalized → canonical) ───────────────────────
export const PK_HEADER_MAP: Record<string, string> = buildHeaderMapping([
  ...PK_ALL_HEADERS,
  ...columnGroupHeaders(ALTERNATE_NAME_PREFIX, ALTERNATE_NAME_FIELDS),
  ...columnGroupHeaders(STORAGE_GUIDELINE_PREFIX, STORAGE_GUIDELINE_FIELDS),
]);

// ─── Column group parsers ──────────────────────────────────────────
type RawGroup = { n: number; values: Record<string, string> };

const NAME_TYPES = Object.values(ProductNameTypes) as string[];

/** Spellings accepted per UCUM time unit code, compared with looseKey. */
const TIME_UNIT_SYNONYMS: Record<string, string[]> = {
  min: ["min", "mins", "minute", "minutes"],
  h: ["h", "hr", "hrs", "hour", "hours"],
  d: ["d", "day", "days"],
  wk: ["w", "wk", "wks", "week", "weeks"],
  mo: ["mo", "mos", "month", "months"],
  a: ["a", "y", "yr", "yrs", "year", "years"],
};

export function resolveTimeUnit(value: string) {
  const key = looseKey(value);
  return UCUM_TIME_UNITS_CODES.find((u) =>
    TIME_UNIT_SYNONYMS[u.code]?.includes(key),
  );
}

/** Turn column groups into values, collecting one error per bad group. */
function parseGroups<T>(
  groups: RawGroup[],
  label: string,
  parseOne: (values: Record<string, string>) => T | string,
  errors: string[],
): T[] {
  const out: T[] = [];
  for (const group of groups) {
    const parsed = parseOne(group.values);
    if (typeof parsed === "string")
      errors.push(`${label} ${group.n}: ${parsed}`);
    else out.push(parsed);
  }
  return out;
}

function parseAlternateName(v: Record<string, string>): ProductName | string {
  if (!v.value) return "value is required";
  if (!v.type) return "type is required";
  const type = NAME_TYPES.find((t) => looseKey(t) === looseKey(v.type));
  if (!type) {
    return `invalid type '${v.type}'. Allowed: ${NAME_TYPES.join(", ")}`;
  }
  return { name_type: type as ProductNameTypes, name: v.value };
}

function parseStorageGuideline(
  v: Record<string, string>,
): StorageGuideline | string {
  if (!v.note) return "note is required";
  if (!v.duration) return "duration is required";
  if (!v.duration_unit) return "duration_unit is required";
  if (!/^\d+$/.test(v.duration) || Number(v.duration) <= 0) {
    return `duration must be a positive whole number, got '${v.duration}'`;
  }
  const unit = resolveTimeUnit(v.duration_unit);
  if (!unit) {
    return `invalid duration_unit '${v.duration_unit}'. Allowed: ${UCUM_TIME_UNITS_CODES.map((u) => u.display).join(", ")}`;
  }
  return {
    note: v.note,
    stability_duration: { value: Number(v.duration), unit },
  };
}

// ─── Zod Schema ────────────────────────────────────────────────────
const RawGroupSchema = z.object({
  n: z.number(),
  values: z.record(z.string()),
});

export const ProductKnowledgeRowSchema = (facilityId?: string) =>
  z
    .object({
      // Required fields
      resourceCategory: z.string().optional(), // Used when category is provided in csv
      categorySlug: z.string().optional(), // Used when category is provided by picker
      slug: SlugSchema,
      name: z.string().min(1, "Name is required"),
      productType: z.nativeEnum(ProductKnowledgeType),
      baseUnitDisplay: z
        .string()
        .min(1, "Base unit is required")
        .refine(
          (display) =>
            DOSAGE_UNITS_CODES.some(
              (u) => u.display.toLowerCase() === display.toLowerCase(),
            ),
          (display) => ({
            message: `Could not resolve base unit for '${display}'. Valid units: ${DOSAGE_UNITS_CODES.map((u) => u.display).join(", ")}`,
          }),
        ),

      // Optional fields
      codeDisplay: z.string().optional(),
      codeValue: z.string().optional(),
      dosageFormDisplay: z.string().optional(),
      dosageFormCode: z.string().optional(),
      routeCode: z.string().optional(),
      routeDisplay: z.string().optional(),
      alternateIdentifier: z.string().optional(),
      status: z
        .nativeEnum(ProductKnowledgeStatus, {
          errorMap: () => ({
            message: `Invalid status. Valid statuses: ${Object.values(ProductKnowledgeStatus).join(", ")}`,
          }),
        })
        .optional(),
      // Column groups read by parseProductKnowledgeRow, parsed below
      alternateNames: z.array(RawGroupSchema).default([]),
      storageGuidelines: z.array(RawGroupSchema).default([]),
    })
    .transform((data, ctx) => {
      const errors: string[] = [];
      const alternateNames = parseGroups(
        data.alternateNames,
        "Alternate name",
        parseAlternateName,
        errors,
      );
      const storageGuidelines = parseGroups(
        data.storageGuidelines,
        "Storage guideline",
        parseStorageGuideline,
        errors,
      );
      if (facilityId && !data.resourceCategory && !data.categorySlug) {
        errors.push(
          "Either resourceCategory (in csv) or categorySlug (from picker) must be provided",
        );
      }
      for (const message of errors) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message });
      }
      return { ...data, alternateNames, storageGuidelines };
    });

/** Schema variant where resourceCategory is optional (when picker provides it). */
export const getProductKnowledgeRowSchema = (facilityId?: string) => {
  return ProductKnowledgeRowSchema(facilityId);
};

export type ProductKnowledgeRow = z.infer<
  ReturnType<typeof ProductKnowledgeRowSchema>
>;

// ─── Helpers ───────────────────────────────────────────────────────

function resolveBaseUnit(display: string) {
  const unit = DOSAGE_UNITS_CODES.find(
    (u) => u.display.toLowerCase() === display.toLowerCase(),
  );
  if (!unit) {
    throw new Error(`Could not resolve base unit for '${display}'`);
  }
  return { system: unit.system, code: unit.code, display: unit.display };
}

// ─── API Payload Transformer ───────────────────────────────────────
export function toProductKnowledgeCreatePayload(
  row: ProductKnowledgeRow,
  facilityId?: string,
  categorySlug?: string,
): ProductKnowledgeCreate {
  const baseUnit = resolveBaseUnit(row.baseUnitDisplay);

  const payload: ProductKnowledgeCreate = {
    slug_value: row.slug,
    name: row.name.trim(),
    ...(facilityId ? { facility: facilityId } : {}),
    product_type: row.productType as ProductKnowledgeType,
    status: row.status ?? ProductKnowledgeStatus.active,
    base_unit: baseUnit,
    ...(categorySlug ? { category: categorySlug } : {}),
    names: [],
    storage_guidelines: [],
  };

  // Code (SNOMED)
  const codeValue = row.codeValue?.trim();
  const codeDisplay = row.codeDisplay?.trim();
  if (codeValue) {
    payload.code = {
      system: SNOMED_SYSTEM,
      code: codeValue,
      display: codeDisplay || codeValue,
    };
  }

  // Dosage form & routes (definitional)
  const dosageFormCode = row.dosageFormCode?.trim();
  const dosageFormDisplay = row.dosageFormDisplay?.trim();
  const routeCodes = splitCsvList(row.routeCode || "");
  const routeDisplays = splitCsvList(row.routeDisplay || "");

  if (dosageFormCode) {
    const intendedRoutes = routeCodes.map((code, index) => ({
      system: SNOMED_SYSTEM,
      code,
      display: routeDisplays[index] || routeDisplays[0] || code,
    }));

    payload.definitional = {
      dosage_form: {
        system: SNOMED_SYSTEM,
        code: dosageFormCode,
        display: dosageFormDisplay || dosageFormCode,
      },
      intended_routes: intendedRoutes,
      ingredients: [],
      nutrients: [],
      drug_characteristic: [],
    };
  }

  // Alternate identifier
  if (row.alternateIdentifier?.trim()) {
    payload.alternate_identifier = row.alternateIdentifier.trim();
  }

  payload.names = row.alternateNames;
  payload.storage_guidelines = row.storageGuidelines;

  return payload;
}

// ─── Validation Helpers ────────────────────────────────────────────

/**
 * Validates that the base unit can be resolved.
 * Call this during row validation to provide early feedback.
 */
export function validateBaseUnit(display: string): string | null {
  const unit = DOSAGE_UNITS_CODES.find(
    (u) => u.display.toLowerCase() === display.toLowerCase(),
  );
  if (!unit) {
    return `Could not resolve base unit for '${display}'. Valid units: ${DOSAGE_UNITS_CODES.map((u) => u.display).join(", ")}`;
  }
  return null;
}

/**
 * Cross-row validation: detect duplicate slugs.
 */
export function validateProductKnowledgeRows(
  rows: ProductKnowledgeRow[],
): { identifier: string; reason: string }[] {
  return validateNoDuplicateSlugs(rows, (row) => row.slug);
}

// ─── Row Parser ────────────────────────────────────────────────────
export function parseProductKnowledgeRow(
  row: string[],
  headerIndices: Record<string, number>,
  categorySlug?: string,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const header of PK_ALL_HEADERS) {
    const idx = headerIndices[header];
    const value = idx !== undefined ? (row[idx]?.trim() ?? "") : "";
    result[header] =
      value === "" &&
      !(PK_REQUIRED_HEADERS as readonly string[]).includes(header)
        ? undefined
        : value;
  }
  const get = (header: string) => {
    const idx = headerIndices[header];
    return idx === undefined ? undefined : row[idx];
  };
  result.alternateNames = readColumnGroups(
    get,
    ALTERNATE_NAME_PREFIX,
    ALTERNATE_NAME_FIELDS,
  );
  result.storageGuidelines = readColumnGroups(
    get,
    STORAGE_GUIDELINE_PREFIX,
    STORAGE_GUIDELINE_FIELDS,
  );
  if (categorySlug) {
    delete result.resourceCategory; // Remove resourceCategory if categorySlug is provided
    result.categorySlug = categorySlug;
  }
  return result;
}

export const getReviewColumns = (
  categoryTitle?: string,
): ReviewColumn<ProductKnowledgeRow>[] => [
  { header: "Name", accessor: "name", width: "w-48" },
  { header: "Type", accessor: "productType" },
  {
    header: "Category",
    accessor: categoryTitle ? () => categoryTitle : "resourceCategory",
  },
  { header: "Slug", accessor: "slug" },
  { header: "Status", accessor: (row) => row.status ?? "active" },
  // Invalid rows keep the raw column groups, so only read fields defensively
  {
    header: "Alternate names",
    accessor: (row) =>
      (Array.isArray(row.alternateNames) ? row.alternateNames : [])
        .map((n) => n?.name)
        .filter(Boolean)
        .join(", "),
  },
  {
    header: "Storage guidelines",
    accessor: (row) =>
      Array.isArray(row.storageGuidelines) ? row.storageGuidelines.length : 0,
  },
];

// ─── CSV columns (sample + export) ──────────────────────────────────
const PK_SCALAR_CSV_HEADERS = [
  "resourceCategory",
  "slug",
  "name",
  "productType",
  "codeDisplay",
  "codeValue",
  "baseUnitDisplay",
  "dosageFormDisplay",
  "dosageFormCode",
  "routeCode",
  "routeDisplay",
  "alternateIdentifier",
  "status",
];

/** Header list with `groups` numbered groups each for names and guidelines. */
export const pkCsvHeaders = (groups: number) => [
  ...PK_SCALAR_CSV_HEADERS,
  ...columnGroupHeaders(ALTERNATE_NAME_PREFIX, ALTERNATE_NAME_FIELDS).slice(
    0,
    groups * ALTERNATE_NAME_FIELDS.length,
  ),
  ...columnGroupHeaders(
    STORAGE_GUIDELINE_PREFIX,
    STORAGE_GUIDELINE_FIELDS,
  ).slice(0, groups * STORAGE_GUIDELINE_FIELDS.length),
];

/** Cells for the column groups, in pkCsvHeaders(groups) order. */
export const pkColumnGroupCells = (
  names: ProductName[] = [],
  guidelines: StorageGuideline[] = [],
  groups: number,
) =>
  Array.from({ length: groups }, (_, i) => [
    names[i]?.name ?? "",
    names[i]?.name_type ?? "",
  ])
    .concat(
      Array.from({ length: groups }, (_, i) => {
        const g = guidelines[i];
        return g
          ? [
              g.note,
              String(g.stability_duration.value),
              // Export the canonical spelling so re-import always resolves it
              UCUM_TIME_UNITS_CODES.find(
                (u) => u.code === g.stability_duration.unit.code,
              )?.display ??
                g.stability_duration.unit.display ??
                g.stability_duration.unit.code,
            ]
          : ["", "", ""];
      }),
    )
    .flat();

// ─── Sample CSV ─────────────────────────────────────────────────────
export const PK_SAMPLE_CSV = {
  headers: pkCsvHeaders(2),
  rows: [
    [
      "Medication",
      "isoflurane-inhaler",
      "Isoflurane inhaler",
      "medication",
      "Product containing precisely isoflurane",
      "784978007",
      "milligram per milliliter",
      "solution for inhalation",
      "420641004",
      "447694001",
      "Respiratory tract route",
      "ISO-250ML",
      "active",
      "Forane",
      "trade_name",
      "Isoflurane USP",
      "alias",
      "Store below 25°C, away from light",
      "24",
      "months",
      "Use within 30 days after opening",
      "30",
      "days",
    ],
    [
      "Medication",
      "paracetamol-500-tablet",
      "Paracetamol 500 mg tablet",
      "medication",
      "Paracetamol 500 mg oral tablet",
      "322236009",
      "tablets",
      "Oral tablet",
      "421026006",
      "26643006",
      "Oral route",
      "",
      "active",
      ...Array(10).fill(""),
    ],
  ],
};
