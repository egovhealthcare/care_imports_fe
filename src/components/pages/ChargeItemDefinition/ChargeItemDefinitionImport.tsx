import { useMemo, useState } from "react";

import { request } from "@/apis/request";
import { ImportFlow } from "@/components/imports";
import {
  CHARGE_ITEM_HEADER_MAP,
  CHARGE_ITEM_REQUIRED_HEADERS,
  CHARGE_ITEM_SAMPLE_CSV,
  ChargeItemRow,
  ChargeItemRowSchema,
  getFacilityMonetaryOptions,
  parseChargeItemRow,
  toChargeItemCreatePayload,
  validateChargeItemRows,
  validateMonetaryCodes,
} from "@/components/pages/ChargeItemDefinition/utils";
import { ResourceCategoryPicker } from "@/components/shared/ResourceCategoryPicker";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { ImportConfig } from "@/internalTypes/importConfig";
import {
  ResourceCategoryResourceType,
  ResourceCategorySubType,
} from "@/types/base/resourceCategory/resourceCategory";
import resourceCategoryApi from "@/types/base/resourceCategory/resourceCategoryApi";
import chargeItemDefinitionApi from "@/types/billing/chargeItemDefinition/chargeItemDefinitionApi";
import facilityApi from "@/types/facility/facilityApi";
import { downloadCsv } from "@/Utils/csv";
import { batchFetchAll } from "@/Utils/importHelpers";
import { mutate } from "@/Utils/request/mutate";
import { createSlug } from "@/Utils/slug";
import { Download, Upload } from "lucide-react";

// Invalid rows reach the review table unparsed, so don't trust the shape
const formatGroups = (groups: unknown) =>
  (Array.isArray(groups) &&
    groups
      .map((g: { code?: string; rate?: string }) =>
        g.rate ? `${g.code} @ ${g.rate}` : g.code,
      )
      .join("; ")) ||
  "-";

interface ChargeItemDefinitionImportProps {
  facilityId?: string;
}

/**
 * Create the import config with facilityId and categorySlug in closure.
 */
function createChargeItemImportConfig(
  facilityId: string,
  categorySlug: string,
): ImportConfig<ChargeItemRow, { slug: string }, Set<string>> {
  // Cache of existing slugs, populated by beforeImport
  let existingSlugsCache: Set<string> | null = null;
  // Facility tax/discount/informational codes, fetched once per config
  let monetaryOptions: ReturnType<typeof fetchMonetaryOptions> | null = null;
  const fetchMonetaryOptions = () =>
    request(facilityApi.get, { pathParams: { facilityId } }).then(
      getFacilityMonetaryOptions,
    );
  const getMonetaryOptions = () =>
    (monetaryOptions ??= fetchMonetaryOptions().catch((error) => {
      monetaryOptions = null; // allow a retry after a failed fetch
      throw error;
    }));

  return {
    resourceName: "Charge Item Definition",
    resourceNamePlural: "Charge Item Definitions",

    // Parsing
    requiredHeaders: CHARGE_ITEM_REQUIRED_HEADERS,
    headerMap: CHARGE_ITEM_HEADER_MAP,
    schema: ChargeItemRowSchema,
    parseRow: parseChargeItemRow,

    // Batch pre-fetch existing slugs once before processing rows
    beforeImport: async () => {
      const results = await batchFetchAll<{ slug: string }>(
        chargeItemDefinitionApi.listChargeItemDefinition,
        { pathParams: { facilityId } },
      );
      existingSlugsCache = new Set(results.map((item) => item.slug));
      return existingSlugsCache;
    },

    // API operations
    checkExists: async (row) => {
      const slug = `f-${facilityId}-${row.slug_value.trim()}`;
      if (existingSlugsCache) {
        return existingSlugsCache.has(slug) ? slug : undefined;
      }
    },

    createResource: async (row) => {
      const payload = toChargeItemCreatePayload(
        row,
        categorySlug,
        await getMonetaryOptions(),
      );
      const created = await mutate(
        chargeItemDefinitionApi.createChargeItemDefinition,
        {
          pathParams: { facilityId },
        },
      )(payload);
      if (!created?.slug) {
        throw new Error(`Failed to create charge item: ${row.title}`);
      }
      return { slug: created.slug };
    },

    updateResource: async (slug, row) => {
      const payload = toChargeItemCreatePayload(
        row,
        categorySlug,
        await getMonetaryOptions(),
      );
      await mutate(chargeItemDefinitionApi.updateChargeItemDefinition, {
        pathParams: { facilityId, slug },
      })(payload);
    },

    // Cross-row validation
    validateRows: async (rows) => [
      ...validateChargeItemRows(rows),
      ...(rows.some((r) => r.taxes?.length || r.discounts?.length)
        ? validateMonetaryCodes(rows, await getMonetaryOptions())
        : []),
    ],
    getRowIdentifier: (row) => row.slug_value.trim().toLowerCase(),

    // Execution
    batchSize: 5, // Can process in parallel - no hierarchy
    invalidateKeys: [["chargeItemDefinitions", facilityId]],

    // UI
    description: "Upload a CSV to import charge item definitions.",
    uploadHints: [
      "Required columns: title, slug_value, price",
      "Optional: description, purpose, status, derived_from_uri, can_edit_charge_item, mrp, purchase_price, tax_N_code, tax_N_rate, discount_N_code, discount_N_rate (N = 1 to 10)",
      "mrp and purchase_price are informational amounts (not charged)",
      "Taxes and discounts: one per numbered column pair, e.g. tax_1_code = cgst, tax_2_code = sgst. Codes must be configured on this facility (taxes on the instance, discounts on the facility or instance); case doesn't matter",
      "tax_N_rate / discount_N_rate: % or fixed amount (9 or 9%), only needed when a code is configured at more than one rate",
      "Existing items with same slug will be updated",
    ],
    sampleCsv: CHARGE_ITEM_SAMPLE_CSV,

    reviewColumns: [
      { header: "Title", accessor: "title" },
      { header: "Slug", accessor: "slug_value" },
      { header: "Price", accessor: "price" },
      { header: "MRP", accessor: (row) => row.mrp || "-" },
      {
        header: "Purchase Price",
        accessor: (row) => row.purchase_price || "-",
      },
      { header: "Taxes", accessor: (row) => formatGroups(row.taxes) },
      { header: "Discounts", accessor: (row) => formatGroups(row.discounts) },
      { header: "Description", accessor: (row) => row.description || "-" },
    ],
  };
}

/**
 * Charge Item Definition import page.
 * First collects category title, then shows ImportFlow.
 */
export default function ChargeItemDefinitionImport({
  facilityId,
}: ChargeItemDefinitionImportProps) {
  const [categoryTitle, setCategoryTitle] = useState("");
  const [categorySlug, setCategorySlug] = useState<string | undefined>(
    undefined,
  );
  const [isResolvingCategory, setIsResolvingCategory] = useState(false);
  const [categoryError, setCategoryError] = useState("");
  const [screen, setScreen] = useState<"category" | "upload">("category");

  const config = useMemo(() => {
    if (!facilityId || !categorySlug) return null;
    return createChargeItemImportConfig(facilityId, categorySlug);
  }, [facilityId, categorySlug]);

  if (!facilityId) {
    return (
      <div className="max-w-4xl mx-auto p-4 text-center text-muted-foreground">
        Please select a facility to import charge item definitions.
      </div>
    );
  }

  const resolveCategory = async () => {
    const title = categoryTitle.trim();
    if (!title) {
      setCategoryError("Category title is required");
      return;
    }

    setIsResolvingCategory(true);
    setCategoryError("");

    try {
      if (categorySlug) return; // Already resolved
      // Check if category already exists
      const existingCategories = await request(resourceCategoryApi.list, {
        pathParams: { facilityId },
        queryParams: {
          limit: 100,
          resource_type: ResourceCategoryResourceType.charge_item_definition,
          resource_sub_type: ResourceCategorySubType.other,
        },
      });

      const normalizedTitle = title.toLowerCase();
      const existing = existingCategories.results?.find(
        (cat) => cat.title.trim().toLowerCase() === normalizedTitle,
      );

      let slug: string;
      if (existing) {
        slug = existing.slug_config.slug_value;
      } else {
        // Create new category
        slug = await createSlug(title);
        await mutate(resourceCategoryApi.create, {
          pathParams: { facilityId },
        })({
          title,
          slug_value: slug,
          resource_type: ResourceCategoryResourceType.charge_item_definition,
          resource_sub_type: ResourceCategorySubType.other,
        });
      }

      // Store the full resource category slug format
      setCategorySlug(`f-${facilityId}-${slug}`);
    } catch (error) {
      setCategoryError(
        error instanceof Error ? error.message : "Failed to resolve category",
      );
    } finally {
      setIsResolvingCategory(false);
      setScreen("upload");
    }
  };

  const downloadSample = () => {
    if (!CHARGE_ITEM_SAMPLE_CSV) return;
    const csvContent = [
      CHARGE_ITEM_SAMPLE_CSV.headers.join(","),
      ...CHARGE_ITEM_SAMPLE_CSV.rows.map((row) => row.join(",")),
    ].join("\n");
    downloadCsv("sample_charge_item_definitions.csv", csvContent);
  };

  // Step 1: Category selection
  if (screen === "category") {
    return (
      <div className="max-w-4xl mx-auto">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Upload className="h-5 w-5" />
              Import Charge Item Definitions
            </CardTitle>
            <CardDescription>
              First, specify the category for the charge items you&apos;re
              importing.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div>
              <label className="text-sm font-medium text-foreground">
                Category Title
              </label>
              <Input
                value={categoryTitle}
                onChange={(e) => setCategoryTitle(e.target.value)}
                className="mt-2"
                placeholder="e.g. Consultation Charges"
                onKeyDown={(e) => {
                  if (e.key === "Enter") resolveCategory();
                }}
                disabled={!!categorySlug}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                If this category doesn&apos;t exist, it will be created
                automatically.
              </p>
            </div>
            OR
            <ResourceCategoryPicker
              facilityId={facilityId}
              resourceType={ResourceCategoryResourceType.charge_item_definition}
              resourceSubType={ResourceCategorySubType.other}
              value={categorySlug}
              onValueChange={(cat) => {
                setCategoryTitle(cat?.title || "");
                setCategorySlug(cat?.slug || "");
              }}
            />
            {categoryError && (
              <p className="text-sm text-red-600">{categoryError}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={resolveCategory}
                disabled={isResolvingCategory || !categoryTitle.trim()}
              >
                {isResolvingCategory ? "Loading..." : "Continue to Upload"}
              </Button>

              <Button variant="outline" size="default" onClick={downloadSample}>
                <Download className="h-4 w-4 mr-2" />
                Download Sample CSV
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Step 2: ImportFlow with resolved category
  if (!config) return null;

  return (
    <div className="space-y-4">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center gap-2 text-sm text-muted-foreground mb-4">
          <span className="font-medium">Category:</span>
          <span className="bg-muted px-2 py-1 rounded">{categoryTitle}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setCategorySlug(undefined);
              setCategoryTitle("");
              setScreen("category");
            }}
          >
            Change
          </Button>
        </div>
      </div>
      <ImportFlow config={config} />
    </div>
  );
}
