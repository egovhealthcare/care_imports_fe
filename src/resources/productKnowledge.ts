import { z } from "zod";

import { SlugSchema } from "@/internalTypes/common";
import { ResourceCategoryResourceType } from "@/types/base/resourceCategory/resourceCategory";
import {
  ProductKnowledgeStatus,
  ProductKnowledgeType,
  ProductNameTypes,
  UCUM_TIME_UNITS_CODES,
  type ProductKnowledgeBase,
  type ProductKnowledgeCreate,
  type ProductName,
  type StorageGuideline,
} from "@/types/inventory/productKnowledge/productKnowledge";
import productKnowledgeApi from "@/types/inventory/productKnowledge/productKnowledgeApi";
import { writeRequest } from "@/Utils/batchWrites";
import {
  columnGroupHeaders,
  looseKey,
  readColumnGroups,
  type ColumnGroup,
} from "@/Utils/columnGroups";
import { splitCsvList } from "@/Utils/csv";
import { batchFetchAll } from "@/Utils/importHelpers";
import { upsertResourceCategories } from "@/Utils/resourceCategory";

import {
  column,
  opt,
  zodParse,
  type CsvRecord,
  type ImportCtx,
  type ResourceSpec,
} from "./spec";

const SNOMED = "http://snomed.info/sct";
const UCUM = "http://unitsofmeasure.org";

const UNITS = [
  { code: "{tbl}", display: "tablets" },
  { code: "{Capsule}", display: "capsules" },
  { code: "mL", display: "milliliter" },
  { code: "mg", display: "milligram" },
  { code: "g", display: "gram" },
  { code: "ug", display: "microgram" },
  { code: "L", display: "liter" },
  { code: "[iU]", display: "international unit" },
  { code: "{count}", display: "count" },
  { code: "[drp]", display: "drop" },
  { code: "mg/mL", display: "milligram per milliliter" },
].map((u) => ({ system: UCUM, ...u }));

const unitOf = (display: string) =>
  UNITS.find((u) => u.display === display.toLowerCase());

const normalize = (value: string) => value.trim().toLowerCase();

const RecordSchema = z.object({
  slug: SlugSchema,
  name: z.string().min(1, "Name is required"),
  productType: z.nativeEnum(ProductKnowledgeType),
  baseUnitDisplay: z.string().refine(
    (d) => unitOf(d),
    (d) => ({
      message: `Could not resolve base unit for '${d}'. Valid units: ${UNITS.map((u) => u.display).join(", ")}`,
    }),
  ),
});

const STATUSES = Object.values(ProductKnowledgeStatus) as string[];
const NAME_TYPES = Object.values(ProductNameTypes) as string[];
const NAME_FIELDS = ["value", "type"] as const;
const GUIDELINE_FIELDS = ["note", "duration", "duration_unit"] as const;

// Spellings accepted per UCUM time unit code, compared with looseKey
const TIME_UNIT_SYNONYMS: Record<string, string[]> = {
  min: ["min", "mins", "minute", "minutes"],
  h: ["h", "hr", "hrs", "hour", "hours"],
  d: ["d", "day", "days"],
  wk: ["w", "wk", "wks", "week", "weeks"],
  mo: ["mo", "mos", "month", "months"],
  a: ["a", "y", "yr", "yrs", "year", "years"],
};

const timeUnitOf = (value: string) =>
  UCUM_TIME_UNITS_CODES.find((u) =>
    TIME_UNIT_SYNONYMS[u.code].includes(looseKey(value)),
  );

function alternateName({
  value,
  type,
}: Record<(typeof NAME_FIELDS)[number], string>): ProductName | string {
  if (!value) return "value is required";
  if (!type) return "type is required";
  const nameType = NAME_TYPES.find((t) => looseKey(t) === looseKey(type));
  if (!nameType) {
    return `invalid type '${type}'. Allowed: ${NAME_TYPES.join(", ")}`;
  }
  return { name_type: nameType as ProductNameTypes, name: value };
}

function storageGuideline({
  note,
  duration,
  duration_unit,
}: Record<(typeof GUIDELINE_FIELDS)[number], string>):
  | StorageGuideline
  | string {
  if (!note) return "note is required";
  if (!duration) return "duration is required";
  if (!duration_unit) return "duration_unit is required";
  if (!/^\d+$/.test(duration) || Number(duration) <= 0) {
    return `duration must be a positive whole number, got '${duration}'`;
  }
  const unit = timeUnitOf(duration_unit);
  if (!unit) {
    return `invalid duration_unit '${duration_unit}'. Allowed: ${UCUM_TIME_UNITS_CODES.map((u) => u.display).join(", ")}`;
  }
  return { note, stability_duration: { value: Number(duration), unit } };
}

/** Parses each filled group, pushing "Label N: reason" for the bad ones. */
function parseGroups<F extends string, T>(
  groups: ColumnGroup<F>[],
  label: string,
  parseOne: (values: Record<F, string>) => T | string,
  errors: string[],
): T[] {
  return groups.flatMap(({ n, values }) => {
    const parsed = parseOne(values);
    if (typeof parsed !== "string") return [parsed];
    errors.push(`${label} ${n}: ${parsed}`);
    return [];
  });
}

const groupsOf = <F extends string>(
  r: CsvRecord,
  prefix: string,
  fields: readonly F[],
) => readColumnGroups((h) => r[h], prefix, fields);

/** Group columns for `items`, blank past the last one. */
function groupRecord<T>(
  prefix: string,
  fields: readonly string[],
  items: T[],
  cells: (item: T) => string[],
) {
  const values = items.flatMap(cells);
  return Object.fromEntries(
    columnGroupHeaders(prefix, fields).map((h, i) => [h, values[i] ?? ""]),
  );
}

function toPayload(
  r: CsvRecord,
  ctx: ImportCtx,
  names: ProductName[],
  storage_guidelines: StorageGuideline[],
): ProductKnowledgeCreate {
  const snomed = (code: string, display: string) => ({
    system: SNOMED,
    code,
    display: display || code,
  });
  const routeDisplays = splitCsvList(r.routeDisplay);

  return {
    slug_value: r.slug,
    name: r.name,
    ...(ctx.facilityId ? { facility: ctx.facilityId } : {}),
    product_type: r.productType as ProductKnowledgeType,
    status: (r.status.toLowerCase() ||
      ProductKnowledgeStatus.active) as ProductKnowledgeStatus,
    base_unit: unitOf(r.baseUnitDisplay)!,
    code: r.codeValue ? snomed(r.codeValue, r.codeDisplay) : undefined,
    definitional: r.dosageFormCode
      ? {
          dosage_form: snomed(r.dosageFormCode, r.dosageFormDisplay),
          intended_routes: splitCsvList(r.routeCode).map((code, i) =>
            snomed(code, routeDisplays[i] ?? routeDisplays[0] ?? ""),
          ),
          ingredients: [],
          nutrients: [],
          drug_characteristic: [],
        }
      : undefined,
    alternate_identifier: opt(r.alternateIdentifier),
    names,
    storage_guidelines,
  };
}

const keyOf = (read: ProductKnowledgeBase) =>
  read.slug_config?.slug_value ?? read.slug;

export const productKnowledge: ResourceSpec<
  ProductKnowledgeBase,
  ProductKnowledgeCreate
> = {
  name: "Product Knowledge",
  plural: "Product Knowledge",
  fileName: "product_knowledge",
  dataset: "product-knowledge",
  instanceLevel: true,
  categoryPicker: ResourceCategoryResourceType.product_knowledge,
  description: "Upload a CSV file to import product knowledge entries.",

  required: ["slug", "name", "productType", "baseUnitDisplay"],
  optional: [
    "resourceCategory",
    "codeDisplay",
    "codeValue",
    "dosageFormDisplay",
    "dosageFormCode",
    "routeCode",
    "routeDisplay",
    "alternateIdentifier",
    "status",
    ...columnGroupHeaders("alternate_name", NAME_FIELDS),
    ...columnGroupHeaders("storage_guideline", GUIDELINE_FIELDS),
  ],
  review: [
    { header: "Name", value: column("name") },
    { header: "Type", value: column("productType") },
    {
      header: "Category",
      value: ({ record }, ctx) =>
        ctx.category?.title ?? record.resourceCategory,
    },
    { header: "Slug", value: column("slug") },
    { header: "Status", value: ({ record }) => record.status || "active" },
    {
      header: "Alternate names",
      value: ({ payload }) =>
        payload?.names.map((n) => n.name).join(", ") ?? "",
    },
    {
      header: "Storage guidelines",
      value: ({ payload }) => String(payload?.storage_guidelines.length ?? 0),
    },
  ],
  sample: [
    {
      resourceCategory: "Medication",
      slug: "isoflurane-inhaler",
      name: "Isoflurane inhaler",
      productType: "medication",
      codeDisplay: "Product containing precisely isoflurane",
      codeValue: "784978007",
      baseUnitDisplay: "milligram per milliliter",
      dosageFormDisplay: "solution for inhalation",
      dosageFormCode: "420641004",
      routeCode: "447694001",
      routeDisplay: "Respiratory tract route",
      alternateIdentifier: "ISO-250ML",
      status: "active",
      alternate_name_1_value: "Forane",
      alternate_name_1_type: "trade_name",
      alternate_name_2_value: "Isoflurane USP",
      alternate_name_2_type: "alias",
      storage_guideline_1_note: "Store below 25°C, away from light",
      storage_guideline_1_duration: "24",
      storage_guideline_1_duration_unit: "months",
      storage_guideline_2_note: "Use within 30 days after opening",
      storage_guideline_2_duration: "30",
      storage_guideline_2_duration_unit: "days",
    },
    {
      resourceCategory: "Medication",
      slug: "paracetamol-500-tablet",
      name: "Paracetamol 500 mg tablet",
      productType: "medication",
      codeDisplay: "Paracetamol 500 mg oral tablet",
      codeValue: "322236009",
      baseUnitDisplay: "tablets",
      dosageFormDisplay: "Oral tablet",
      dosageFormCode: "421026006",
      routeCode: "26643006",
      routeDisplay: "Oral route",
      status: "draft",
    },
  ],

  keyColumn: "slug",
  parse: (r, ctx) => {
    const { errors } = zodParse(RecordSchema, r);
    if (r.status && !STATUSES.includes(r.status.toLowerCase())) {
      errors.push(
        `Invalid status '${r.status}'. Allowed: ${STATUSES.join(", ")}`,
      );
    }
    const names = parseGroups(
      groupsOf(r, "alternate_name", NAME_FIELDS),
      "Alternate name",
      alternateName,
      errors,
    );
    const guidelines = parseGroups(
      groupsOf(r, "storage_guideline", GUIDELINE_FIELDS),
      "Storage guideline",
      storageGuideline,
      errors,
    );
    // Categories belong to a facility, so instance-level imports skip them
    if (ctx.facilityId && !ctx.category && !r.resourceCategory) {
      errors.push("resourceCategory is required unless a category is picked");
    }
    return errors.length
      ? { errors }
      : { data: toPayload(r, ctx, names, guidelines), errors };
  },
  prepare: async (rows, { facilityId, category }) => {
    const categories = rows.map((r) => r.record.resourceCategory);
    if (!facilityId || category || !categories.some(Boolean)) return {};
    return {
      categorySlugs: await upsertResourceCategories({
        facilityId,
        categories,
        resourceType: ResourceCategoryResourceType.product_knowledge,
        slugPrefix: "pk",
      }),
    };
  },

  listRequest: ({ facilityId }) => ({
    route: productKnowledgeApi.listProductKnowledge,
    queryParams: (facilityId
      ? { facility: facilityId }
      : { facility_is_null: true }) as Record<string, string | boolean>,
  }),
  // The list route adds instance items by default; a facility import must not update them
  existing: (_rows, ctx) => {
    const { route, queryParams } = productKnowledge.listRequest!(ctx);
    return batchFetchAll(route, {
      queryParams: { ...queryParams, include_instance: false },
    });
  },
  keyOf,
  toRecord: (read) => {
    const routes = read.definitional?.intended_routes ?? [];
    return {
      resourceCategory: read.category?.title ?? "",
      slug: keyOf(read),
      name: read.name,
      productType: read.product_type,
      codeDisplay: read.code?.display ?? "",
      codeValue: read.code?.code ?? "",
      baseUnitDisplay: read.base_unit?.display ?? "",
      dosageFormDisplay: read.definitional?.dosage_form?.display ?? "",
      dosageFormCode: read.definitional?.dosage_form?.code ?? "",
      routeCode: routes.map((r) => r.code).join(","),
      routeDisplay: routes.map((r) => r.display).join(","),
      alternateIdentifier: read.alternate_identifier ?? "",
      status: read.status ?? "",
      ...groupRecord("alternate_name", NAME_FIELDS, read.names ?? [], (n) => [
        n.name,
        n.name_type,
      ]),
      ...groupRecord(
        "storage_guideline",
        GUIDELINE_FIELDS,
        read.storage_guidelines ?? [],
        ({ note, stability_duration: { value, unit } }) => [
          note,
          String(value),
          // The canonical spelling, so re-import always resolves it
          UCUM_TIME_UNITS_CODES.find((u) => u.code === unit.code)?.display ??
            unit.display ??
            unit.code,
        ],
      ),
    };
  },
  write: ({ payload, record }, existing, ctx) => {
    const category =
      ctx.category?.slug ??
      ctx.categorySlugs?.get(normalize(record.resourceCategory));
    const body = { ...payload, ...(category ? { category } : {}) };
    return existing
      ? writeRequest(
          productKnowledgeApi.updateProductKnowledge,
          { slug: existing.slug },
          body,
        )
      : writeRequest(
          productKnowledgeApi.createProductKnowledge,
          undefined,
          body,
        );
  },
};
