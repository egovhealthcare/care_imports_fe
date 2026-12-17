import {
  COMMUNICATION_FIELDS,
  QUALIFICATION_FIELDS,
} from "@/components/pages/Users/utils";
import ExportCard from "@/components/shared/ExportCard";
import type { UserRead } from "@/types/user/user";
import userApi from "@/types/user/userApi";
import { columnGroupHeaders, MAX_COLUMN_GROUPS } from "@/Utils/columnGroups";

const CSV_HEADERS = [
  "prefix",
  "firstName",
  "lastName",
  "email",
  "phoneNumber",
  "gender",
  "geoOrganization",
  "username",
  "suffix",
  ...columnGroupHeaders("communication", COMMUNICATION_FIELDS),
  ...columnGroupHeaders("qualification", QUALIFICATION_FIELDS),
];

/** Lay entries out in their numbered groups, padding unused groups with blanks. */
const groupCells = <T,>(
  entries: T[] | undefined,
  width: number,
  cells: (entry: T) => string[],
) =>
  Array.from({ length: MAX_COLUMN_GROUPS }, (_, i) =>
    entries?.[i] ? cells(entries[i]) : Array<string>(width).fill(""),
  ).flat();

export default function UsersExport() {
  return (
    <ExportCard<UserRead>
      title="Export Users"
      description="Export all users as a CSV file matching the import format."
      queryKey={["users"]}
      route={userApi.list}
      csvHeaders={CSV_HEADERS}
      mapRow={(user) => [
        user.prefix ?? "",
        user.first_name ?? "",
        user.last_name ?? "",
        user.email ?? "",
        user.phone_number ?? "",
        user.gender ?? "",
        "", // geo_organization not available on list endpoint
        user.username ?? "",
        user.suffix ?? "",
        ...groupCells(user.communication, COMMUNICATION_FIELDS.length, (c) => [
          c.language.code,
          c.preferred ? "yes" : "no",
          c.proficiency ?? "",
        ]),
        ...groupCells(user.qualification, QUALIFICATION_FIELDS.length, (q) => [
          q.degree.code,
          q.registration_number,
          q.issuer,
        ]),
      ]}
      filename="users_export.csv"
    />
  );
}
