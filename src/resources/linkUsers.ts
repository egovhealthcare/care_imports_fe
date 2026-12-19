import { request } from "@/apis/request";
import { normalizeHeader } from "@/internalTypes/common";
import type { RoleRead } from "@/types/emr/role/role";
import roleApi from "@/types/emr/role/roleApi";
import type {
  FacilityOrganizationRead,
  FacilityOrganizationUserRole,
} from "@/types/facilityOrganization/facilityOrganization";
import facilityOrganizationApi from "@/types/facilityOrganization/facilityOrganizationApi";
import type { UserRead } from "@/types/user/user";
import userApi from "@/types/user/userApi";
import { writeRequest } from "@/Utils/batchWrites";
import { parseCsvText, splitCsvList } from "@/Utils/csv";
import { batchFetchAll, normalize } from "@/Utils/importHelpers";

import { mapInChunks, recordsFrom } from "./pipeline";
import {
  column,
  type CsvRecord,
  type InputRow,
  type ResourceSpec,
} from "./spec";

type Membership = FacilityOrganizationUserRole & { department: string };
type Link = { username: string; role: string; department: string };

const ALIASES: Record<string, string> = {
  user_name: "username",
  roles: "role",
  departments: "department",
  dept: "department",
};

const keyOf = (username: string, department: string) =>
  `${normalize(username)}|${normalize(department)}`;

/** Splits packed "role1, role2" / "dept1, dept2" cells into one row per pair. */
function splitPairs(record: CsvRecord): CsvRecord[] {
  const roles = splitCsvList(record.role);
  const departments = splitCsvList(record.department);
  if (roles.length < 2 || roles.length !== departments.length) return [record];
  return roles.map((role, i) => ({
    ...record,
    role,
    department: departments[i],
  }));
}

export const linkUsers: ResourceSpec<Membership, Link> = {
  name: "User link",
  plural: "User links",
  fileName: "link_users",
  description:
    "Upload a CSV to add users to departments with a role. One row per user and department; a user already in the department gets the row's role.",

  required: ["username", "role", "department"],
  optional: [],
  review: [
    { header: "Username", value: column("username") },
    { header: "Role", value: column("role") },
    { header: "Department", value: column("department") },
  ],
  sample: [
    { username: "johndoe", role: "Doctor", department: "Cardiology" },
    { username: "johndoe", role: "Nurse", department: "Pediatrics" },
  ],

  keyColumn: "username",
  rowKey: (r) => keyOf(r.username, r.department),
  combine: (files) => {
    if (files.length !== 1) return { error: "Upload one CSV file" };
    const { headers, rows } = parseCsvText(files[0].text);
    if (headers.length === 0)
      return { error: "CSV is empty or missing headers" };
    const named = headers.map((h) => ALIASES[normalizeHeader(h)] ?? h);
    const read = recordsFrom(
      named,
      rows,
      linkUsers.required,
      linkUsers.required,
    );
    if ("error" in read) return read;
    return {
      rows: read.records.flatMap((record, i): InputRow[] =>
        splitPairs(record).map((pair) => ({
          record: pair,
          rowIndex: i + 2,
          raw: rows[i],
        })),
      ),
    };
  },
  parse: (r) => {
    const errors = [
      ...(r.username ? [] : ["Missing username"]),
      ...(r.role ? [] : ["Missing role"]),
      ...(r.department ? [] : ["Missing department"]),
      ...(r.role.includes(",") || r.department.includes(",")
        ? ["Role and department counts do not match"]
        : []),
    ];
    return errors.length
      ? { errors }
      : {
          data: {
            username: r.username,
            role: r.role,
            department: r.department,
          },
          errors,
        };
  },
  validate: async (rows, { facilityId }) => {
    const [roles, departments, users] = await Promise.all([
      batchFetchAll<RoleRead>(roleApi.listRoles),
      batchFetchAll<FacilityOrganizationRead>(facilityOrganizationApi.list, {
        pathParams: { facilityId: facilityId! },
      }),
      mapInChunks(
        [...new Set(rows.map((r) => r.payload!.username))],
        5,
        (username) =>
          request(userApi.get, { pathParams: { username }, silent: true })
            .then((user: UserRead) => [username, user.id] as const)
            .catch(() => [username, ""] as const),
      ),
    ]);
    const byName = <T extends { name: string; id: string }>(items: T[]) => {
      const map = new Map<string, string>();
      for (const item of items) {
        if (!map.has(normalize(item.name)))
          map.set(normalize(item.name), item.id);
      }
      return map;
    };
    const lookups = {
      user: new Map(users.filter(([, id]) => id)),
      role: byName(roles),
      department: byName(departments),
    };
    const errors = rows.flatMap(({ key, payload }) => {
      const { username, role, department } = payload!;
      return [
        !lookups.user.has(username) && `User not found: ${username}`,
        !lookups.role.has(normalize(role)) && `Role not found: ${role}`,
        !lookups.department.has(normalize(department)) &&
          `Department not found: ${department}`,
      ]
        .filter((reason): reason is string => !!reason)
        .map((reason) => ({ key, reason }));
    });
    return { errors, lookups };
  },

  existing: async (rows, { facilityId, lookups }) => {
    const names = [
      ...new Set(rows.map((r) => normalize(r.payload!.department))),
    ];
    const members = await Promise.all(
      names.map((name) =>
        batchFetchAll<FacilityOrganizationUserRole>(
          facilityOrganizationApi.listUsers,
          {
            pathParams: {
              facilityId: facilityId!,
              organizationId: lookups!.department.get(name)!,
            },
          },
        ).then((list) => list.map((m) => ({ ...m, department: name }))),
      ),
    );
    return members.flat();
  },
  keyOf: (read) => keyOf(read.user.username, read.department),
  toRecord: (read) => ({
    username: read.user.username,
    role: read.role.name,
    department: read.department,
  }),
  write: ({ payload }, existing, { facilityId, lookups }) => {
    const role = lookups!.role.get(normalize(payload.role))!;
    const organizationId = lookups!.department.get(
      normalize(payload.department),
    )!;
    if (existing) {
      return existing.role.id === role
        ? undefined
        : writeRequest(
            facilityOrganizationApi.updateUserRole,
            {
              facilityId: facilityId!,
              organizationId,
              userRoleId: existing.id,
            },
            { role },
          );
    }
    return writeRequest(
      facilityOrganizationApi.assignUser,
      { facilityId: facilityId!, organizationId },
      { user: lookups!.user.get(payload.username)!, role },
    );
  },
};
