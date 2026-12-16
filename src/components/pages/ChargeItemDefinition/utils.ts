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
  "tax_codes",
  "discount_codes",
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

export const ChargeItemRowSchema = z.object({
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
  tax_codes: z.array(z.string()),
  discount_codes: z.array(z.string()),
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
// Encoding: `code@rate` (e.g. `cgst@9`), where rate is the definition's factor
// (percent) or fixed amount. A bare `code` works when only one definition uses it.
// The rate is needed because e.g. the default instance taxes reuse `cgst` per slab.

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

/** `code@rate` reference for a component (used by export for round-trip). */
export function monetaryComponentRef(component: MonetaryComponent): string {
  const rate = component.factor ?? component.amount;
  return rate == null
    ? (component.code?.code ?? "")
    : `${component.code?.code ?? ""}@${Number(rate)}`;
}

function resolveMonetaryRef(
  ref: string,
  available: MonetaryComponentRead[],
): MonetaryComponentRead | string {
  const at = ref.lastIndexOf("@");
  const code = at === -1 ? ref : ref.slice(0, at);
  const rate = at === -1 ? undefined : Number(ref.slice(at + 1));
  const matches = available.filter(
    (c) =>
      c.code?.code === code &&
      (rate === undefined || Number(c.factor ?? c.amount) === rate),
  );
  if (matches.length === 1) return matches[0];
  const known = available.map(monetaryComponentRef).join(", ");
  return matches.length
    ? `"${ref}" is ambiguous, use one of: ${matches.map(monetaryComponentRef).join(", ")}`
    : `"${ref}" is not configured on this facility (available: ${known || "none"})`;
}

function resolveMonetaryRefs(
  refs: string[],
  available: MonetaryComponentRead[],
): { components: MonetaryComponentRead[]; errors: string[] } {
  const components: MonetaryComponentRead[] = [];
  const errors: string[] = [];
  for (const ref of refs) {
    const result = resolveMonetaryRef(ref, available);
    if (typeof result === "string") errors.push(result);
    else if (components.some((c) => c.code?.code === result.code?.code))
      // backend rejects the same code twice for one component type
      errors.push(`"${ref}" repeats code "${result.code?.code}"`);
    else components.push(result);
  }
  return { components, errors };
}

/** Review-time errors for tax/discount references not configured on the facility. */
export function validateMonetaryCodes(
  rows: ChargeItemRow[],
  options: FacilityMonetaryOptions,
): { identifier: string; reason: string }[] {
  return rows.flatMap((row) =>
    (
      [
        ["Tax", row.tax_codes, options.taxes],
        ["Discount", row.discount_codes, options.discounts],
      ] as const
    ).flatMap(([kind, refs, available]) =>
      resolveMonetaryRefs(refs, available).errors.map((error) => ({
        identifier: row.slug_value.trim().toLowerCase(),
        reason: `${kind} ${error}`,
      })),
    ),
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
  refs: string[],
  available: MonetaryComponentRead[],
  type: MonetaryComponentType,
): MonetaryComponent[] {
  const { components, errors } = resolveMonetaryRefs(refs, available);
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
        row.tax_codes,
        options.taxes,
        MonetaryComponentType.tax,
      ),
      ...selectedComponents(
        row.discount_codes,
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
    "tax_codes",
    "discount_codes",
  ],
  rows: [
    [
      "Consultation Fee",
      "consultation-fee",
      "Doctor consultation fee",
      "Consultation charge",
      "250",
      "",
      "",
      "",
      "300",
      "200",
      "",
      "",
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
    ],
  ],
};

// ─── Parse Row ─────────────────────────────────────────────────────
export function parseChargeItemRow(
  row: string[],
  headerIndices: Record<string, number>,
): Record<string, unknown> {
  const get = (key: string) => row[headerIndices[key]]?.trim() ?? "";

  // ;-separated codes, deduped (backend rejects the same code twice per type)
  const codeList = (key: string) => [
    ...new Set(
      get(key)
        .split(";")
        .map((c) => c.trim())
        .filter(Boolean),
    ),
  ];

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
    tax_codes: codeList("tax_codes"),
    discount_codes: codeList("discount_codes"),
  };
}
