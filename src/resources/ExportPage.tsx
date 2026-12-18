import ExportCard from "@/components/shared/ExportCard";

import { columnsOf, type ResourceSpec } from "./spec";

export default function ExportPage<R, P>({
  spec,
  facilityId,
}: {
  spec: ResourceSpec<R, P>;
  facilityId?: string;
}) {
  const { route, pathParams, queryParams } = spec.listRequest({ facilityId });
  const columns = columnsOf(spec);

  return (
    <ExportCard<R>
      title={`Export ${spec.plural}`}
      description={[
        `Export all ${spec.plural.toLowerCase()} as a CSV file matching the import format.`,
        spec.exportNote,
      ]
        .filter(Boolean)
        .join(" ")}
      queryKey={[spec.fileName, facilityId]}
      route={route}
      pathParams={pathParams}
      queryParams={queryParams}
      csvHeaders={columns}
      mapRow={(item) => {
        const record = spec.toRecord(item);
        return columns.map((c) => record[c] ?? "");
      }}
      filename={`${spec.fileName}_export_${facilityId ?? "instance"}.csv`}
    />
  );
}
