import { z } from "zod";

import { CodeSchema, SlugSchema, zodDecimal } from "@/internalTypes/common";
import {
  Preference,
  SpecimenDefinitionStatus,
  type SpecimenDefinitionCreate,
  type SpecimenDefinitionRead,
} from "@/types/emr/specimenDefinition/specimenDefinition";
import specimenDefinitionApi from "@/types/emr/specimenDefinition/specimenDefinitionApi";
import { writeRequest } from "@/Utils/batchWrites";
import { stripFacilitySlugPrefix } from "@/Utils/export";

import { validateCodes } from "./pipeline";
import {
  bool,
  code,
  codeCols,
  codeRecord,
  column,
  compact,
  opt,
  quantity,
  quantityCols,
  quantityRecord,
  str,
  zodParse,
  type CsvRecord,
  type ResourceSpec,
} from "./spec";

const Quantity = z.object({ value: zodDecimal(), unit: CodeSchema });
const Bool = z.boolean({ invalid_type_error: "Must be true or false" });

const PayloadSchema = z.object({
  title: z.string().min(1, "Title is required"),
  slug_value: SlugSchema,
  status: z.nativeEnum(SpecimenDefinitionStatus),
  description: z.string().min(1, "Description is required"),
  derived_from_uri: z.string().url("Must be a valid URL").optional(),
  type_collected: CodeSchema,
  patient_preparation: z.array(CodeSchema),
  collection: z.object({ code: CodeSchema }).optional(),
  type_tested: z
    .object({
      is_derived: Bool,
      preference: z.nativeEnum(Preference),
      single_use: Bool,
      requirement: z.string().optional(),
      retention_time: Quantity.optional(),
      container: z
        .object({
          description: z.string().optional(),
          capacity: Quantity.optional(),
          minimum_volume: z
            .object({
              quantity: Quantity.optional(),
              string: z.string().optional(),
            })
            .refine((v) => !(v.quantity && v.string), {
              message: "Give a minimum volume quantity or text, not both",
            })
            .optional(),
          cap: CodeSchema.optional(),
          preparation: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
});

function toPayload(r: CsvRecord) {
  const collection = code(r, "collection");
  const tested = {
    is_derived: bool(r.is_derived),
    preference: opt(r.preference),
    single_use: bool(r.single_use),
    requirement: opt(r.requirement),
    retention_time: quantity(r, "retention"),
    container: compact({
      description: opt(r.container_description),
      capacity: quantity(r, "container_capacity"),
      minimum_volume: compact({
        quantity: quantity(r, "container_minimum_volume_quantity"),
        string: opt(r.container_minimum_volume_string),
      }),
      cap: code(r, "container_cap"),
      preparation: opt(r.container_preparation),
    }),
  };
  return {
    title: r.title,
    slug_value: r.slug_value,
    status: r.status || SpecimenDefinitionStatus.active,
    description: r.description,
    derived_from_uri: opt(r.derived_from_uri),
    type_collected: code(r, "type_collected"),
    patient_preparation: [],
    collection: collection ? { code: collection } : undefined,
    // care requires is_derived and preference whenever type_tested is sent
    type_tested: compact(tested) && {
      ...tested,
      is_derived: tested.is_derived ?? false,
      preference: tested.preference ?? Preference.preferred,
      single_use: tested.single_use ?? false,
    },
  };
}

const keyOf = (read: SpecimenDefinitionRead) =>
  read.slug_config?.slug_value ?? stripFacilitySlugPrefix(read.slug);

export const specimenDefinition: ResourceSpec<
  SpecimenDefinitionRead,
  SpecimenDefinitionCreate
> = {
  name: "Specimen Definition",
  plural: "Specimen Definitions",
  fileName: "specimen_definitions",
  dataset: "specimen-definition",
  description:
    "Upload a CSV to import specimen definitions. Codes are checked against the terminology server.",

  required: [
    "title",
    "slug_value",
    "description",
    ...codeCols("type_collected"),
  ],
  optional: [
    "status",
    "derived_from_uri",
    ...codeCols("collection"),
    "is_derived",
    "preference",
    "single_use",
    "requirement",
    ...quantityCols("retention"),
    "container_description",
    ...quantityCols("container_capacity"),
    ...quantityCols("container_minimum_volume_quantity"),
    "container_minimum_volume_string",
    ...codeCols("container_cap"),
    "container_preparation",
  ],
  review: [
    { header: "Title", value: column("title") },
    { header: "Slug", value: column("slug_value") },
    { header: "Type Collected", value: column("type_collected_display") },
    { header: "Status", value: column("status") },
  ],
  sample: [
    {
      title: "Blood",
      slug_value: "blood",
      description: "Blood specimen",
      ...codeRecord("type_collected", {
        system: "http://terminology.hl7.org/CodeSystem/v2-0487",
        code: "ACNFLD",
        display: "Fluid, Acne",
      }),
      status: "active",
      ...codeRecord("collection", {
        system: "http://snomed.info/sct",
        code: "278450005",
        display: "Finger stick",
      }),
      is_derived: "true",
      preference: "preferred",
      single_use: "true",
      requirement: "Requirement",
      ...quantityRecord("retention", {
        value: "1.00",
        unit: {
          system: "http://unitsofmeasure.org",
          code: "h",
          display: "hours",
        },
      }),
      container_description: "Container Description",
      ...quantityRecord("container_capacity", {
        value: "5.00",
        unit: {
          system: "http://unitsofmeasure.org",
          code: "mL",
          display: "milliliter",
        },
      }),
      ...quantityRecord("container_minimum_volume_quantity", {
        value: "5.00",
        unit: {
          system: "http://unitsofmeasure.org",
          code: "mL",
          display: "milliliter",
        },
      }),
      ...codeRecord("container_cap", {
        system: "http://terminology.hl7.org/CodeSystem/container-cap",
        code: "black",
        display: "black cap",
      }),
      container_preparation: "Container Prep",
    },
  ],

  keyColumn: "slug_value",
  parse: (r) =>
    zodParse(PayloadSchema, toPayload(r)) as ReturnType<
      ResourceSpec<SpecimenDefinitionRead, SpecimenDefinitionCreate>["parse"]
    >,
  validate: async (rows) => ({
    errors: await validateCodes(rows, (p) => [
      ["Type collected", p.type_collected],
      ["Collection", p.collection?.code],
      ["Retention unit", p.type_tested?.retention_time?.unit],
      ["Container capacity unit", p.type_tested?.container?.capacity?.unit],
      [
        "Minimum volume unit",
        p.type_tested?.container?.minimum_volume?.quantity?.unit,
      ],
      ["Container cap", p.type_tested?.container?.cap],
    ]),
  }),

  listRequest: ({ facilityId }) => ({
    route: specimenDefinitionApi.listSpecimenDefinitions,
    pathParams: { facilityId: facilityId! },
  }),
  keyOf,
  toRecord: (read) => {
    const t = read.type_tested;
    const c = t?.container;
    return {
      title: read.title,
      slug_value: keyOf(read),
      description: read.description,
      status: read.status,
      derived_from_uri: read.derived_from_uri ?? "",
      ...codeRecord("type_collected", read.type_collected),
      ...codeRecord("collection", read.collection?.code),
      is_derived: str(t?.is_derived),
      preference: t?.preference ?? "",
      single_use: str(t?.single_use),
      requirement: t?.requirement ?? "",
      ...quantityRecord("retention", t?.retention_time),
      container_description: c?.description ?? "",
      ...quantityRecord("container_capacity", c?.capacity),
      ...quantityRecord(
        "container_minimum_volume_quantity",
        c?.minimum_volume?.quantity,
      ),
      container_minimum_volume_string: c?.minimum_volume?.string ?? "",
      ...codeRecord("container_cap", c?.cap),
      container_preparation: c?.preparation ?? "",
    };
  },
  write: ({ payload }, existing, { facilityId }) =>
    existing
      ? writeRequest(
          specimenDefinitionApi.updateSpecimenDefinition,
          { facilityId: facilityId!, specimenSlug: existing.slug },
          payload,
        )
      : writeRequest(
          specimenDefinitionApi.createSpecimenDefinition,
          { facilityId: facilityId! },
          payload,
        ),
};
