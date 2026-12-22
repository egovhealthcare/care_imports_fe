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
  const at = (name: string) =>
    headers.findIndex((h) => normalize(h).replace(/[^a-z]/g, "") === name);
  const [nameAt, parentAt, descriptionAt, orgTypeAt] = [
    at("name"),
    at("parent"),
    at("description"),
    at("orgtype"),
  ];
  const records = rows.map((cells) => ({
    name: cells[nameAt]?.trim() ?? "",
    parent: parentAt < 0 ? "" : (cells[parentAt]?.trim() ?? ""),
    description: descriptionAt < 0 ? "" : (cells[descriptionAt]?.trim() ?? ""),
    org_type: orgTypeAt < 0 ? "" : (cells[orgTypeAt]?.trim() ?? ""),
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
    org_type: r.org_type,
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
  optional: ["parent_id", "description", "org_type"],
  review: [
    { header: "Name", value: column("name") },
    {
      header: "Parent",
      value: ({ record }) => record.parent_id || "(root)",
    },
    { header: "Type", value: ({ record }) => record.org_type || "dept" },
    { header: "Description", value: column("description") },
  ],
  sample: [
    // Names match the locations sample's department column
    {
      id: "admin",
      name: "Administration",
      description: "Hospital administration and records",
    },
    {
      id: "pharmacy",
      name: "Pharmacy",
      description: "Inpatient and outpatient dispensing",
    },
    {
      id: "emergency",
      name: "Emergency Medicine",
      description: "24x7 casualty and triage",
    },
    { id: "general-medicine", name: "General Medicine" },
    {
      id: "cardiology",
      name: "Cardiology",
      description: "Heart care services",
    },
    { id: "cardiac-icu", name: "Cardiac ICU", parent_id: "cardiology" },
    { id: "pediatrics", name: "Pediatrics", org_type: "dept" },
    {
      id: "picu-nurses",
      name: "Pediatric ICU Nurses",
      parent_id: "pediatrics",
      description: "Night shift team",
      org_type: "team",
    },
  ],

  keyColumn: "id",
  hierarchy: { parentColumn: "parent_id" },
  matchKey: (record, { parentId }) => matchKey(parentId ?? "", record.name),
  legacy: {
    detect: (headers) => !headers.some((h) => normalize(h) === "id"),
    convert: fromNameParent,
    note: "This file uses the old name/parent layout, which is deprecated. It was converted to id/parent_id; export departments to get a file in the new layout.",
  },
  parse: (r) => {
    // care_fe's department form offers only dept and team, defaulting to dept
    const orgType = (r.org_type || "dept").toLowerCase();
    const errors = [
      !r.name && "Department name is required",
      orgType !== FacilityOrganizationType.DEPT &&
        orgType !== FacilityOrganizationType.TEAM &&
        'Org type must be "dept" or "team"',
    ].filter((e): e is string => Boolean(e));
    return errors.length
      ? { errors }
      : {
          data: {
            name: r.name,
            description: r.description,
            org_type: orgType as FacilityOrganizationType,
          },
          errors: [],
        };
  },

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
    org_type: read.org_type ?? "",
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
