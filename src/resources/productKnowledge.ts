import { z } from "zod";

import { SlugSchema } from "@/internalTypes/common";
import { ResourceCategoryResourceType } from "@/types/base/resourceCategory/resourceCategory";
import {
  ProductKnowledgeStatus,
  ProductKnowledgeType,
  ProductNameTypes,
  type ProductKnowledgeBase,
  type ProductKnowledgeCreate,
} from "@/types/inventory/productKnowledge/productKnowledge";
import productKnowledgeApi from "@/types/inventory/productKnowledge/productKnowledgeApi";
import { writeRequest } from "@/Utils/batchWrites";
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
  alternateNameType: z.union([z.literal(""), z.nativeEnum(ProductNameTypes)]),
});

function toPayload(r: CsvRecord, ctx: ImportCtx): ProductKnowledgeCreate {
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
    status: ProductKnowledgeStatus.active,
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
    names:
      r.alternateNameType && r.alternateNameValue
        ? [
            {
              name_type: r.alternateNameType as ProductNameTypes,
              name: r.alternateNameValue,
            },
          ]
        : [],
    storage_guidelines: [],
    is_instance_level: false,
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
    "alternateNameType",
    "alternateNameValue",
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
    },
  ],

  keyColumn: "slug",
  parse: (r, ctx) => {
    const { errors } = zodParse(RecordSchema, r);
    // Categories belong to a facility, so instance-level imports skip them
    if (ctx.facilityId && !ctx.category && !r.resourceCategory) {
      errors.push("resourceCategory is required unless a category is picked");
    }
    return errors.length ? { errors } : { data: toPayload(r, ctx), errors };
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
    const altName = read.names?.[0];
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
      alternateNameType: altName?.name_type ?? "",
      alternateNameValue: altName?.name ?? "",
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
