import { z } from "zod";

import { request } from "@/apis/request";
import { CodeSchema, SlugSchema } from "@/internalTypes/common";
import type { Code } from "@/types/base/code/code";
import { ResourceCategoryResourceType } from "@/types/base/resourceCategory/resourceCategory";
import chargeItemDefinitionApi from "@/types/billing/chargeItemDefinition/chargeItemDefinitionApi";
import {
  Classification,
  Kind,
  Status,
  type ActivityDefinitionCreateSpec,
  type ActivityDefinitionReadSpec,
} from "@/types/emr/activityDefinition/activityDefinition";
import activityDefinitionApi from "@/types/emr/activityDefinition/activityDefinitionApi";
import observationDefinitionApi from "@/types/emr/observationDefinition/observationDefinitionApi";
import specimenDefinitionApi from "@/types/emr/specimenDefinition/specimenDefinitionApi";
import healthcareServiceApi from "@/types/healthcareService/healthcareServiceApi";
import locationApi from "@/types/location/locationApi";
import { writeRequest } from "@/Utils/batchWrites";
import { splitCsvList } from "@/Utils/csv";
import { stripFacilitySlugPrefix } from "@/Utils/export";
import { batchFetchAll, formatCode, normalize } from "@/Utils/importHelpers";
import { upsertResourceCategories } from "@/Utils/resourceCategory";

import {
  code,
  codeCols,
  codeRecord,
  column,
  zodParse,
  type CsvRecord,
  type ImportCtx,
  type ResourceSpec,
} from "./spec";

type Payload = Omit<
  ActivityDefinitionCreateSpec,
  | "category"
  | "locations"
  | "healthcare_service"
  | "specimen_requirements"
  | "observation_result_requirements"
  | "charge_item_definitions"
>;

const PayloadSchema = z.object({
  title: z.string().min(1, "Title is required"),
  slug_value: SlugSchema.max(36, "Slug must be at most 36 characters"),
  description: z.string().min(1, "Description is required"),
  usage: z.string().min(1, "Usage is required"),
  status: z.nativeEnum(Status),
  classification: z.nativeEnum(Classification),
  kind: z.nativeEnum(Kind),
  code: CodeSchema,
  body_site: CodeSchema.nullable(),
  diagnostic_report_codes: z.array(CodeSchema),
});

const slugOf = (r: CsvRecord) =>
  r.slug_value ||
  r.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const keyOf = (read: { slug: string; slug_config?: { slug_value: string } }) =>
  read.slug_config?.slug_value ?? stripFacilitySlugPrefix(read.slug);

function diagnosticCodes(r: CsvRecord, errors: string[]): Code[] {
  const systems = splitCsvList(r.diagnostic_report_system);
  const codes = splitCsvList(r.diagnostic_report_code);
  const displays = splitCsvList(r.diagnostic_report_display);
  if (!systems.length && !codes.length && !displays.length) return [];
  if (systems.length !== codes.length || codes.length !== displays.length) {
    errors.push("Diagnostic report system/code/display counts must match");
    return [];
  }
  return codes.map((c, i) => ({
    system: systems[i],
    code: c,
    display: displays[i],
  }));
}

const REFS = {
  specimen: "specimen_slugs",
  observation: "observation_slugs",
  chargeItem: "charge_item_slugs",
  location: "location_names",
  healthcareService: "healthcare_service_name",
} as const;
type Ref = keyof typeof REFS;

const LABELS: Record<Ref, string> = {
  specimen: "Specimen definition",
  observation: "Observation definition",
  chargeItem: "Charge item definition",
  location: "Location",
  healthcareService: "Healthcare service",
};

const refValues = (r: CsvRecord, ref: Ref) =>
  ref === "healthcareService"
    ? [r.healthcare_service_name].filter(Boolean)
    : splitCsvList(r[REFS[ref]]);

/** Name or slug (normalized) → server value to send, per reference type */
async function loadRefs(
  facilityId: string,
  records: CsvRecord[],
): Promise<Record<Ref, Map<string, string>>> {
  const needs = (ref: Ref) => records.some((r) => refValues(r, ref).length);
  const bySlug = async (
    ref: Ref,
    route: Parameters<typeof batchFetchAll>[0],
    params: Parameters<typeof batchFetchAll>[1],
  ) =>
    needs(ref)
      ? new Map(
          (await batchFetchAll<{ slug: string }>(route, params)).map((i) => [
            normalize(stripFacilitySlugPrefix(i.slug)),
            i.slug,
          ]),
        )
      : new Map<string, string>();
  const byName = async (
    ref: Ref,
    items: () => Promise<{ name: string; id: string }[]>,
  ) =>
    needs(ref)
      ? new Map((await items()).map((i) => [normalize(i.name), i.id]))
      : new Map<string, string>();

  const [specimen, observation, chargeItem, location, healthcareService] =
    await Promise.all([
      bySlug("specimen", specimenDefinitionApi.listSpecimenDefinitions, {
        pathParams: { facilityId },
      }),
      bySlug(
        "observation",
        observationDefinitionApi.listObservationDefinition,
        {
          queryParams: { facility: facilityId },
        },
      ),
      bySlug("chargeItem", chargeItemDefinitionApi.listChargeItemDefinition, {
        pathParams: { facilityId },
      }),
      byName("location", () =>
        batchFetchAll(locationApi.list, {
          pathParams: { facility_id: facilityId },
        }),
      ),
      byName("healthcareService", () =>
        batchFetchAll(healthcareServiceApi.listHealthcareService, {
          pathParams: { facilityId },
        }),
      ),
    ]);
  return { specimen, observation, chargeItem, location, healthcareService };
}

const resolve = (ctx: ImportCtx, r: CsvRecord, ref: Ref) =>
  refValues(r, ref)
    .map((v) => ctx.lookups![ref].get(normalize(v)))
    .filter((v): v is string => !!v);

export const activityDefinition: ResourceSpec<
  ActivityDefinitionReadSpec,
  Payload
> = {
  name: "Activity Definition",
  plural: "Activity Definitions",
  fileName: "activity_definitions",
  dataset: "activity-definition",
  categoryPicker: ResourceCategoryResourceType.activity_definition,
  description:
    "Upload a CSV to import activity definitions. Referenced specimens, observations, charge items, locations and healthcare services must already exist; missing categories are created.",

  required: [
    "title",
    "description",
    "usage",
    "classification",
    "code_system",
    "code_value",
    "code_display",
  ],
  optional: [
    "category_name",
    "slug_value",
    "status",
    "kind",
    ...codeCols("body_site"),
    "diagnostic_report_system",
    "diagnostic_report_code",
    "diagnostic_report_display",
    "derived_from_uri",
    "specimen_slugs",
    "observation_slugs",
    "charge_item_slugs",
    "location_names",
    "healthcare_service_name",
  ],
  review: [
    { header: "Title", value: column("title") },
    { header: "Slug", value: ({ record }) => slugOf(record) },
    { header: "Classification", value: column("classification") },
    {
      header: "Category",
      value: ({ record }, ctx) => ctx.category?.title ?? record.category_name,
    },
    { header: "Healthcare Service", value: column("healthcare_service_name") },
  ],
  sample: [
    {
      title: "Complete Blood Count",
      slug_value: "complete-blood-count",
      description: "Complete blood count test",
      usage: "Order CBC for baseline evaluation",
      classification: "laboratory",
      category_name: "Hematology",
      code_system: "http://snomed.info/sct",
      code_value: "26604007",
      code_display: "Complete blood count",
      status: "active",
      kind: "service_request",
      ...codeRecord("body_site", {
        system: "http://snomed.info/sct",
        code: "49852007",
        display: "Structure of median cubital vein",
      }),
      derived_from_uri: "https://example.org/protocols/cbc",
      diagnostic_report_system: "http://loinc.org",
      diagnostic_report_code: "58410-2",
      diagnostic_report_display: "CBC panel - Blood by Automated count",
      specimen_slugs: "whole-blood",
      observation_slugs: "hemoglobin,platelet-count",
      charge_item_slugs: "cbc-charge-item",
      location_names: "Main Lab",
      healthcare_service_name: "Haematology",
    },
  ],

  keyColumn: "slug_value",
  rowKey: slugOf,
  parse: (r, ctx) => {
    const errors: string[] = [];
    const bodySite = code(r, "body_site");
    if (bodySite && !bodySite.system)
      bodySite.system = "http://snomed.info/sct";
    const payload: Payload = {
      title: r.title,
      slug_value: slugOf(r),
      description: r.description,
      usage: r.usage,
      status: (r.status || Status.active).toLowerCase() as Status,
      classification: (
        r.classification || Classification.laboratory
      ).toLowerCase() as Classification,
      kind: (r.kind || Kind.service_request) as Kind,
      code: {
        system: r.code_system || "http://snomed.info/sct",
        code: formatCode(r.code_value) ?? "",
        display: r.code_display,
      },
      body_site: bodySite ?? null,
      diagnostic_report_codes: diagnosticCodes(r, errors),
      derived_from_uri: r.derived_from_uri || null,
      facility: ctx.facilityId!,
    };
    errors.push(...zodParse(PayloadSchema, payload).errors);
    if (!ctx.category && !r.category_name) {
      errors.push("Category name is required unless a category is picked");
    }
    return errors.length ? { errors } : { data: payload, errors };
  },
  validate: async (rows, { facilityId }) => {
    const lookups = await loadRefs(
      facilityId!,
      rows.map((r) => r.record),
    );
    const errors = rows.flatMap(({ record, key }) =>
      (Object.keys(REFS) as Ref[]).flatMap((ref) =>
        refValues(record, ref)
          .filter((v) => !lookups[ref].has(normalize(v)))
          .map((v) => ({ key, reason: `${LABELS[ref]} not found: ${v}` })),
      ),
    );
    return { errors, lookups };
  },
  prepare: async (rows, { facilityId, category }) =>
    category
      ? {}
      : {
          categorySlugs: await upsertResourceCategories({
            facilityId: facilityId!,
            categories: rows.map((r) => r.record.category_name),
            resourceType: ResourceCategoryResourceType.activity_definition,
            slugPrefix: "ad",
          }),
        },

  listRequest: ({ facilityId }) => ({
    route: activityDefinitionApi.listActivityDefinition,
    pathParams: { facilityId: facilityId! },
  }),
  // The list endpoint leaves out references, so exports fetch each item.
  detail: (read, { facilityId }) =>
    request(activityDefinitionApi.retrieveActivityDefinition, {
      pathParams: {
        facilityId: facilityId!,
        activityDefinitionSlug: read.slug,
      },
    }),
  keyOf,
  toRecord: (read) => {
    const diag = read.diagnostic_report_codes ?? [];
    const slugs = (items?: { slug: string }[]) =>
      (items ?? []).map(keyOf).join(",");
    return {
      title: read.title,
      slug_value: keyOf(read),
      description: read.description ?? "",
      usage: read.usage ?? "",
      classification: read.classification,
      category_name: read.category?.title ?? "",
      status: read.status,
      kind: read.kind,
      code_system: read.code?.system ?? "",
      code_value: read.code?.code ?? "",
      code_display: read.code?.display ?? "",
      ...codeRecord("body_site", read.body_site),
      diagnostic_report_system: diag.map((d) => d.system).join(","),
      diagnostic_report_code: diag.map((d) => d.code).join(","),
      diagnostic_report_display: diag.map((d) => d.display).join(","),
      derived_from_uri: read.derived_from_uri ?? "",
      specimen_slugs: slugs(read.specimen_requirements),
      observation_slugs: slugs(read.observation_result_requirements),
      charge_item_slugs: slugs(read.charge_item_definitions),
      location_names: (read.locations ?? []).map((l) => l.name).join(","),
      healthcare_service_name: read.healthcare_service?.name ?? "",
    };
  },
  write: ({ payload, record }, existing, ctx) => {
    const body: ActivityDefinitionCreateSpec = {
      ...payload,
      category:
        ctx.category?.slug ??
        ctx.categorySlugs!.get(normalize(record.category_name))!,
      specimen_requirements: resolve(ctx, record, "specimen"),
      observation_result_requirements: resolve(ctx, record, "observation"),
      charge_item_definitions: resolve(ctx, record, "chargeItem"),
      locations: resolve(ctx, record, "location"),
      healthcare_service: resolve(ctx, record, "healthcareService")[0] ?? null,
    };
    return existing
      ? writeRequest(
          activityDefinitionApi.updateActivityDefinition,
          {
            facilityId: ctx.facilityId!,
            activityDefinitionSlug: existing.slug,
          },
          body,
        )
      : writeRequest(
          activityDefinitionApi.createActivityDefinition,
          { facilityId: ctx.facilityId! },
          body,
        );
  },
};
