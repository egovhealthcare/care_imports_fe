import facilityOrganizationApi from "@/types/facilityOrganization/facilityOrganizationApi";
import {
  InventoryUsageOptions,
  type InventoryUsage,
  type LocationForm,
  type LocationRead,
  type LocationWrite,
} from "@/types/location/location";
import locationApi from "@/types/location/locationApi";
import { writeRequest } from "@/Utils/batchWrites";
import { batchFetchAll, normalize } from "@/Utils/importHelpers";

import { column, columnsOf, type CsvRecord, type ResourceSpec } from "./spec";

const FORMS: Record<string, LocationForm> = {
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
const typeOf = (form: LocationForm) =>
  Object.keys(FORMS).find((t) => FORMS[t] === form) ?? form;

const departmentNames = (value: string) =>
  value
    .split(/[;,]/)
    .map((n) => n.trim())
    .filter(Boolean);

const matchKey = (parentId: string, name: string) =>
  `${parentId}/${normalize(name)}`;

/** Deprecated layout: (name, type, description) per level, then an optional department column */
function fromLevelColumns(headers: string[], rows: string[][]): CsvRecord[] {
  const hasDepartment =
    normalize(headers[headers.length - 1] ?? "") === "department";
  const levels = Math.floor((headers.length - (hasDepartment ? 1 : 0)) / 3);
  if (levels === 0) {
    throw new Error(
      "CSV format invalid. Expected groups of 3 columns: location, type, description",
    );
  }

  const records = new Map<string, CsvRecord>();
  for (const cells of rows) {
    const departments = hasDepartment ? (cells[cells.length - 1] ?? "") : "";
    let parent = "";
    for (let level = 0; level < levels; level++) {
      const name = cells[level * 3]?.trim();
      if (!name) break;
      const id = parent ? `${parent}/${normalize(name)}` : normalize(name);
      if (!records.has(id)) {
        records.set(id, {
          id,
          name,
          type: cells[level * 3 + 1]?.trim().toLowerCase() || "room",
          description: cells[level * 3 + 2]?.trim() ?? "",
          parent_id: parent,
          department: departmentNames(departments).join(","),
        });
      }
      parent = id;
    }
  }
  return [...records.values()];
}

const toRecord = (read: LocationRead): CsvRecord => ({
  id: read.id,
  name: read.name,
  type: typeOf(read.form),
  description: read.description ?? "",
  inventory_usage: read.inventory_usage ?? "",
  parent_id: read.parent?.id ?? "",
  department: "", // not in the list response
});

/** Parent-first rows linked by short file-local ids (L1, L2, …) */
function exportRows(items: LocationRead[]): CsvRecord[] {
  const listed = new Set(items.map((l) => l.id));
  const children = new Map<string, LocationRead[]>();
  const roots: LocationRead[] = [];
  for (const loc of items) {
    // Locations whose parent wasn't listed are exported at the top level
    if (loc.parent && listed.has(loc.parent.id)) {
      children.set(loc.parent.id, [
        ...(children.get(loc.parent.id) ?? []),
        loc,
      ]);
    } else roots.push(loc);
  }
  const rows: CsvRecord[] = [];
  const walk = (loc: LocationRead, parentId: string) => {
    const id = `L${rows.length + 1}`;
    rows.push({ ...toRecord(loc), id, parent_id: parentId });
    for (const child of children.get(loc.id) ?? []) walk(child, id);
  };
  for (const root of roots) walk(root, "");
  return rows;
}

export const location: ResourceSpec<LocationRead, LocationWrite> = {
  name: "Location",
  plural: "Locations",
  fileName: "locations",
  description:
    "Upload a CSV to import locations. Rows link to their parent through id and parent_id.",
  exportNote:
    "Rows link to their parent through generated ids (L1, L2, …) in id and parent_id. Department links are not exported.",

  required: ["id", "name"],
  optional: [
    "type",
    "description",
    "inventory_usage",
    "parent_id",
    "department",
  ],
  review: [
    { header: "Name", value: column("name") },
    { header: "Type", value: ({ record }) => record.type || "room" },
    { header: "Parent", value: ({ record }) => record.parent_id || "(root)" },
    { header: "Department", value: ({ record }) => record.department || "-" },
    {
      header: "Inventory usage",
      value: ({ record }) => record.inventory_usage || "none",
    },
  ],
  // Departments match the departments sample
  sample: [
    {
      id: "MB",
      name: "Main Building",
      type: "building",
      description: "Main hospital block",
      inventory_usage: "none",
      department: "Administration",
    },
    {
      id: "MB-G",
      name: "Ground Floor",
      type: "level",
      description: "Outpatient and emergency services",
      parent_id: "MB",
    },
    {
      id: "PHARM",
      name: "Main Pharmacy",
      type: "room",
      description: "Central pharmacy store",
      inventory_usage: "store",
      parent_id: "MB-G",
      department: "Pharmacy",
    },
    {
      id: "ER",
      name: "Emergency Room",
      type: "room",
      description: "24x7 emergency care",
      inventory_usage: "consumption",
      parent_id: "MB-G",
      department: "Emergency Medicine",
    },
    {
      id: "MB-1",
      name: "First Floor",
      type: "level",
      description: "Inpatient wards",
      parent_id: "MB",
    },
    {
      id: "GW",
      name: "General Ward",
      type: "ward",
      description: "20-bed general medicine ward",
      inventory_usage: "consumption",
      parent_id: "MB-1",
      department: "General Medicine",
    },
    { id: "GW-B1", name: "Bed 1", type: "bed", parent_id: "GW" },
    { id: "GW-B2", name: "Bed 2", type: "bed", parent_id: "GW" },
    {
      id: "CICU",
      name: "Cardiac ICU",
      type: "ward",
      description: "Cardiac intensive care",
      inventory_usage: "consumption",
      parent_id: "MB-1",
      department: "Cardiology; Cardiac ICU",
    },
    { id: "CICU-B1", name: "ICU Bed 1", type: "bed", parent_id: "CICU" },
    {
      id: "PEDS",
      name: "Pediatric Wing",
      type: "wing",
      parent_id: "MB-1",
      department: "Pediatrics, Pediatric ICU Nurses",
    },
  ],

  keyColumn: "id",
  hierarchy: { parentColumn: "parent_id" },
  matchKey: (record, { parentId }) => matchKey(parentId ?? "", record.name),
  legacy: {
    detect: (headers) => !headers.some((h) => normalize(h) === "id"),
    convert: fromLevelColumns,
    note: "This file uses the old column-per-level layout, which is deprecated. It was converted to id/parent_id; export locations to get a file in the new layout.",
  },
  parse: (r) => {
    const errors: string[] = [];
    if (!r.name) errors.push("Location name is required");
    const form = FORMS[normalize(r.type) || "room"];
    if (!form) {
      errors.push(
        `Invalid location type "${r.type}". Valid types: ${Object.keys(FORMS).join(", ")}`,
      );
    } else if (form === "bd" && r.department) {
      errors.push("Beds cannot have managing organizations assigned");
    }
    const usage = normalize(r.inventory_usage ?? "") as InventoryUsage;
    if (usage && !InventoryUsageOptions.includes(usage)) {
      errors.push(
        `Invalid inventory usage "${r.inventory_usage}". Valid values: ${InventoryUsageOptions.join(", ")}`,
      );
    }
    if (errors.length) return { errors };
    return {
      data: {
        name: r.name,
        form,
        mode: form === "bd" ? "instance" : "kind",
        status: "active",
        operational_status: "U",
        description: r.description,
        organizations: [],
        // Blank leaves the server's value (default "none")
        ...(usage && { inventory_usage: usage }),
      },
      errors,
    };
  },
  validate: async (rows, { facilityId }) => {
    const errors: { key: string; reason: string }[] = [];

    // Unknown, duplicate and circular parents are flagged by the pipeline; this catches
    // rows whose ancestors are invalid, so they aren't created without their parent
    const count = new Map<string, number>();
    for (const { key } of rows) count.set(key, (count.get(key) ?? 0) + 1);
    const parentOf = new Map(
      rows.map((r) => [r.key, r.record.parent_id.toLowerCase()]),
    );
    for (const { key } of rows) {
      const seen = new Set([key]);
      const parent = parentOf.get(key);
      for (let at = parent; at; at = parentOf.get(at) ?? "") {
        if (seen.has(at) || count.get(at) !== 1) {
          if (at !== key)
            errors.push({
              key,
              reason: `${at === parent ? "Parent" : "Location above this row"} "${at}" is missing or has errors`,
            });
          break;
        }
        seen.add(at);
      }
    }

    if (!rows.some((r) => r.record.department)) return { errors };
    const orgs = await batchFetchAll<{ id: string; name: string }>(
      facilityOrganizationApi.list,
      { pathParams: { facilityId: facilityId! } },
    );
    const departments = new Map(orgs.map((o) => [normalize(o.name), o.id]));
    for (const { key, record } of rows) {
      for (const name of departmentNames(record.department)) {
        if (!departments.has(normalize(name)))
          errors.push({
            key,
            reason: `Department "${name}" not found in this facility`,
          });
      }
    }
    return { errors, lookups: { departments } };
  },

  listRequest: ({ facilityId }) => ({
    route: locationApi.list,
    pathParams: { facility_id: facilityId! },
  }),
  keyOf: (read) => matchKey(read.parent?.id ?? "", read.name),
  toRecord,
  exportFiles: (items) => [
    {
      name: "locations",
      headers: columnsOf(location),
      rows: exportRows(items),
    },
  ],
  write: ({ payload }, existing, { facilityId, parentId }) =>
    existing
      ? writeRequest(
          locationApi.update,
          { facility_id: facilityId!, id: existing.id },
          {
            ...payload,
            // Keep live state such as bed occupancy
            status: existing.status,
            operational_status: existing.operational_status,
          },
        )
      : writeRequest(
          locationApi.create,
          { facility_id: facilityId! },
          { ...payload, parent: parentId },
        ),
  // care ignores organizations on create, so departments are linked afterwards
  afterCreate: (record, id, { facilityId, lookups }) =>
    departmentNames(record.department)
      .map((name) => lookups?.departments.get(normalize(name)))
      .filter((org): org is string => !!org)
      .map((organization) =>
        writeRequest(
          locationApi.addOrganization,
          { facilityId: facilityId!, id },
          { organization },
        ),
      ),
};
