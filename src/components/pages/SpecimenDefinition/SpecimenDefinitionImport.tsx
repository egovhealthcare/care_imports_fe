import { useCallback, useMemo, useState } from "react";

import { HttpError, request } from "@/apis/request";
import { ImportFlow } from "@/components/imports";
import {
  SD_CSV_REVIEW_COLUMNS,
  SD_HEADER_MAP,
  SD_REQUIRED_HEADERS,
  SD_REVIEW_COLUMNS,
  SD_SAMPLE_CSV,
  SpecimenDefinitionRowSchema,
  parseMasterCsvToRows,
  parseSpecimenDefinitionRow,
  toSpecimenDefinitionCsvPayload,
  toSpecimenDefinitionDatapoint,
  validateSpecimenDefinitionMasterRows,
  validateSpecimenDefinitionRows,
  type SpecimenDefinitionCsvRow,
  type SpecimenDefinitionRow,
} from "@/components/pages/SpecimenDefinition/utils";
import MasterDataFileSelector from "@/components/shared/MasterDataFileSelector";
import { disableOverride } from "@/config";
import { useMasterDataAvailability } from "@/hooks/useMasterDataAvailability";
import type { ImportConfig, ProcessedRow } from "@/internalTypes/importConfig";
import specimenDefinitionApi from "@/types/emr/specimenDefinition/specimenDefinitionApi";
import { mutate } from "@/Utils/request/mutate";

interface SpecimenDefinitionImportNewProps {
  facilityId?: string;
}

type ActiveView =
  | { kind: "upload" }
  | { kind: "csv-flow" }
  | {
      kind: "master-import";
      processedRows: ProcessedRow<SpecimenDefinitionRow>[];
    };

/**
 * SpecimenDefinition import page supporting both CSV upload and master data imports.
 *
 * - CSV path: ImportFlow handles upload/validation via config (zod schema)
 * - Master data path: parse → validating (code lookup) → ImportFlow with processedRows
 */
export default function SpecimenDefinitionImportNew({
  facilityId,
}: SpecimenDefinitionImportNewProps) {
  const [activeView, setActiveView] = useState<ActiveView>({ kind: "upload" });

  const { availability, files } = useMasterDataAvailability();
  const hasMasterFiles = availability["specimen-definition"];
  const disableManualUpload = disableOverride && hasMasterFiles;

  // ─── Base Config (shared by CSV and master paths) ─────────────────
  const createBaseConfig = useCallback(() => {
    const base = {
      resourceName: "Specimen Definition" as const,
      resourceNamePlural: "Specimen Definitions" as const,
      getRowIdentifier: (row: { slug_value?: string }) => row.slug_value ?? "",

      checkExists: async (row: { slug_value?: string }) => {
        if (!facilityId) return undefined;
        const slug = `f-${facilityId}-${row.slug_value}`;
        try {
          await request(specimenDefinitionApi.retrieveSpecimenDefinition, {
            pathParams: { facilityId, specimenSlug: slug },
          });
          return slug;
        } catch (error) {
          if (error instanceof HttpError && error.status === 404) {
            return undefined;
          }
          throw error;
        }
      },
    };
    return base;
  }, [facilityId]);

  // ─── CSV Import Config ────────────────────────────────────────────
  const csvImportConfig: ImportConfig<SpecimenDefinitionCsvRow> = useMemo(
    () => ({
      ...createBaseConfig(),

      // CSV parsing
      requiredHeaders: SD_REQUIRED_HEADERS,
      headerMap: SD_HEADER_MAP,
      schema: SpecimenDefinitionRowSchema,
      parseRow: parseSpecimenDefinitionRow,

      // Cross-row validation (async — also validates codes against valueset API)
      validateRows: (rows) => validateSpecimenDefinitionRows(rows),

      // API operations
      createResource: async (row) => {
        if (!facilityId) return;
        await mutate(specimenDefinitionApi.createSpecimenDefinition, {
          pathParams: { facilityId },
        })(toSpecimenDefinitionCsvPayload(row));
      },

      updateResource: async (existingSlug, row) => {
        if (!facilityId) return;
        await mutate(specimenDefinitionApi.updateSpecimenDefinition, {
          pathParams: { facilityId, specimenSlug: existingSlug },
        })(toSpecimenDefinitionCsvPayload(row, existingSlug));
      },

      // UI
      reviewColumns: SD_CSV_REVIEW_COLUMNS,
      description:
        "Upload a CSV to import specimen definitions. Codes will be validated during import.",
      uploadHints: [
        "Required: title, slug_value, description, type_collected (system/code/display)",
        "Existing items with same slug will be updated",
        "status: draft, active, or retired (defaults to active)",
        "collection_quantity_* and container quantities take a value plus a unit system/code/display",
        "patient_preparation_system/code/display take comma-separated lists of equal length",
      ],
      sampleCsv: SD_SAMPLE_CSV,
    }),
    [facilityId, createBaseConfig],
  );

  // ─── Master Data Import Config ────────────────────────────────────
  const masterImportConfig: ImportConfig<SpecimenDefinitionRow> = useMemo(
    () => ({
      ...createBaseConfig(),
      reviewColumns: SD_REVIEW_COLUMNS,

      // Cross-row validation (async — validates codes against valueset API)
      validateRows: (rows) => validateSpecimenDefinitionMasterRows(rows),

      createResource: async (row) => {
        if (!facilityId) return;
        await mutate(specimenDefinitionApi.createSpecimenDefinition, {
          pathParams: { facilityId },
        })(toSpecimenDefinitionDatapoint(row));
      },

      updateResource: async (existingSlug, row) => {
        if (!facilityId) return;
        await mutate(specimenDefinitionApi.updateSpecimenDefinition, {
          pathParams: { facilityId, specimenSlug: existingSlug },
        })(toSpecimenDefinitionDatapoint(row, existingSlug));
      },
    }),
    [facilityId, createBaseConfig],
  );

  // ─── Handlers ────────────────────────────────────────────────────
  const handleBack = useCallback(() => {
    setActiveView({ kind: "upload" });
  }, []);

  const handleMasterCsvText = useCallback((csvText: string) => {
    const rows = parseMasterCsvToRows(csvText);
    setActiveView({ kind: "master-import", processedRows: rows });
  }, []);

  // ─── Upload Screen: dataset first (when present), then CSV ─────────
  if (activeView.kind === "upload" || activeView.kind === "csv-flow") {
    return (
      <div className="flex flex-col gap-6">
        {activeView.kind === "upload" && hasMasterFiles && (
          <MasterDataFileSelector
            title="Specimen Definitions"
            files={files["specimen-definition"]}
            onFileSelected={(csvText) => handleMasterCsvText(csvText)}
          />
        )}
        <ImportFlow
          config={csvImportConfig}
          disableUpload={disableManualUpload}
          disabledMessage="Manual uploads are disabled because this build includes a specimen definition dataset in the repository."
          onStepChange={(step) =>
            setActiveView({ kind: step === "upload" ? "upload" : "csv-flow" })
          }
        />
      </div>
    );
  }

  // ─── Master Data Import Flow (default) ────────────────────────────
  return (
    <ImportFlow
      config={masterImportConfig}
      processedRows={activeView.processedRows}
      onBack={handleBack}
    />
  );
}
