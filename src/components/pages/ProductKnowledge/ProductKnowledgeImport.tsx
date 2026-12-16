import { useCallback, useMemo, useState } from "react";

import { ImportFlow } from "@/components/imports";
import {
  PK_HEADER_MAP,
  PK_REQUIRED_HEADERS,
  PK_SAMPLE_CSV,
  getProductKnowledgeRowSchema,
  getReviewColumns,
  parseProductKnowledgeRow,
  toProductKnowledgeCreatePayload,
  validateProductKnowledgeRows,
  type ProductKnowledgeRow,
} from "@/components/pages/ProductKnowledge/utils";
import MasterDataFileSelector from "@/components/shared/MasterDataFileSelector";
import { ResourceCategoryPicker } from "@/components/shared/ResourceCategoryPicker";
import { disableOverride } from "@/config";
import { useMasterDataAvailability } from "@/hooks/useMasterDataAvailability";
import type { ImportConfig, ProcessedRow } from "@/internalTypes/importConfig";
import {
  ResourceCategoryRead,
  ResourceCategoryResourceType,
  ResourceCategorySubType,
} from "@/types/base/resourceCategory/resourceCategory";
import productKnowledgeApi from "@/types/inventory/productKnowledge/productKnowledgeApi";
import { parseCsvToProcessedRows } from "@/Utils/csv";
import { batchFetchAll } from "@/Utils/importHelpers";
import { mutate } from "@/Utils/request/mutate";
import { upsertResourceCategories } from "@/Utils/resourceCategory";

interface ProductKnowledgeImportNewProps {
  facilityId?: string;
}

type ActiveView =
  | { kind: "upload" }
  | { kind: "csv-flow" }
  | {
      kind: "master";
      processedRows: ProcessedRow<ProductKnowledgeRow>[];
    };

/**
 * Normalize category name for lookup.
 */
const normalizeCategory = (value: string) => value.trim().toLowerCase();

/**
 * ProductKnowledge import page supporting both CSV upload and master data imports.
 *
 * Flow options:
 * - CSV: upload → ImportFlow handles review/import
 * - Master: upload (inline dataset picker) → ImportFlow with processedRows
 */
export default function ProductKnowledgeImportNew({
  facilityId,
}: ProductKnowledgeImportNewProps) {
  const [activeView, setActiveView] = useState<ActiveView>({ kind: "upload" });
  const [category, setCategory] = useState<ResourceCategoryRead | undefined>(
    undefined,
  );

  const { files, availability } = useMasterDataAvailability();
  const pkFiles = files["product-knowledge"] ?? [];
  const hasMasterFiles = availability["product-knowledge"] ?? false;
  const disableManualUpload = disableOverride && hasMasterFiles;

  // ─── Base Config (shared by CSV and master paths) ─────────────────
  const createBaseConfig = useCallback(() => {
    let categorySlugMap: Map<string, string> = new Map();
    let existingSlugs = new Set<string>();

    const base: Pick<
      ImportConfig<ProductKnowledgeRow, { slug: string }>,
      | "resourceName"
      | "resourceNamePlural"
      | "getRowIdentifier"
      | "validateRows"
      | "beforeImport"
      | "checkExists"
      | "createResource"
      | "updateResource"
      | "invalidateKeys"
    > = {
      resourceName: "Product Knowledge",
      resourceNamePlural: "Product Knowledge",
      getRowIdentifier: (row) => row.slug,
      validateRows: validateProductKnowledgeRows,

      // One list fetch per import instead of a retrieve per row
      beforeImport: async () => {
        const results = await batchFetchAll<{ slug: string }>(
          productKnowledgeApi.listProductKnowledge,
          {
            queryParams: facilityId
              ? { facility: facilityId }
              : { facility_is_null: true },
          },
        );
        existingSlugs = new Set(results.map((item) => item.slug));
      },

      checkExists: async (row) => {
        const pkSlug = facilityId
          ? `f-${facilityId}-${row.slug}`
          : `i-${row.slug}`;
        return existingSlugs.has(pkSlug) ? pkSlug : undefined;
      },

      createResource: async (row) => {
        let categorySlug: string | undefined;

        if (facilityId) {
          if (category?.slug) {
            // Picker category takes precedence
            categorySlug = category.slug;
          } else if (row.resourceCategory) {
            if (!categorySlugMap.has(normalizeCategory(row.resourceCategory))) {
              const newMap = await upsertResourceCategories({
                facilityId,
                categories: [row.resourceCategory],
                resourceType: ResourceCategoryResourceType.product_knowledge,
                slugPrefix: "pk",
              });
              newMap.forEach((slug, key) => categorySlugMap.set(key, slug));
            }
            categorySlug =
              categorySlugMap.get(normalizeCategory(row.resourceCategory)) ??
              "";
          }
        }

        const payload = toProductKnowledgeCreatePayload(
          row,
          facilityId,
          categorySlug,
        );
        return mutate(productKnowledgeApi.createProductKnowledge)(payload);
      },

      updateResource: async (_id, row) => {
        let categorySlug: string | undefined;

        if (facilityId) {
          if (category?.slug) {
            categorySlug = category.slug;
          } else if (row?.resourceCategory) {
            if (!categorySlugMap.has(normalizeCategory(row.resourceCategory))) {
              const newMap = await upsertResourceCategories({
                facilityId,
                categories: [row.resourceCategory],
                resourceType: ResourceCategoryResourceType.product_knowledge,
                slugPrefix: "pk",
              });
              newMap.forEach((slug, key) => categorySlugMap.set(key, slug));
            }
            categorySlug =
              categorySlugMap.get(normalizeCategory(row.resourceCategory)) ??
              "";
          }
        }

        const payload = toProductKnowledgeCreatePayload(
          row,
          facilityId,
          categorySlug,
        );

        const pkSlug = facilityId
          ? `f-${facilityId}-${row.slug}`
          : `i-${row.slug}`;
        await mutate(productKnowledgeApi.updateProductKnowledge, {
          pathParams: { slug: pkSlug },
        })(payload);
      },

      invalidateKeys: [["product-knowledge"]],
    };

    return base;
  }, [facilityId, category]);

  const requiredHeaders = useMemo(() => {
    return PK_REQUIRED_HEADERS.filter(
      (h) => !((!facilityId || category?.slug) && h === "resourceCategory"),
    );
  }, [facilityId, category]);

  // ─── CSV Import Config ───────────────────────────────────────────
  const csvImportConfig: ImportConfig<ProductKnowledgeRow, { slug: string }> =
    useMemo(() => {
      return {
        ...createBaseConfig(),

        // Parsing
        // For CSV imports, resource category can come from either the picker or the CSV itself. If both are present, the picker's value takes precedence and the CSV value is ignored.
        // If facilityId is not present, resource category is ignored since categories are facility-scoped.
        requiredHeaders,
        headerMap: PK_HEADER_MAP,
        schema: getProductKnowledgeRowSchema(facilityId),
        parseRow: (row: string[], headerIndices: Record<string, number>) =>
          parseProductKnowledgeRow(row, headerIndices, category?.slug),

        // UI
        description: "Upload a CSV file to import product knowledge entries.",
        uploadHints: [
          `Required columns: ${requiredHeaders.join(", ")}`,
          "Product types: medication, consumable, nutritional_product",
          "status: draft, active (default) or retired",
          "alternateNameValue: ;-separated names; alternateNameType: one type for all or one per name (trade_name, alias, original_name, preferred)",
          "storageGuidelines: ;-separated 'note|<number> <unit>' entries, e.g. Store below 25°C|24 months",
          "Existing items with same slug will be updated",
        ],
        sampleCsv: PK_SAMPLE_CSV,

        reviewColumns: getReviewColumns(category?.title),
      };
    }, [createBaseConfig, category, requiredHeaders]);

  // ─── Master Import Config ────────────────────────────────────────
  const masterImportConfig: ImportConfig<
    ProductKnowledgeRow,
    { slug: string }
  > = useMemo(() => {
    return {
      ...createBaseConfig(),

      reviewColumns: [
        { header: "Name", accessor: "name", width: "w-48" },
        { header: "Type", accessor: "productType" },
        { header: "Category", accessor: "resourceCategory" },
        { header: "Slug", accessor: "slug" },
      ],
    };
  }, [createBaseConfig]);

  // ─── Handlers ────────────────────────────────────────────────────
  const handleBack = useCallback(() => {
    setActiveView({ kind: "upload" });
  }, []);

  const handleMasterFileSelected = useCallback(
    (csvText: string, _fileName: string) => {
      const processedRows = parseCsvToProcessedRows(csvText, csvImportConfig);
      setActiveView({ kind: "master", processedRows });
    },
    [csvImportConfig],
  );

  // ─── Upload Screen: dataset first (when present), then CSV ─────────
  if (activeView.kind === "upload" || activeView.kind === "csv-flow") {
    const onUploadScreen = activeView.kind === "upload";
    return (
      <div className="flex flex-col gap-6">
        {!facilityId && (
          <span className="bg-yellow-50 border border-yellow-200 p-2 rounded">
            Facility not selected, imports will be created at instance level.
          </span>
        )}
        {onUploadScreen && facilityId && (
          <div className="flex flex-col gap-2">
            <ResourceCategoryPicker
              facilityId={facilityId}
              resourceType={ResourceCategoryResourceType.product_knowledge}
              resourceSubType={ResourceCategorySubType.other}
              value={category?.slug}
              onValueChange={(cat) => setCategory(cat)}
              placeholder="Select a category (optional, overrides CSV)"
            />
            <label className="text-xs text-muted-foreground">
              (Optional) Select a category for the product knowledges being
              imported. Do note that this will{" "}
              <span className="font-semibold">
                override any category specified in the CSV
              </span>
              .
            </label>
          </div>
        )}
        {onUploadScreen && hasMasterFiles && (
          <MasterDataFileSelector
            title="Product Knowledge"
            files={pkFiles}
            onFileSelected={handleMasterFileSelected}
          />
        )}
        <ImportFlow
          config={csvImportConfig}
          disableUpload={disableManualUpload}
          disabledMessage="Manual uploads are disabled because this build includes a product knowledge dataset in the repository."
          onStepChange={(step) =>
            setActiveView({
              kind: step === "upload" ? "upload" : "csv-flow",
            })
          }
        />
      </div>
    );
  }

  // ─── Master Import ───────────────────────────────────────────────
  return (
    <ImportFlow
      config={masterImportConfig}
      processedRows={activeView.processedRows}
      onBack={handleBack}
    />
  );
}
