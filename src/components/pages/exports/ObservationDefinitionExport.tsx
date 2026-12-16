import { useInfiniteQuery } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";

import { request } from "@/apis/request";
import {
  INTERPRETATION_CSV_HEADERS,
  type InterpretationPayload,
  type ValuesetInterpretationPayload,
} from "@/components/pages/ObservationDefinition/utils";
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
import type { QualifiedRange } from "@/types/base/qualifiedRange/qualifiedRange";
import type { ObservationDefinitionReadSpec } from "@/types/emr/observationDefinition/observationDefinition";
import observationDefinitionApi from "@/types/emr/observationDefinition/observationDefinitionApi";
import {
  downloadCsv,
  stripFacilitySlugPrefix,
  toCsvString,
} from "@/Utils/export";
import {
  COMPONENT_CSV_HEADERS,
  OBSERVATION_DEFINITION_CSV_HEADERS,
  OBSERVATION_QUALIFIED_RANGE_CSV_HEADERS,
} from "@/Utils/observationDefinitionConstants";

interface ObservationDefinitionExportProps {
  facilityId?: string;
}

const PAGE_SIZE = 100;

const RANGE_CELL_COUNT =
  OBSERVATION_QUALIFIED_RANGE_CSV_HEADERS.length +
  INTERPRETATION_CSV_HEADERS.length;

const DEFINITION_HEADERS = [
  ...OBSERVATION_DEFINITION_CSV_HEADERS,
  ...INTERPRETATION_CSV_HEADERS,
];
const COMPONENT_HEADERS = [
  ...COMPONENT_CSV_HEADERS,
  ...INTERPRETATION_CSV_HEADERS,
];

/**
 * Range + interpretation cells for one qualified range — one row per band
 * (numeric range or valueset interpretation), in the import's column order.
 */
function qualifiedRangeCells(qr: QualifiedRange): string[][] {
  let ageMin = "";
  let ageMax = "";
  let ageOp = "";
  let gender = "";

  for (const cond of qr.conditions ?? []) {
    if (cond.metric === "patient_age") {
      const val = cond.value as {
        min?: number;
        max?: number;
        value_type?: string;
      };
      ageMin = val.min != null ? String(val.min) : "";
      ageMax = val.max != null ? String(val.max) : "";
      ageOp = val.value_type ?? "";
    } else if (cond.metric === "patient_gender") {
      gender = String(cond.value ?? "");
    }
  }

  const bandCells = (
    interpretation: InterpretationPayload | undefined,
    min: string,
    max: string,
    valueset: string,
  ) => [
    interpretation?.display ?? "",
    min,
    max,
    valueset,
    interpretation?.highlight ? "true" : "",
    interpretation?.code?.code ?? "",
    interpretation?.icon ?? "",
    interpretation?.color ?? "",
  ];

  const defaultInterpretation = qr.default_interpretation;
  const groupCells = [
    qr.normal_coded_value_set ?? "",
    qr.critical_coded_value_set ?? "",
    qr.abnormal_coded_value_set ?? "",
    defaultInterpretation?.display ?? "",
    defaultInterpretation ? String(!!defaultInterpretation.highlight) : "",
  ];

  const bands = [
    ...(qr.ranges ?? []).map((band) =>
      bandCells(
        band.interpretation,
        band.min != null ? String(band.min) : "",
        band.max != null ? String(band.max) : "",
        "",
      ),
    ),
    ...(
      (qr.valueset_interpretation ??
        []) as unknown as ValuesetInterpretationPayload[]
    ).map((v) => bandCells(v.interpretation, "", "", v.valuset ?? "")),
  ];
  if (bands.length === 0) bands.push(bandCells(undefined, "", "", ""));

  return bands.map((band) => [
    ageMin,
    ageMax,
    ageOp,
    gender,
    ...band,
    ...groupCells,
  ]);
}

/**
 * Build the definitions CSV rows — one row per root-level range band
 * (or one row if none), matching DEFINITION_HEADERS.
 */
function buildDefinitionRows(
  items: ObservationDefinitionReadSpec[],
): string[][] {
  const rows: string[][] = [];
  const baseDefinitionCellCount =
    OBSERVATION_DEFINITION_CSV_HEADERS.length -
    OBSERVATION_QUALIFIED_RANGE_CSV_HEADERS.length;

  for (const item of items) {
    const slug = stripFacilitySlugPrefix(
      item.slug_config?.slug_value ?? item.slug ?? "",
    );

    const baseCells = [
      item.title ?? "",
      slug,
      item.description ?? "",
      item.category ?? "",
      item.status ?? "",
      item.code?.system ?? "",
      item.code?.code ?? "",
      item.code?.display ?? "",
      item.permitted_data_type ?? "",
      item.body_site?.system ?? "",
      item.body_site?.code ?? "",
      item.body_site?.display ?? "",
      item.method?.system ?? "",
      item.method?.code ?? "",
      item.method?.display ?? "",
      item.permitted_unit?.system ?? "",
      item.permitted_unit?.code ?? "",
      item.permitted_unit?.display ?? "",
      item.derived_from_uri ?? "",
    ];
    const continuationBaseCells = [
      item.title ?? "",
      slug,
      ...Array(Math.max(baseDefinitionCellCount - 2, 0)).fill(""),
    ];

    const rangeRows = (item.qualified_ranges ?? []).flatMap(
      qualifiedRangeCells,
    );
    if (rangeRows.length === 0) {
      rows.push([...baseCells, ...Array(RANGE_CELL_COUNT).fill("")]);
      continue;
    }
    rangeRows.forEach((cells, i) =>
      rows.push([...(i === 0 ? baseCells : continuationBaseCells), ...cells]),
    );
  }

  return rows;
}

/**
 * Build the components CSV rows — one row per component × qualified_range × band,
 * matching COMPONENT_HEADERS.
 */
function buildComponentRows(
  items: ObservationDefinitionReadSpec[],
): string[][] {
  const rows: string[][] = [];

  for (const item of items) {
    const obsSlug = stripFacilitySlugPrefix(
      item.slug_config?.slug_value ?? item.slug ?? "",
    );

    for (const comp of item.component ?? []) {
      const componentCells = [
        obsSlug,
        comp.code.system ?? "",
        comp.code.code ?? "",
        comp.code.display ?? "",
        comp.permitted_data_type ?? "",
        comp.permitted_unit?.system ?? "",
        comp.permitted_unit?.code ?? "",
        comp.permitted_unit?.display ?? "",
      ];
      const rangeRows = (comp.qualified_ranges ?? []).flatMap(
        qualifiedRangeCells,
      );
      if (rangeRows.length === 0) {
        rows.push([...componentCells, ...Array(RANGE_CELL_COUNT).fill("")]);
        continue;
      }
      for (const cells of rangeRows) rows.push([...componentCells, ...cells]);
    }
  }

  return rows;
}

export default function ObservationDefinitionExport({
  facilityId,
}: ObservationDefinitionExportProps) {
  if (!facilityId) return null;

  return <ObservationDefinitionExportInner facilityId={facilityId} />;
}

function ObservationDefinitionExportInner({
  facilityId,
}: {
  facilityId: string;
}) {
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
    isError,
    error,
  } = useInfiniteQuery({
    queryKey: ["export", "observation-definition", facilityId],
    queryFn: async ({ pageParam = 0 }) => {
      return await request(observationDefinitionApi.listObservationDefinition, {
        queryParams: {
          facility: facilityId,
          limit: PAGE_SIZE,
          offset: pageParam,
        },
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

  const allItems = useMemo(
    () => data?.pages.flatMap((p) => p.results) ?? [],
    [data],
  );

  const totalCount = data?.pages[0]?.count ?? 0;
  const fetchedCount = allItems.length;
  const isFullyLoaded = !hasNextPage && !isFetching && fetchedCount > 0;
  const progressPercent =
    totalCount > 0 ? Math.round((fetchedCount / totalCount) * 100) : 0;

  const handleDownload = useCallback(() => {
    // Download definitions CSV
    const defRows = buildDefinitionRows(allItems);
    const defCsvText = toCsvString(DEFINITION_HEADERS, defRows);
    downloadCsv(`observation_definitions_export_${facilityId}.csv`, defCsvText);

    // Download components CSV (only if there are component rows)
    const compRows = buildComponentRows(allItems);
    if (compRows.length > 0) {
      downloadCsv(
        `observation_components_export_${facilityId}.csv`,
        toCsvString(COMPONENT_HEADERS, compRows),
      );
    }
  }, [allItems, facilityId]);

  return (
    <div className="max-w-4xl mx-auto">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Download className="h-5 w-5" />
            Export Observation Definitions
          </CardTitle>
          <CardDescription>
            Export observation definitions and their components as CSV files
            matching the import format.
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
                {totalCount} observation definitions ready
              </Badge>
            ) : totalCount === 0 && !isFetching ? (
              <Badge variant="secondary" className="text-sm">
                No observation definitions found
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
                : "Failed to fetch observation definitions."}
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
