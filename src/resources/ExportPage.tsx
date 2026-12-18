import ExportCard from "@/components/shared/ExportCard";

import { columnsOf, type ResourceSpec } from "./spec";

async function mapInChunks<T, U>(
  items: T[],
  size: number,
  fn: (item: T) => Promise<U>,
): Promise<U[]> {
  const out: U[] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  }
  return out;
}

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
      toFiles={async (listed) => {
        const items = spec.detail
          ? await mapInChunks(listed, 5, (i) => spec.detail!(i, { facilityId }))
          : listed;
        return (
          spec.exportFiles?.(items) ?? [
            {
              name: spec.fileName,
              headers: columns,
              rows: items.map(spec.toRecord),
            },
          ]
        )
          .filter((f, i) => i === 0 || f.rows.length > 0)
          .map((f) => ({
            filename: `${f.name}_export_${facilityId ?? "instance"}.csv`,
            headers: [...f.headers],
            rows: f.rows.map((r) => f.headers.map((c) => r[c] ?? "")),
          }));
      }}
    />
  );
}
