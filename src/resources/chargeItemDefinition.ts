import { z } from "zod";

import { SlugSchema } from "@/internalTypes/common";
import { MonetaryComponentType } from "@/types/base/monetaryComponent/monetaryComponent";
import { ResourceCategoryResourceType } from "@/types/base/resourceCategory/resourceCategory";
import {
  ChargeItemDefinitionStatus,
  type ChargeItemDefinitionBase,
  type ChargeItemDefinitionCreate,
} from "@/types/billing/chargeItemDefinition/chargeItemDefinition";
import chargeItemDefinitionApi from "@/types/billing/chargeItemDefinition/chargeItemDefinitionApi";
import { writeRequest } from "@/Utils/batchWrites";
import { stripFacilitySlugPrefix } from "@/Utils/export";
import { upsertResourceCategories } from "@/Utils/resourceCategory";

import {
  bool,
  column,
  opt,
  zodParse,
  type CsvRecord,
  type ResourceSpec,
} from "./spec";

const normalize = (value: string) => value.trim().toLowerCase();

const PayloadSchema = z.object({
  title: z.string().min(1, "Title is required"),
  slug_value: SlugSchema,
  price: z.string().min(1, "Price is required"),
  status: z.nativeEnum(ChargeItemDefinitionStatus),
  version: z.number().int().positive().optional(),
  can_edit_charge_item: z.boolean({
    invalid_type_error: "can_edit_charge_item must be true or false",
  }),
});

function toPayload(r: CsvRecord): Omit<ChargeItemDefinitionCreate, "category"> {
  return {
    title: r.title,
    slug_value: r.slug_value,
    status: (r.status ||
      ChargeItemDefinitionStatus.active) as ChargeItemDefinitionStatus,
    description: r.description,
    purpose: r.purpose,
    can_edit_charge_item: (bool(r.can_edit_charge_item) ?? true) as boolean,
    discount_configuration: null,
    price_components: [
      { monetary_component_type: MonetaryComponentType.base, amount: r.price },
    ],
    derived_from_uri: opt(r.derived_from_uri),
    version: r.version ? Number(r.version) : undefined,
  };
}

const keyOf = (read: ChargeItemDefinitionBase) =>
  read.slug_config?.slug_value ?? stripFacilitySlugPrefix(read.slug);

export const chargeItemDefinition: ResourceSpec<
  ChargeItemDefinitionBase,
  ChargeItemDefinitionCreate
> = {
  name: "Charge Item Definition",
  plural: "Charge Item Definitions",
  fileName: "charge_item_definitions",
  categoryPicker: ResourceCategoryResourceType.charge_item_definition,
  description:
    "Upload a CSV to import charge item definitions. Missing categories are created.",

  required: ["title", "slug_value", "price"],
  optional: [
    "category",
    "description",
    "purpose",
    "status",
    "derived_from_uri",
    "version",
    "can_edit_charge_item",
  ],
  review: [
    { header: "Title", value: column("title") },
    { header: "Slug", value: column("slug_value") },
    { header: "Price", value: column("price") },
    {
      header: "Category",
      value: ({ record }, ctx) => ctx.category?.title ?? record.category,
    },
  ],
  sample: [
    {
      title: "Consultation Fee",
      slug_value: "consultation-fee",
      category: "Consultation Charges",
      description: "Doctor consultation fee",
      purpose: "Consultation charge",
      price: "250",
    },
    {
      title: "Bed Charges",
      slug_value: "bed-charges",
      category: "Bed Charges",
      description: "Per day bed charge",
      purpose: "Bed usage",
      price: "1500",
      status: "draft",
      version: "1",
      can_edit_charge_item: "false",
    },
  ],

  keyColumn: "slug_value",
  parse: (r, ctx) => {
    const payload = toPayload(r);
    const { errors } = zodParse(PayloadSchema, { ...payload, price: r.price });
    if (r.version && Number.isNaN(Number(r.version))) {
      errors.push("version must be a number");
    }
    if (!ctx.category && !r.category) {
      errors.push("category is required unless a category is picked");
    }
    return errors.length
      ? { errors }
      : { data: payload as ChargeItemDefinitionCreate, errors };
  },
  prepare: async (rows, { facilityId, category }) => {
    if (category) return {};
    return {
      categorySlugs: await upsertResourceCategories({
        facilityId: facilityId!,
        categories: rows.map((r) => r.record.category),
        resourceType: ResourceCategoryResourceType.charge_item_definition,
        slugPrefix: "cid",
      }),
    };
  },

  listRequest: ({ facilityId }) => ({
    route: chargeItemDefinitionApi.listChargeItemDefinition,
    pathParams: { facilityId: facilityId! },
  }),
  keyOf,
  toRecord: (read) => ({
    title: read.title,
    slug_value: keyOf(read),
    price: String(
      read.price_components?.find(
        (pc) => pc.monetary_component_type === MonetaryComponentType.base,
      )?.amount ?? "",
    ),
    category: read.category?.title ?? "",
    description: read.description ?? "",
    purpose: read.purpose ?? "",
    status: read.status,
    derived_from_uri: read.derived_from_uri ?? "",
    version: "",
    can_edit_charge_item: String(read.can_edit_charge_item),
  }),
  write: ({ payload, record }, existing, ctx) => {
    const body = {
      ...payload,
      category:
        ctx.category?.slug ??
        ctx.categorySlugs!.get(normalize(record.category))!,
    };
    return existing
      ? writeRequest(
          chargeItemDefinitionApi.updateChargeItemDefinition,
          { facilityId: ctx.facilityId!, slug: existing.slug },
          body,
        )
      : writeRequest(
          chargeItemDefinitionApi.createChargeItemDefinition,
          { facilityId: ctx.facilityId! },
          body,
        );
  },
};
