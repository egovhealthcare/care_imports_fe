import { useInfiniteQuery } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";

import { request } from "@/apis/request";
import {
  FORM_CODE_TO_LABEL,
  LOCATION_HEADERS,
} from "@/components/pages/Location/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { LocationRead } from "@/types/location/location";
import locationApi from "@/types/location/locationApi";
import { downloadCsv, toCsvString } from "@/Utils/export";

interface LocationExportProps {
  facilityId?: string;
}

const PAGE_SIZE = 100;

/**
 * One row per location in parent-first order, linked by generated short
 * ids (L1, L2, …) so the file re-imports as is.
 */
function buildLocationCsvRows(locations: LocationRead[]): string[][] {
  const fetchedIds = new Set(locations.map((loc) => loc.id));
  const childrenMap = new Map<string, LocationRead[]>();
  const roots: LocationRead[] = [];

  for (const loc of locations) {
    // Locations whose parent wasn't fetched are exported as top level
    if (loc.parent && fetchedIds.has(loc.parent.id)) {
      const children = childrenMap.get(loc.parent.id) ?? [];
      children.push(loc);
      childrenMap.set(loc.parent.id, children);
    } else {
      roots.push(loc);
    }
  }

  const shortIds = new Map<string, string>();
  const rows: string[][] = [];
  const walk = (loc: LocationRead, parentShortId: string) => {
    const shortId = `L${shortIds.size + 1}`;
    shortIds.set(loc.id, shortId);
    rows.push([
      shortId,
      loc.name,
      FORM_CODE_TO_LABEL[loc.form] ?? loc.form,
      loc.description ?? "",
      loc.inventory_usage ?? "",
      parentShortId,
      "", // department: not included in the location list response
    ]);
    for (const child of childrenMap.get(loc.id) ?? []) walk(child, shortId);
  };
  for (const root of roots) walk(root, "");

  return rows;
}

export default function LocationExport({ facilityId }: LocationExportProps) {
  if (!facilityId) return null;

  return <LocationExportInner facilityId={facilityId} />;
}

function LocationExportInner({ facilityId }: { facilityId: string }) {
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
    isError,
    error,
  } = useInfiniteQuery({
    queryKey: ["export", "locations", facilityId],
    queryFn: async ({ pageParam = 0 }) => {
      return await request(locationApi.list, {
        pathParams: { facility_id: facilityId },
        queryParams: { limit: PAGE_SIZE, offset: pageParam },
      });
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      const currentOffset = allPages.length * PAGE_SIZE;
      return currentOffset < lastPage.count ? currentOffset : null;
    },
    enabled: Boolean(facilityId),
  });

  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const allLocations = useMemo(
    () => data?.pages.flatMap((p) => p.results) ?? [],
    [data],
  );

  const totalCount = data?.pages[0]?.count ?? 0;
  const fetchedCount = allLocations.length;
  const isFullyLoaded = !hasNextPage && !isFetching && fetchedCount > 0;
  const progressPercent =
    totalCount > 0 ? Math.round((fetchedCount / totalCount) * 100) : 0;

  const handleDownload = useCallback(() => {
    const csvText = toCsvString(
      [...LOCATION_HEADERS],
      buildLocationCsvRows(allLocations),
    );
    downloadCsv(`locations_export_${facilityId}.csv`, csvText);
  }, [allLocations, facilityId]);

  return (
    <div className="max-w-4xl mx-auto">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Download className="h-5 w-5" />
            Export Locations
          </CardTitle>
          <CardDescription>
            Export all locations as a CSV file matching the import format (one
            row per location, linked by id and parent_id).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3 items-center">
            {isFetching && !isFullyLoaded ? (
              <Badge
                variant="outline"
                className="flex items-center gap-1.5 text-sm"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Fetching records… {fetchedCount} / {totalCount || "?"}
              </Badge>
            ) : isFullyLoaded ? (
              <Badge variant="primary" className="text-sm">
                {totalCount} locations ready
              </Badge>
            ) : totalCount === 0 && !isFetching ? (
              <Badge variant="secondary" className="text-sm">
                No locations found
              </Badge>
            ) : null}
          </div>

          {isFetching && totalCount > 0 && (
            <Progress value={progressPercent} className="h-2" />
          )}

          {isError && (
            <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              {error instanceof Error
                ? error.message
                : "Failed to fetch locations."}
            </div>
          )}

          <Button
            onClick={handleDownload}
            disabled={!isFullyLoaded || totalCount === 0}
            className="gap-2"
          >
            <Download className="h-4 w-4" />
            Download CSV
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
