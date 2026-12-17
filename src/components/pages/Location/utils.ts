import { buildHeaderMapping } from "@/internalTypes/common";
import {
  InventoryUsage,
  InventoryUsageOptions,
  LocationForm,
} from "@/types/location/location";
import { normalize } from "@/Utils/importHelpers";
import { z } from "zod";

// ─── Location Types → Form Codes ───────────────────────────────────
const FORM_LABEL_TO_CODE = {
  bed: "bd",
  building: "bu",
  cabinet: "ca",
  corridor: "co",
  house: "ho",
  jurisdiction: "jdn",
  level: "lvl",
  road: "rd",
  room: "ro",
  site: "si",
  vehicle: "ve",
  virtual: "vi",
  ward: "wa",
  wing: "wi",
  area: "area",
} as const satisfies Record<string, LocationForm>;

export type LocationType = keyof typeof FORM_LABEL_TO_CODE;

const LOCATION_TYPES = Object.keys(FORM_LABEL_TO_CODE) as [
  LocationType,
  ...LocationType[],
];

/** Form code → type label, e.g. "wa" → "ward" (used by the export). */
export const FORM_CODE_TO_LABEL = Object.fromEntries(
  Object.entries(FORM_LABEL_TO_CODE).map(([label, code]) => [code, label]),
) as Record<LocationForm, LocationType>;

// Only beds cannot have departments
export const canHaveDepartments = (form: LocationForm) => form !== "bd";

// ─── Columns ───────────────────────────────────────────────────────
/** One row per location; rows link to their parent through id/parent_id. */
export const LOCATION_HEADERS = [
  "id",
  "name",
  "type",
  "description",
  "inventory_usage",
  "parent_id",
  "department",
] as const;

export const LOCATION_REQUIRED_HEADERS = ["id", "name"] as const;

export const LOCATION_HEADER_MAP = buildHeaderMapping(LOCATION_HEADERS);

// ─── Zod Schema ────────────────────────────────────────────────────
export const LocationRowSchema = z.object({
  id: z.string().min(1, "id is required"),
  name: z.string().min(1, "Location name is required"),
  // Blank type defaults to room; matched case-insensitively.
  type: z.preprocess(
    (value) => normalize(String(value ?? "")) || "room",
    z.enum(LOCATION_TYPES, {
      errorMap: (_, ctx) => ({
        message: `Invalid location type "${ctx.data}". Valid types: ${LOCATION_TYPES.join(", ")}`,
      }),
    }),
  ),
  description: z.string().optional(),
  // Blank leaves the backend default ("none").
  inventory_usage: z.preprocess(
    (value) => normalize(String(value ?? "")) || undefined,
    z
      .enum(InventoryUsageOptions, {
        errorMap: (_, ctx) => ({
          message: `Invalid inventory usage "${ctx.data}". Valid values: ${InventoryUsageOptions.join(", ")}`,
        }),
      })
      .optional(),
  ),
  parent_id: z.string().optional(),
  department: z.string().optional(),
});

export type LocationRow = z.infer<typeof LocationRowSchema> & {
  /** Parent's name, filled in after parsing for the review table. */
  parent_name?: string;
};

export function parseLocationRow(
  row: string[],
  headerIndices: Record<string, number>,
): Record<string, string> {
  return Object.fromEntries(
    LOCATION_HEADERS.map((key) => [key, row[headerIndices[key]]?.trim() ?? ""]),
  );
}

export const locationKey = (id: string | undefined) => normalize(id ?? "");

// ─── Parse Departments ─────────────────────────────────────────────
export function parseDepartmentNames(value?: string): string[] {
  return (value ?? "")
    .split(/[;,]/)
    .map((name) => name.trim())
    .filter(Boolean);
}

// ─── Cross-Row Validation ──────────────────────────────────────────
export interface LocationValidationError {
  identifier: string;
  reason: string;
}

/**
 * Duplicate ids, unknown or circular parents, and department problems.
 * A row is also rejected when anything above it is, since it would
 * otherwise be created without its parent.
 */
export function validateLocationRows(
  rows: LocationRow[],
  departmentIds: Map<string, string>,
): LocationValidationError[] {
  const byId = new Map<string, LocationRow>();
  const ownErrors = new Map<string, string[]>();
  const addError = (id: string, reason: string) => {
    const reasons = ownErrors.get(id) ?? [];
    if (!reasons.includes(reason)) reasons.push(reason);
    ownErrors.set(id, reasons);
  };

  for (const row of rows) {
    const id = locationKey(row.id);
    if (byId.has(id)) addError(id, `Duplicate id "${row.id}"`);
    else byId.set(id, row);

    const departments = parseDepartmentNames(row.department);
    if (
      departments.length &&
      !canHaveDepartments(FORM_LABEL_TO_CODE[row.type])
    ) {
      addError(id, "Beds cannot have managing organizations assigned");
    }
    for (const name of departments) {
      if (!departmentIds.has(normalize(name))) {
        addError(id, `Department "${name}" not found in this facility`);
      }
    }
  }

  const errors: LocationValidationError[] = [];
  for (const [id, reasons] of ownErrors) {
    for (const reason of reasons) errors.push({ identifier: id, reason });
  }

  // Walk up from each row to the top level.
  for (const [id, row] of byId) {
    const chain = [id];
    let parentId = locationKey(row.parent_id);
    while (parentId) {
      const isDirect = chain.length === 1;
      let reason: string | undefined;
      const parent = byId.get(parentId);
      if (chain.includes(parentId)) {
        reason = `Circular parent reference: ${[...chain, parentId].join(" → ")}`;
      } else if (!parent) {
        reason = isDirect
          ? `parent_id "${row.parent_id}" not found in the file (or that row has errors)`
          : `Location "${parentId}" above this row is not in the file (or has errors)`;
      } else if (ownErrors.has(parentId)) {
        reason = `${isDirect ? "Parent" : "Location above this row"} "${parent.name}" has errors`;
      }
      if (reason) {
        errors.push({ identifier: id, reason });
        break;
      }
      chain.push(parentId);
      parentId = locationKey(parent!.parent_id);
    }
  }

  return errors;
}

// ─── API Payload ───────────────────────────────────────────────────
export function toLocationCreatePayload(row: LocationRow) {
  const form = FORM_LABEL_TO_CODE[row.type];
  return {
    name: row.name.trim(),
    form,
    mode: form === "bd" ? ("instance" as const) : ("kind" as const),
    status: "active" as const,
    operational_status: "U" as const,
    description: row.description?.trim() || "",
    organizations: [] as string[],
    ...(row.inventory_usage && {
      inventory_usage: row.inventory_usage as InventoryUsage,
    }),
  };
}

// ─── Sample CSV ────────────────────────────────────────────────────
export const LOCATION_SAMPLE_CSV = {
  headers: [...LOCATION_HEADERS],
  rows: [
    [
      "MB",
      "Main Building",
      "building",
      "Main hospital block",
      "none",
      "",
      "Administration",
    ],
    [
      "MB-G",
      "Ground Floor",
      "level",
      "Outpatient and emergency services",
      "none",
      "MB",
      "",
    ],
    [
      "PHARM",
      "Main Pharmacy",
      "room",
      "Central pharmacy store",
      "store",
      "MB-G",
      "Pharmacy",
    ],
    [
      "ER",
      "Emergency Room",
      "room",
      "24x7 emergency care",
      "consumption",
      "MB-G",
      "Emergency Medicine",
    ],
    ["MB-1", "First Floor", "level", "Inpatient wards", "none", "MB", ""],
    [
      "GW",
      "General Ward",
      "ward",
      "20-bed general medicine ward",
      "consumption",
      "MB-1",
      "General Medicine",
    ],
    ["GW-B1", "Bed 1", "bed", "Window side", "none", "GW", ""],
    ["GW-B2", "Bed 2", "bed", "Near nursing station", "none", "GW", ""],
    [
      "ICU",
      "Intensive Care Unit",
      "ward",
      "Cardiac intensive care",
      "consumption",
      "MB-1",
      "Cardiology",
    ],
    ["ICU-B1", "ICU Bed 1", "bed", "Ventilator ready", "none", "ICU", ""],
  ],
};
