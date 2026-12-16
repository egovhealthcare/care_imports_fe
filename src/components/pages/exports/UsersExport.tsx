import ExportCard from "@/components/shared/ExportCard";
import type { UserRead } from "@/types/user/user";
import userApi from "@/types/user/userApi";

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
  "communication",
  "qualification",
];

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
        (user.communication ?? [])
          .map((c) =>
            [c.language.code, c.preferred && "preferred", c.proficiency]
              .filter(Boolean)
              .join(":"),
          )
          .join(";"),
        (user.qualification ?? [])
          .map((q) =>
            [q.registration_number, q.issuer, q.degree.code].join("|"),
          )
          .join(";"),
      ]}
      filename="users_export.csv"
    />
  );
}
