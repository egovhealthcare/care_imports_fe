import facilityOrganizationApi from "@/types/facilityOrganization/facilityOrganizationApi";
import type {
  LocationForm,
  LocationRead,
  LocationWrite,
} from "@/types/location/location";
import locationApi from "@/types/location/locationApi";
import { writeRequest } from "@/Utils/batchWrites";
import { batchFetchAll, normalize } from "@/Utils/importHelpers";

import { column, type CsvRecord, type ResourceSpec } from "./spec";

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
          departments: departmentNames(departments).join(","),
        });
      }
      parent = id;
    }
  }
  return [...records.values()];
}

export const location: ResourceSpec<LocationRead, LocationWrite> = {
  name: "Location",
  plural: "Locations",
  fileName: "locations",
  description:
    "Upload a CSV to import locations. Rows link to their parent through id and parent_id.",
  exportNote:
    "Rows link to their parent through id and parent_id. Department links are not exported.",

  required: ["id", "name", "type"],
  optional: ["parent_id", "description", "departments"],
  review: [
    { header: "Name", value: column("name") },
    { header: "Type", value: column("type") },
    { header: "Parent", value: ({ record }) => record.parent_id || "(root)" },
    { header: "Departments", value: ({ record }) => record.departments || "-" },
  ],
  sample: [
    {
      id: "main",
      name: "Main Building",
      type: "building",
      description: "Main hospital building",
      departments: "Cardiology",
    },
    {
      id: "icu",
      name: "ICU",
      type: "ward",
      description: "Intensive Care Unit",
      parent_id: "main",
      departments: "Cardiology",
    },
    { id: "icu-bed-1", name: "Bed 1", type: "bed", parent_id: "icu" },
    { id: "icu-bed-2", name: "Bed 2", type: "bed", parent_id: "icu" },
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
    const form = FORMS[normalize(r.type)];
    if (!form) {
      errors.push(
        `Invalid location type "${r.type}". Valid types: ${Object.keys(FORMS).join(", ")}`,
      );
    } else if (form === "bd" && r.departments) {
      errors.push("Beds cannot have managing organizations assigned");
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
      },
      errors,
    };
  },
  prepare: async (rows, { facilityId }) => {
    if (!rows.some((r) => r.record.departments)) return {};
    const orgs = await batchFetchAll<{ id: string; name: string }>(
      facilityOrganizationApi.list,
      { pathParams: { facilityId: facilityId! } },
    );
    return {
      departmentIds: new Map(orgs.map((o) => [normalize(o.name), o.id])),
    };
  },

  listRequest: ({ facilityId }) => ({
    route: locationApi.list,
    pathParams: { facility_id: facilityId! },
  }),
  keyOf: (read) => matchKey(read.parent?.id ?? "", read.name),
  toRecord: (read) => ({
    id: read.id,
    name: read.name,
    type: typeOf(read.form),
    description: read.description ?? "",
    parent_id: read.parent?.id ?? "",
    departments: "",
  }),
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
  afterCreate: (record, id, { facilityId, departmentIds }) =>
    departmentNames(record.departments)
      .map((name) => departmentIds?.get(normalize(name)))
      .filter((org): org is string => !!org)
      .map((organization) =>
        writeRequest(
          locationApi.addOrganization,
          { facilityId: facilityId!, id },
          { organization },
        ),
      ),
};
