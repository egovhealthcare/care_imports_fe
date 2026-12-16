import {
  InventoryUsage,
  InventoryUsageOptions,
  LocationForm,
} from "@/types/location/location";
import { normalize } from "@/Utils/importHelpers";
import { z } from "zod";

// ─── Shared Helpers ────────────────────────────────────────────────

const LOCATION_TYPES = [
  "bed",
  "building",
  "cabinet",
  "corridor",
  "house",
  "jurisdiction",
  "level",
  "road",
  "room",
  "site",
  "vehicle",
  "virtual",
  "ward",
  "wing",
  "area",
] as const;

export type LocationType = (typeof LOCATION_TYPES)[number];

// ─── Location Form Labels → Codes ──────────────────────────────────
const FORM_LABEL_TO_CODE: Record<LocationType, LocationForm> = {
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
};

function isLocationType(value: string): value is LocationType {
  return LOCATION_TYPES.includes(value as LocationType);
}

export function mapLabelToForm(label: LocationType): LocationForm {
  return FORM_LABEL_TO_CODE[label];
}

// ─── Check if form can have departments ────────────────────────────
export function canHaveDepartments(form: LocationForm): boolean {
  return form !== "bd"; // Only beds cannot have departments
}

// ─── Zod Schema ────────────────────────────────────────────────────
export const LocationRowSchema = z.object({
  name: z.string().min(1, "Location name is required"),
  type: z.string().min(1, "Location type is required"),
  description: z.string().optional(),
  inventory_usage: z.string().optional(),
  path: z.string().min(1, "Path is required"),
  departments: z.array(z.string()).optional(),
});

export type LocationRow = z.infer<typeof LocationRowSchema>;

// ─── Validation Error ──────────────────────────────────────────────
export interface LocationValidationError {
  identifier: string;
  reason: string;
}

// ─── Detect Duplicates ─────────────────────────────────────────────
export function findDuplicates(rows: LocationRow[]): LocationValidationError[] {
  const seen = new Set<string>();
  const duplicates: LocationValidationError[] = [];

  for (const row of rows) {
    const key = normalize(row.path);
    if (seen.has(key)) {
      duplicates.push({
        identifier: key,
        reason: `Duplicate location path: ${row.path}`,
      });
    } else {
      seen.add(key);
    }
  }

  return duplicates;
}

// ─── Detect Missing Parents ────────────────────────────────────────
export function findMissingParents(
  rows: LocationRow[],
): LocationValidationError[] {
  const errors: LocationValidationError[] = [];
  const definedPaths = new Set(rows.map((row) => normalize(row.path)));

  for (const row of rows) {
    const parentPath = getParentPath(row.path);
    if (parentPath && !definedPaths.has(normalize(parentPath))) {
      errors.push({
        identifier: normalize(row.path),
        reason: `Parent path "${parentPath}" not found in CSV`,
      });
    }
  }

  return errors;
}

// ─── Detect Invalid Department Assignments ─────────────────────────
export function findInvalidDepartmentAssignments(
  rows: LocationRow[],
): LocationValidationError[] {
  const errors: LocationValidationError[] = [];

  for (const row of rows) {
    const normalized = normalize(row.type);
    const isValidLocationType = isLocationType(normalized);
    // Skip if type error
    if (!isValidLocationType) {
      continue;
    }
    const form = mapLabelToForm(normalized as LocationType);
    if (!canHaveDepartments(form) && row.departments?.length) {
      errors.push({
        identifier: normalize(row.path),
        reason: `Beds cannot have managing organizations assigned`,
      });
    }
  }

  return errors;
}

// ─── Detect Invalid Location Types ─────────────────────────────────
export function findInvalidTypes(
  rows: LocationRow[],
): LocationValidationError[] {
  const errors: LocationValidationError[] = [];

  for (const row of rows) {
    const normalizedType = normalize(row.type);
    if (!isLocationType(normalizedType)) {
      errors.push({
        identifier: normalize(row.path),
        reason: `Invalid location type "${row.type}". Valid types: ${LOCATION_TYPES.join(", ")}`,
      });
    }
  }

  return errors;
}

// ─── Detect Invalid Inventory Usage ────────────────────────────────
export function findInvalidInventoryUsage(
  rows: LocationRow[],
): LocationValidationError[] {
  return rows
    .filter(
      (row) =>
        row.inventory_usage &&
        !InventoryUsageOptions.includes(
          normalize(row.inventory_usage) as InventoryUsage,
        ),
    )
    .map((row) => ({
      identifier: normalize(row.path),
      reason: `Invalid inventory usage "${row.inventory_usage}". Valid values: ${InventoryUsageOptions.join(", ")}`,
    }));
}

// ─── Detect Circular References ────────────────────────────────────
// With path-based hierarchy, circular references are impossible:
// parent is always a strict prefix of the child path

// ─── Combined Validator ────────────────────────────────────────────
export function validateLocationRows(
  rows: LocationRow[],
): LocationValidationError[] {
  return [
    ...findInvalidTypes(rows),
    ...findInvalidInventoryUsage(rows),
    ...findDuplicates(rows),
    ...findMissingParents(rows),
    ...findInvalidDepartmentAssignments(rows),
  ];
}

// ─── Path Helpers ──────────────────────────────────────────────────
export function getParentPath(path: string): string | undefined {
  const parts = path.split("/");
  return parts.length > 1 ? parts.slice(0, -1).join("/") : undefined;
}

// ─── Parse Departments ─────────────────────────────────────────────
export function parseDepartmentNames(value?: string): string[] | undefined {
  if (!value) return undefined;
  const names = value
    .split(/[;,]/)
    .map((name) => name.trim())
    .filter(Boolean);
  return names.length > 0 ? names : undefined;
}

// ─── API Payload ───────────────────────────────────────────────────
export function toLocationCreatePayload(row: LocationRow): {
  name: string;
  form: LocationForm;
  mode: "instance" | "kind";
  status: "active";
  operational_status: "U";
  description: string;
  organizations: string[];
  inventory_usage?: InventoryUsage;
} {
  const normalized = normalize(row.type);
  const form = mapLabelToForm(normalized as LocationType);
  return {
    name: row.name.trim(),
    form,
    mode: form === "bd" ? "instance" : "kind",
    status: "active",
    operational_status: "U",
    description: row.description?.trim() || "",
    organizations: [],
    // Blank leaves the backend default ("none").
    ...(row.inventory_usage && {
      inventory_usage: normalize(row.inventory_usage) as InventoryUsage,
    }),
  };
}

// ─── Sample CSV ────────────────────────────────────────────────────
export const LOCATION_SAMPLE_CSV = {
  headers: [
    "Building",
    "type",
    "description",
    "Ward",
    "type",
    "description",
    "inventory_usage",
    "Bed",
    "type",
    "description",
    "department",
  ],
  rows: [
    [
      "Main Building",
      "building",
      "Main hospital building",
      "ICU",
      "ward",
      "Intensive Care Unit",
      "consumption",
      "Bed 1",
      "bed",
      "ICU Bed 1",
      "Cardiology", // Applied to building and ward, not bed
    ],
    [
      "Main Building",
      "building",
      "",
      "ICU",
      "ward",
      "",
      "consumption",
      "Bed 2",
      "bed",
      "ICU Bed 2",
      "Cardiology",
    ],
    [
      "Main Building",
      "building",
      "",
      "General Ward",
      "ward",
      "General patient ward",
      "",
      "Bed 1",
      "bed",
      "",
      "General Medicine",
    ],
    [
      "Annex",
      "building",
      "Annex building",
      "Reception",
      "room",
      "Reception area",
      "",
      "",
      "",
      "",
      "Administration",
    ],
    [
      "Annex",
      "building",
      "",
      "Pharmacy",
      "room",
      "Main pharmacy store",
      "store",
      "",
      "",
      "",
      "Administration",
    ],
  ],
};

// ─── Flatten Hierarchical CSV to Flat Rows ─────────────────────────
const LEVEL_FIELDS = ["type", "description", "inventory_usage"] as const;
type LevelField = (typeof LEVEL_FIELDS)[number];
type LevelColumns = { name: number } & Partial<Record<LevelField, number>>;

/**
 * Map headers to levels. A type, description or inventory_usage column
 * (optionally numbered, as exports write them: type_2) belongs to the level
 * before it; any other column except department starts a new level.
 */
function parseLevelColumns(headers: string[]) {
  const levels: LevelColumns[] = [];
  let department: number | undefined;
  headers.forEach((header, index) => {
    const key = normalize(header).replace(/_\d+$/, "");
    if (key === "department") {
      department = index;
    } else if (LEVEL_FIELDS.includes(key as LevelField) && levels.length) {
      levels[levels.length - 1][key as LevelField] = index;
    } else {
      levels.push({ name: index });
    }
  });
  return { levels, department };
}

/**
 * Converts hierarchical CSV (location, type, description, optional
 * inventory_usage × N levels + optional department) to flat LocationRow[]
 * with path-based identification.
 */
export function flattenLocationCsv(
  headers: string[],
  rows: string[][],
): LocationRow[] {
  const { levels, department } = parseLevelColumns(headers);

  if (levels.length === 0 || levels.some((level) => level.type === undefined)) {
    throw new Error(
      "CSV format invalid. Each location column must be followed by type, description and optionally inventory_usage columns",
    );
  }

  const seen = new Map<string, LocationRow>(); // Dedupe by normalized path
  const cell = (row: string[], index?: number) =>
    index === undefined ? "" : row[index]?.trim() || "";

  for (const row of rows) {
    if (row.length === 0 || !row[0]?.trim()) continue;

    const deptNames = parseDepartmentNames(cell(row, department));
    const pathParts: string[] = [];

    for (const level of levels) {
      const name = cell(row, level.name);
      if (!name) break;

      pathParts.push(name);
      const path = pathParts.join("/");
      const key = normalize(path);

      if (!seen.has(key)) {
        seen.set(key, {
          name,
          type: cell(row, level.type).toLowerCase() || "room",
          description: cell(row, level.description),
          inventory_usage: cell(row, level.inventory_usage) || undefined,
          path,
          departments: deptNames, // Keep departments for validation; invalid ones will error
        });
      }
    }
  }

  return Array.from(seen.values());
}
