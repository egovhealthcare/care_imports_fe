import { z } from "zod";

import { request } from "@/apis/request";
import { SlugSchema } from "@/internalTypes/common";
import {
  MonetaryComponentType,
  type MonetaryComponent,
  type MonetaryComponentRead,
} from "@/types/base/monetaryComponent/monetaryComponent";
import { ResourceCategoryResourceType } from "@/types/base/resourceCategory/resourceCategory";
import {
  ChargeItemDefinitionStatus,
  type ChargeItemDefinitionBase,
  type ChargeItemDefinitionCreate,
} from "@/types/billing/chargeItemDefinition/chargeItemDefinition";
import chargeItemDefinitionApi from "@/types/billing/chargeItemDefinition/chargeItemDefinitionApi";
import type { FacilityRead } from "@/types/facility/facility";
import facilityApi from "@/types/facility/facilityApi";
import { writeRequest } from "@/Utils/batchWrites";
import {
  columnGroupHeaders,
  looseKey,
  MAX_COLUMN_GROUPS,
  readColumnGroups,
} from "@/Utils/columnGroups";
import { stripFacilitySlugPrefix } from "@/Utils/export";
import { upsertResourceCategories } from "@/Utils/resourceCategory";

import {
  bool,
  column,
  opt,
  str,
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

// Informational codes care_fe uses for MRP / purchase price
const INFORMATIONAL = { mrp: "MRP", purchase_price: "Purchase Price" };
const GROUPS = [
  { prefix: "tax", label: "Tax", type: MonetaryComponentType.tax },
  {
    prefix: "discount",
    label: "Discount",
    type: MonetaryComponentType.discount,
  },
] as const;

const groupsOf = (r: CsvRecord, prefix: string) =>
  readColumnGroups((h) => r[h], prefix, ["code", "rate"] as const);

/** "9", "9%", " 9.0 " → 9; blank → undefined; anything else → null. */
function parseRate(rate: string): number | undefined | null {
  const value = rate.replace(/%/g, "").trim();
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** The definition's factor (percent) or fixed amount, as written to *_rate. */
const rateOf = (c: MonetaryComponent) => {
  const rate = c.factor ?? c.amount;
  return rate == null ? "" : String(Number(rate));
};

const labelOf = (c: MonetaryComponent) =>
  `${c.code?.code ?? ""}${rateOf(c) && ` @ ${rateOf(c)}${c.factor != null ? "%" : ""}`}`;

function resolveGroup(
  code: string,
  rate: string,
  available: MonetaryComponentRead[],
): MonetaryComponentRead | string {
  const key = looseKey(code);
  const byCode = available.filter((c) =>
    [c.code?.code, c.code?.display, c.title].some(
      (name) => name && looseKey(name) === key,
    ),
  );
  const wanted = parseRate(rate);
  const matches =
    wanted == null
      ? byCode
      : byCode.filter((c) => Number(c.factor ?? c.amount) === wanted);
  if (matches.length === 1) return matches[0];
  if (!byCode.length) {
    const known = [...new Set(available.map((c) => c.code?.code))].join(", ");
    return `"${code}" is not configured on this facility (available: ${known || "none"})`;
  }
  const rates = byCode.map(labelOf).join(", ");
  return matches.length
    ? `"${code}" is configured at several rates, set the rate column (one of: ${rates})`
    : `"${code}" has no rate ${rate} (available: ${rates})`;
}

/** Taxes, discounts and informational amounts, matched to the facility's definitions. */
function facilityComponents(
  r: CsvRecord,
  facility: FacilityRead,
): { components: MonetaryComponent[]; errors: string[] } {
  const available = {
    tax: facility.instance_tax_monetary_components ?? [],
    discount: [
      ...(facility.discount_monetary_components ?? []),
      ...(facility.instance_discount_monetary_components ?? []),
    ],
  };
  const errors: string[] = [];
  const components: MonetaryComponent[] = Object.entries(INFORMATIONAL)
    .filter(([column]) => r[column])
    .map(([code, display]) => ({
      monetary_component_type: MonetaryComponentType.informational,
      amount: r[code],
      code: facility.instance_informational_codes?.find(
        (c) => c.code === code,
      ) ?? { code, system: "care", display },
      conditions: [],
    }));
  for (const { prefix, label, type } of GROUPS) {
    const picked = new Set<string | undefined>();
    for (const { n, values } of groupsOf(r, prefix)) {
      const found = resolveGroup(values.code, values.rate, available[prefix]);
      if (typeof found === "string") errors.push(`${label} ${n}: ${found}`);
      else if (picked.has(found.code?.code))
        // the backend rejects the same code twice for one component type
        errors.push(`${label} ${n}: repeats code "${found.code?.code}"`);
      else {
        picked.add(found.code?.code);
        // Same shape care_fe's form sends: the definition, minus its title
        const { title: _title, ...component } = found;
        components.push({
          ...component,
          monetary_component_type: type,
          conditions: component.conditions ?? [],
        });
      }
    }
  }
  return { components, errors };
}

function groupErrors(r: CsvRecord): string[] {
  const errors = (["mrp", "purchase_price"] as const)
    .filter((c) => r[c] && !/^\d+(\.\d+)?$/.test(r[c]))
    .map((c) => `${c} must be a non-negative number`);
  for (const { prefix } of GROUPS) {
    for (const { n, values } of groupsOf(r, prefix)) {
      if (!values.code)
        errors.push(
          `${prefix}_${n}_code: code is required when the rate is filled`,
        );
      if (parseRate(values.rate) === null)
        errors.push(
          `${prefix}_${n}_rate: "${values.rate}" is not a number (e.g. 9 or 9%)`,
        );
    }
  }
  return errors;
}

const needsFacility = (r: CsvRecord) =>
  Boolean(r.mrp || r.purchase_price) ||
  GROUPS.some(({ prefix }) => groupsOf(r, prefix).length > 0);

const formatGroups = (r: CsvRecord, prefix: string) =>
  groupsOf(r, prefix)
    .map(({ values }) =>
      values.rate ? `${values.code} @ ${values.rate}` : values.code,
    )
    .join("; ");

function groupRecord(read: ChargeItemDefinitionBase, prefix: string) {
  const components = (read.price_components ?? []).filter(
    (c) => c.monetary_component_type === prefix,
  );
  return Object.fromEntries(
    components.slice(0, MAX_COLUMN_GROUPS).flatMap((c, i) => [
      [`${prefix}_${i + 1}_code`, c.code?.code ?? ""],
      [`${prefix}_${i + 1}_rate`, rateOf(c)],
    ]),
  );
}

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
    "mrp",
    "purchase_price",
    ...columnGroupHeaders("tax", ["code", "rate"]),
    ...columnGroupHeaders("discount", ["code", "rate"]),
  ],
  review: [
    { header: "Title", value: column("title") },
    { header: "Slug", value: column("slug_value") },
    { header: "Price", value: column("price") },
    { header: "Taxes", value: ({ record }) => formatGroups(record, "tax") },
    {
      header: "Discounts",
      value: ({ record }) => formatGroups(record, "discount"),
    },
    {
      header: "Category",
      value: ({ record }, ctx) => ctx.category?.title ?? record.category,
    },
  ],
  // Tax/discount codes are care's defaults (cgst/sgst slabs, oldage); they
  // must match what's configured on the target facility.
  sample: [
    {
      title: "Consultation Fee",
      slug_value: "consultation-fee",
      category: "Consultation Charges",
      description: "Doctor consultation fee",
      purpose: "Consultation charge",
      price: "250",
      status: "active",
      can_edit_charge_item: "true",
      mrp: "300",
      purchase_price: "200",
    },
    {
      title: "Dressing Kit",
      slug_value: "dressing-kit",
      category: "Consumables",
      description: "Sterile dressing kit",
      purpose: "Wound dressing",
      price: "450",
      status: "active",
      derived_from_uri:
        "http://example.org/fhir/ChargeItemDefinition/dressing-kit",
      can_edit_charge_item: "false",
      mrp: "500",
      purchase_price: "320",
      tax_1_code: "cgst",
      tax_1_rate: "9",
      tax_2_code: "sgst",
      tax_2_rate: "9%",
      discount_1_code: "oldage",
      discount_1_rate: "10",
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
      tax_1_code: "CGST",
      tax_1_rate: "6",
      tax_2_code: "SGST",
      tax_2_rate: "6",
    },
  ],

  keyColumn: "slug_value",
  parse: (r, ctx) => {
    const payload = toPayload(r);
    const { errors } = zodParse(PayloadSchema, { ...payload, price: r.price });
    if (r.version && Number.isNaN(Number(r.version))) {
      errors.push("version must be a number");
    }
    errors.push(...groupErrors(r));
    if (!ctx.category && !r.category) {
      errors.push("category is required unless a category is picked");
    }
    return errors.length
      ? { errors }
      : { data: payload as ChargeItemDefinitionCreate, errors };
  },
  validate: async (rows, { facilityId }) => {
    if (!rows.some((r) => needsFacility(r.record))) return { errors: [] };
    const facility = await request(facilityApi.get, {
      pathParams: { facilityId: facilityId! },
    });
    const errors: { key: string; reason: string }[] = [];
    const priceComponents = new Map<string, string>();
    for (const { record, key } of rows) {
      const found = facilityComponents(record, facility);
      errors.push(...found.errors.map((reason) => ({ key, reason })));
      priceComponents.set(key, JSON.stringify(found.components));
    }
    return { errors, lookups: { priceComponents } };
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
    ...Object.fromEntries(
      Object.keys(INFORMATIONAL).map((code) => [
        code,
        str(
          read.price_components?.find(
            (c) =>
              c.monetary_component_type ===
                MonetaryComponentType.informational && c.code?.code === code,
          )?.amount,
        ),
      ]),
    ),
    ...groupRecord(read, "tax"),
    ...groupRecord(read, "discount"),
  }),
  write: ({ payload, record }, existing, ctx) => {
    const extra: MonetaryComponent[] = JSON.parse(
      ctx.lookups?.priceComponents?.get(record.slug_value) ?? "[]",
    );
    const body = {
      ...payload,
      price_components: [...payload.price_components, ...extra],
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
