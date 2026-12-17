import { z } from "zod";

import type { ChargeItemDefinitionCreate } from "@/types/billing/chargeItemDefinition/chargeItemDefinition";
import { ChargeItemDefinitionStatus } from "@/types/billing/chargeItemDefinition/chargeItemDefinition";

import {
  buildHeaderMapping,
  validateNoDuplicateSlugs,
} from "@/internalTypes/common";
import type { Code } from "@/types/base/code/code";
import type {
  MonetaryComponent,
  MonetaryComponentRead,
} from "@/types/base/monetaryComponent/monetaryComponent";
import { MonetaryComponentType } from "@/types/base/monetaryComponent/monetaryComponent";
import type { FacilityRead } from "@/types/facility/facility";
import {
  columnGroupHeaders,
  looseKey,
  readColumnGroups,
} from "@/Utils/columnGroups";

// ─── Required Headers ──────────────────────────────────────────────
export const CHARGE_ITEM_REQUIRED_HEADERS = [
  "title",
  "slug_value",
  "price",
] as const;

export const CHARGE_ITEM_OPTIONAL_HEADERS = [
  "description",
  "purpose",
  "status",
  "derived_from_uri",
  "can_edit_charge_item",
  "mrp",
  "purchase_price",
  ...columnGroupHeaders("tax", ["code", "rate"]),
  ...columnGroupHeaders("discount", ["code", "rate"]),
] as const;

// Same codes care_fe uses for the informational MRP / purchase price components
const MRP_CODE = "mrp";
const PURCHASE_PRICE_CODE = "purchase_price";

// ─── Status Enum ───────────────────────────────────────────────────

// ─── Header Mapping ────────────────────────────────────────────────
export const CHARGE_ITEM_HEADER_MAP: Record<string, string> =
  buildHeaderMapping([
    ...CHARGE_ITEM_REQUIRED_HEADERS,
    ...CHARGE_ITEM_OPTIONAL_HEADERS,
  ]);

// ─── Zod Schema ────────────────────────────────────────────────────
const slugValueRegex = /^[a-z0-9_-]+$/;
const optionalAmount = (label: string) =>
  z
    .string()
    .regex(/^\d+(\.\d+)?$/, `${label} must be a non-negative number`)
    .optional();

/** One tax_N_* / discount_N_* column group. */
const MonetaryGroupSchema = z.object({
  n: z.number(),
  code: z.string(),
  rate: z.string(),
});
type MonetaryGroup = z.infer<typeof MonetaryGroupSchema>;

/** "9", "9%", " 9.0 " → 9; blank → undefined; anything else → null. */
function parseRate(rate: string): number | undefined | null {
  const value = rate.replace(/%/g, "").trim();
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export const ChargeItemRowSchema = z
  .object({
    title: z.string().min(1, "Title is required"),
    slug_value: z
      .string()
      .min(1, "Slug is required")
      .regex(
        slugValueRegex,
        "Slug must contain only lowercase letters, digits, hyphens, and underscores",
      ),
    description: z.string().optional(),
    purpose: z.string().optional(),
    price: z.string().min(1, "Price is required"),
    status: z.nativeEnum(ChargeItemDefinitionStatus).optional(),
    derived_from_uri: z.string().optional(),
    can_edit_charge_item: z.boolean().optional(),
    mrp: optionalAmount("MRP"),
    purchase_price: optionalAmount("Purchase price"),
    taxes: z.array(MonetaryGroupSchema),
    discounts: z.array(MonetaryGroupSchema),
  })
  .superRefine((row, ctx) => {
    for (const [prefix, groups] of [
      ["tax", row.taxes],
      ["discount", row.discounts],
    ] as const) {
      for (const g of groups) {
        if (!g.code)
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [`${prefix}_${g.n}_code`],
            message: "code is required when the rate is filled",
          });
        if (parseRate(g.rate) === null)
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [`${prefix}_${g.n}_rate`],
            message: `"${g.rate}" is not a number (e.g. 9 or 9%)`,
          });
      }
    }
  });

export type ChargeItemRow = z.infer<typeof ChargeItemRowSchema>;

// ─── Cross-Row Validation ──────────────────────────────────────────
export function validateChargeItemRows(
  rows: ChargeItemRow[],
): { identifier: string; reason: string }[] {
  return validateNoDuplicateSlugs(rows, (row) =>
    row.slug_value.trim().toLowerCase(),
  );
}

// ─── Facility Monetary Codes ───────────────────────────────────────
// tax_N_code / tax_N_rate pick one configured definition. The rate (the
// definition's factor in percent, or its fixed amount) is only needed when a
// code is configured at several rates, e.g. the default instance cgst slabs.

/** Tax/discount definitions selectable in care_fe's charge item definition form. */
export function getFacilityMonetaryOptions(facility: FacilityRead) {
  return {
    taxes: facility.instance_tax_monetary_components ?? [],
    discounts: [
      ...(facility.discount_monetary_components ?? []),
      ...(facility.instance_discount_monetary_components ?? []),
    ],
    informationalCodes: facility.instance_informational_codes ?? [],
  };
}

export type FacilityMonetaryOptions = ReturnType<
  typeof getFacilityMonetaryOptions
>;

/** The rate written to tax_N_rate / discount_N_rate (used by export too). */
export function monetaryComponentRate(component: MonetaryComponent): string {
  const rate = component.factor ?? component.amount;
  return rate == null ? "" : String(Number(rate));
}

const componentLabel = (c: MonetaryComponent) => {
  const rate = monetaryComponentRate(c);
  return `${c.code?.code ?? ""}${rate && ` @ ${rate}${c.factor != null ? "%" : ""}`}`;
};

function resolveMonetaryGroup(
  group: MonetaryGroup,
  available: MonetaryComponentRead[],
): MonetaryComponentRead | string {
  // Match the code, or the definition's title / code display ("CGST", "CGST @ 9")
  const key = looseKey(group.code);
  const byCode = available.filter((c) =>
    [c.code?.code, c.code?.display, c.title].some(
      (name) => name && looseKey(name) === key,
    ),
  );
  const rate = parseRate(group.rate);
  const matches =
    rate == null
      ? byCode
      : byCode.filter((c) => Number(c.factor ?? c.amount) === rate);
  if (matches.length === 1) return matches[0];
  if (!byCode.length) {
    const known = [...new Set(available.map((c) => c.code?.code))].join(", ");
    return `"${group.code}" is not configured on this facility (available: ${known || "none"})`;
  }
  const rates = byCode.map(componentLabel).join(", ");
  return matches.length
    ? `"${group.code}" is configured at several rates, set the rate column (one of: ${rates})`
    : `"${group.code}" has no rate ${group.rate} (available: ${rates})`;
}

function resolveMonetaryGroups(
  label: string,
  groups: MonetaryGroup[],
  available: MonetaryComponentRead[],
): { components: MonetaryComponentRead[]; errors: string[] } {
  const components: MonetaryComponentRead[] = [];
  const errors: string[] = [];
  for (const group of groups) {
    const result = resolveMonetaryGroup(group, available);
    if (typeof result === "string")
      errors.push(`${label} ${group.n}: ${result}`);
    else if (components.some((c) => c.code?.code === result.code?.code))
      // backend rejects the same code twice for one component type
      errors.push(`${label} ${group.n}: repeats code "${result.code?.code}"`);
    else components.push(result);
  }
  return { components, errors };
}

/** Review-time errors for taxes/discounts not configured on the facility. */
export function validateMonetaryCodes(
  rows: ChargeItemRow[],
  options: FacilityMonetaryOptions,
): { identifier: string; reason: string }[] {
  return rows.flatMap((row) =>
    [
      ...resolveMonetaryGroups("Tax", row.taxes, options.taxes).errors,
      ...resolveMonetaryGroups("Discount", row.discounts, options.discounts)
        .errors,
    ].map((reason) => ({
      identifier: row.slug_value.trim().toLowerCase(),
      reason,
    })),
  );
}

// ─── API Payload ───────────────────────────────────────────────────
function informationalComponent(
  amount: string | undefined,
  code: string,
  display: string,
  informationalCodes: Code[],
): MonetaryComponent[] {
  if (!amount) return [];
  return [
    {
      monetary_component_type: MonetaryComponentType.informational,
      amount,
      code: informationalCodes.find((c) => c.code === code) ?? {
        code,
        system: "care",
        display,
      },
      conditions: [],
    },
  ];
}

function selectedComponents(
  label: string,
  groups: MonetaryGroup[],
  available: MonetaryComponentRead[],
  type: MonetaryComponentType,
): MonetaryComponent[] {
  const { components, errors } = resolveMonetaryGroups(
    label,
    groups,
    available,
  );
  if (errors.length) throw new Error(errors.join("; "));
  // Same shape care_fe's form sends: the definition, minus its title
  return components.map(({ title: _title, ...component }) => ({
    ...component,
    monetary_component_type: type,
    conditions: component.conditions ?? [],
  }));
}

export function toChargeItemCreatePayload(
  row: ChargeItemRow,
  categorySlug: string,
  options: FacilityMonetaryOptions,
): ChargeItemDefinitionCreate {
  return {
    title: row.title.trim(),
    slug_value: row.slug_value.trim(),
    status: row.status ?? ChargeItemDefinitionStatus.active,
    category: categorySlug,
    description: row.description?.trim() || "",
    purpose: row.purpose?.trim() || "",
    can_edit_charge_item: row.can_edit_charge_item ?? true,
    discount_configuration: null,
    price_components: [
      {
        monetary_component_type: MonetaryComponentType.base,
        amount: row.price.trim(),
      },
      ...informationalComponent(
        row.mrp,
        MRP_CODE,
        "MRP",
        options.informationalCodes,
      ),
      ...informationalComponent(
        row.purchase_price,
        PURCHASE_PRICE_CODE,
        "Purchase Price",
        options.informationalCodes,
      ),
      ...selectedComponents(
        "Tax",
        row.taxes,
        options.taxes,
        MonetaryComponentType.tax,
      ),
      ...selectedComponents(
        "Discount",
        row.discounts,
        options.discounts,
        MonetaryComponentType.discount,
      ),
    ],
    ...(row.derived_from_uri?.trim() && {
      derived_from_uri: row.derived_from_uri.trim(),
    }),
  };
}

// ─── Sample CSV ────────────────────────────────────────────────────
// Tax/discount codes are care's defaults (cgst/sgst slabs, oldage discount);
// they must match what's configured on the target facility.
export const CHARGE_ITEM_SAMPLE_CSV = {
  headers: [
    "title",
    "slug_value",
    "description",
    "purpose",
    "price",
    "status",
    "derived_from_uri",
    "can_edit_charge_item",
    "mrp",
    "purchase_price",
    "tax_1_code",
    "tax_1_rate",
    "tax_2_code",
    "tax_2_rate",
    "discount_1_code",
    "discount_1_rate",
  ],
  rows: [
    [
      "Consultation Fee",
      "consultation-fee",
      "Doctor consultation fee",
      "Consultation charge",
      "250",
      "active",
      "",
      "true",
      "300",
      "200",
      "",
      "",
      "",
      "",
      "",
      "",
    ],
    [
      "Dressing Kit",
      "dressing-kit",
      "Sterile dressing kit",
      "Wound dressing",
      "450",
      "active",
      "http://example.org/fhir/ChargeItemDefinition/dressing-kit",
      "false",
      "500",
      "320",
      "cgst",
      "9",
      "sgst",
      "9",
      "oldage",
      "10",
    ],
    [
      "Bed Charges",
      "bed-charges",
      "Per day bed charge",
      "Bed usage",
      "1500",
      "draft",
      "",
      "false",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
    ],
  ],
};

// ─── Parse Row ─────────────────────────────────────────────────────
export function parseChargeItemRow(
  row: string[],
  headerIndices: Record<string, number>,
): Record<string, unknown> {
  const get = (key: string) => row[headerIndices[key]]?.trim() ?? "";

  const groups = (prefix: string) =>
    readColumnGroups(get, prefix, ["code", "rate"] as const).map(
      ({ n, values }) => ({ n, ...values }),
    );

  const canEditStr = get("can_edit_charge_item").toLowerCase();
  const canEditChargeItem =
    canEditStr === "true" ? true : canEditStr === "false" ? false : undefined;

  return {
    title: get("title"),
    slug_value: get("slug_value"),
    description: get("description") || undefined,
    purpose: get("purpose") || undefined,
    price: get("price"),
    status: get("status") || undefined,
    derived_from_uri: get("derived_from_uri") || undefined,
    can_edit_charge_item: canEditChargeItem,
    mrp: get("mrp") || undefined,
    purchase_price: get("purchase_price") || undefined,
    taxes: groups("tax"),
    discounts: groups("discount"),
  };
}
