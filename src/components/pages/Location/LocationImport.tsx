import { request } from "@/apis/request";
import { ImportFlow } from "@/components/imports";
import { CsvUploader } from "@/components/imports/CsvUploader";
import {
  LOCATION_HEADER_MAP,
  LOCATION_REQUIRED_HEADERS,
  LOCATION_SAMPLE_CSV,
  LocationRow,
  LocationRowSchema,
  locationKey,
  parseDepartmentNames,
  parseLocationRow,
  toLocationCreatePayload,
  validateLocationRows,
} from "@/components/pages/Location/utils";
import { buildHeaderMap, validateRow } from "@/internalTypes/common";
import type { ImportConfig, ProcessedRow } from "@/internalTypes/importConfig";
import locationApi from "@/types/location/locationApi";
import organizationApi from "@/types/organization/organizationApi";
import { parseCsvText } from "@/Utils/csv";
import { normalize } from "@/Utils/importHelpers";
import { mutate } from "@/Utils/request/mutate";
import { useCallback, useEffect, useMemo, useState } from "react";

interface LocationImportProps {
  facilityId?: string;
}

/**
 * Create the import config with facilityId and departmentMap closures.
 */
function createLocationImportConfig(
  facilityId: string,
  departmentMap: Map<string, string>,
): ImportConfig<LocationRow, { id: string }> {
  return {
    resourceName: "Location",
    resourceNamePlural: "Locations",

    // Review columns
    reviewColumns: [
      { header: "Name", accessor: "name" },
      { header: "Type", accessor: "type" },
      {
        header: "Parent",
        accessor: (row) => row.parent_name || row.parent_id || "(top level)",
      },
      { header: "Department", accessor: (row) => row.department || "-" },
      {
        header: "Inventory usage",
        accessor: (row) => row.inventory_usage || "none",
      },
    ],

    // API operations
    createResource: async (row, params) => {
      const payload = {
        ...toLocationCreatePayload(row),
        ...Object.assign({}, ...params),
      };
      const created = await mutate(locationApi.create, {
        pathParams: { facility_id: facilityId },
      })(payload);
      if (!created?.id) {
        throw new Error(`Failed to create location: ${row.name}`);
      }
      return { id: created.id };
    },

    // After creation, attach departments
    postCreate: async (row, created) => {
      const orgIds = parseDepartmentNames(row.department)
        .map((name) => departmentMap.get(normalize(name)))
        .filter((id): id is string => Boolean(id));

      if (orgIds.length > 0) {
        await Promise.all(
          orgIds.map((organization) =>
            mutate(locationApi.addOrganization, {
              pathParams: { facility_id: facilityId, location_id: created.id },
            })({ organization }),
          ),
        );
      }
    },

    // Rows link to their parent by id; the import creates parents first.
    resolveParent: (row) => locationKey(row.parent_id) || undefined,
    getRowIdentifier: (row) => locationKey(row.id),

    // Cross-row validation
    validateRows: (rows) => validateLocationRows(rows, departmentMap),

    // Execution
    batchSize: 1, // Sequential for hierarchical
    invalidateKeys: [["locations", facilityId]],

    // UI
    description:
      "Upload a CSV to import locations with parent-child relationships preserved.",
    uploadHints: [
      "One row per location. Columns: id, name, type, description, inventory_usage, parent_id, department",
      "id is any text unique within the file (e.g. B1, ward-a). It only links rows and is not saved",
      "parent_id is the id of the row this location sits under; leave it blank for top-level locations. Rows can be in any order",
      "Location types: building, wing, level, ward, room, bed, etc. (blank is room)",
      "Inventory usage: none, store, supplier, consumption, adjustment (blank is none)",
      "department: existing department name(s), separated by ; (not allowed on beds)",
    ],
    sampleCsv: LOCATION_SAMPLE_CSV,
  };
}

/**
 * Location import page using the generic ImportFlow component.
 * Parses the CSV itself so each row can carry its parent's name.
 */
export default function LocationImport({ facilityId }: LocationImportProps) {
  const [departmentMap, setDepartmentMap] = useState<Map<string, string>>(
    new Map(),
  );
  const [isLoading, setIsLoading] = useState(true);
  const [processedRows, setProcessedRows] = useState<
    ProcessedRow<LocationRow>[] | null
  >(null);
  const [parseError, setParseError] = useState<string>("");

  // Load department map on mount
  useEffect(() => {
    if (!facilityId) return;

    const loadDepartments = async () => {
      try {
        const response = await request(organizationApi.list, {
          pathParams: { facility_id: facilityId },
          queryParams: { limit: 500 },
        });
        const map = new Map<string, string>();
        for (const org of response.results) {
          const key = org.name.trim().toLowerCase();
          if (!map.has(key)) {
            map.set(key, org.id);
          }
        }
        setDepartmentMap(map);
      } catch (error) {
        console.error("Failed to load departments:", error);
      } finally {
        setIsLoading(false);
      }
    };

    loadDepartments();
  }, [facilityId]);

  const config = useMemo(() => {
    if (!facilityId) return null;
    return createLocationImportConfig(facilityId, departmentMap);
  }, [facilityId, departmentMap]);

  // Own CSV handling so the review can show parent names
  const handleFileSelect = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const csvText = e.target?.result as string;
        const { headers, rows } = parseCsvText(csvText);

        if (headers.length === 0) {
          setParseError("CSV is empty or missing headers");
          return;
        }

        const headerIndices = buildHeaderMap(headers, LOCATION_HEADER_MAP);
        const missing = LOCATION_REQUIRED_HEADERS.filter(
          (header) => headerIndices[header] === undefined,
        );
        if (missing.length > 0) {
          setParseError(`Missing required headers: ${missing.join(", ")}`);
          return;
        }

        const parsed = rows
          .map((row, index) => ({
            row,
            rowIndex: index + 2,
            raw: parseLocationRow(row, headerIndices),
          }))
          .filter(({ row }) => row.some((cell) => cell?.trim()));

        if (parsed.length === 0) {
          setParseError("No valid locations found in CSV");
          return;
        }

        // Names by id, so the review can show each row's parent by name.
        const nameById = new Map<string, string>();
        for (const { raw } of parsed) {
          const key = locationKey(raw.id);
          if (key && !nameById.has(key)) nameById.set(key, raw.name);
        }

        const processed: ProcessedRow<LocationRow>[] = parsed.map(
          ({ row, rowIndex, raw }) => {
            const validation = validateRow(LocationRowSchema, raw);
            const data = (
              validation.success ? validation.data : raw
            ) as LocationRow;
            return {
              rowIndex,
              raw: row,
              errors: validation.success ? [] : validation.errors,
              data: {
                ...data,
                parent_name: nameById.get(locationKey(raw.parent_id)),
              },
            };
          },
        );

        setParseError("");
        setProcessedRows(processed);
      } catch (error) {
        setParseError(
          error instanceof Error ? error.message : "Error processing CSV",
        );
      }
    };
    reader.readAsText(file);
  }, []);

  if (!facilityId || !config) {
    return (
      <div className="max-w-4xl mx-auto p-4 text-center text-muted-foreground">
        Please select a facility to import locations.
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="max-w-4xl mx-auto p-4 text-center text-muted-foreground">
        Loading...
      </div>
    );
  }

  // If we have processed rows, show ImportFlow with them
  if (processedRows) {
    return (
      <ImportFlow
        config={config}
        processedRows={processedRows}
        onBack={() => {
          setProcessedRows(null);
          setParseError("");
        }}
      />
    );
  }

  // Show upload screen
  return (
    <div className="max-w-4xl mx-auto">
      <CsvUploader
        title="Import Locations from CSV"
        description={config.description}
        onFileSelect={handleFileSelect}
        error={parseError}
        sampleCsv={config.sampleCsv}
        sampleFilename="sample_location_import.csv"
        hints={config.uploadHints}
      />
    </div>
  );
}
