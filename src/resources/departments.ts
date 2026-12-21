import {
  FacilityOrganizationType,
  type FacilityOrganizationCreate,
  type FacilityOrganizationRead,
} from "@/types/facilityOrganization/facilityOrganization";
import facilityOrganizationApi from "@/types/facilityOrganization/facilityOrganizationApi";
import { writeRequest } from "@/Utils/batchWrites";
import { normalize } from "@/Utils/importHelpers";

import { column, type CsvRecord, type ResourceSpec } from "./spec";

const matchKey = (parentId: string, name: string) =>
  `${parentId}/${normalize(name)}`;

/** Deprecated layout: name, parent (by name) */
function fromNameParent(headers: string[], rows: string[][]): CsvRecord[] {
  const at = (name: string) => headers.findIndex((h) => normalize(h) === name);
  const [nameAt, parentAt, descriptionAt] = [
    at("name"),
    at("parent"),
    at("description"),
  ];
  const records = rows.map((cells) => ({
    name: cells[nameAt]?.trim() ?? "",
    parent: parentAt < 0 ? "" : (cells[parentAt]?.trim() ?? ""),
    description: descriptionAt < 0 ? "" : (cells[descriptionAt]?.trim() ?? ""),
  }));
  // Same-named departments may sit under different parents, so ids include the parent
  const idOf = (r: { name: string; parent: string }) =>
    r.parent
      ? `${normalize(r.parent)}/${normalize(r.name)}`
      : normalize(r.name);
  const idByName = new Map<string, string>();
  for (const r of records) {
    if (!idByName.has(normalize(r.name)))
      idByName.set(normalize(r.name), idOf(r));
  }
  return records.map((r) => ({
    id: idOf(r),
    name: r.name,
    parent_id: r.parent ? (idByName.get(normalize(r.parent)) ?? r.parent) : "",
    description: r.description,
  }));
}

export const departments: ResourceSpec<
  FacilityOrganizationRead,
  Omit<FacilityOrganizationCreate, "facility">
> = {
  name: "Department",
  plural: "Departments",
  fileName: "departments",
  description:
    "Upload a CSV to import departments. Rows link to their parent through id and parent_id.",
  exportNote: "Rows link to their parent through id and parent_id.",

  required: ["id", "name"],
  optional: ["parent_id", "description"],
  review: [
    { header: "Name", value: column("name") },
    {
      header: "Parent",
      value: ({ record }) => record.parent_id || "(root)",
    },
  ],
  sample: [
    { id: "cardiology", name: "Cardiology" },
    { id: "cardiac-icu", name: "Cardiac ICU", parent_id: "cardiology" },
    { id: "cardiac-surgery", name: "Cardiac Surgery", parent_id: "cardiology" },
    { id: "pediatrics", name: "Pediatrics" },
    { id: "pediatric-icu", name: "Pediatric ICU", parent_id: "pediatrics" },
  ],

  keyColumn: "id",
  hierarchy: { parentColumn: "parent_id" },
  matchKey: (record, { parentId }) => matchKey(parentId ?? "", record.name),
  legacy: {
    detect: (headers) => !headers.some((h) => normalize(h) === "id"),
    convert: fromNameParent,
    note: "This file uses the old name/parent layout, which is deprecated. It was converted to id/parent_id; export departments to get a file in the new layout.",
  },
  parse: (r) =>
    r.name
      ? {
          data: {
            name: r.name,
            description: r.description,
            org_type: FacilityOrganizationType.TEAM,
          },
          errors: [],
        }
      : { errors: ["Department name is required"] },

  listRequest: ({ facilityId }) => ({
    route: facilityOrganizationApi.list,
    pathParams: { facilityId: facilityId! },
  }),
  keyOf: (read) => matchKey(read.parent?.id ?? "", read.name),
  toRecord: (read) => ({
    id: read.id,
    name: read.name,
    parent_id: read.parent?.id ?? "",
    description: read.description ?? "",
  }),
  write: ({ payload }, existing, { facilityId, parentId }) => {
    const body = { ...payload, facility: facilityId!, parent: parentId };
    return existing
      ? writeRequest(
          facilityOrganizationApi.update,
          { facilityId: facilityId!, organizationId: existing.id },
          body,
        )
      : writeRequest(
          facilityOrganizationApi.create,
          { facilityId: facilityId! },
          body,
        );
  },
};
