import { expect, test, type Page } from "@playwright/test";
import { cleanupTempFile, createTempCsv, uploadCsvFile } from "./helpers/csv";
import {
  clickImportButton,
  downloadSampleCsv,
  expectImportSuccess,
  expectReviewTable,
  expectValidationError,
} from "./helpers/import-flow";
import { goToImport } from "./helpers/navigation";

test.use({ storageState: "tests/.auth/user.json" });

/** Pick a stock destination location and supplier. */
async function configureInventory(page: Page) {
  // Select a location from the tree picker
  const locationPicker = page
    .getByRole("combobox")
    .filter({ hasText: /select location/i });
  await locationPicker.click();
  // Pick the first available location option
  await page.getByRole("option").first().click();

  // Select a supplier from the dropdown
  const supplierTrigger = page
    .getByRole("combobox")
    .filter({ hasText: /select supplier/i });

  await supplierTrigger.click();
  await page.getByRole("option").first().click();
}

test.describe("Product Import", () => {
  test.beforeEach(async ({ page }) => {
    await goToImport(page, "product");
  });

  // ─── Stock Setup ─────────────────────────────────────────────────

  test("should show optional stock setup above the upload", async ({
    page,
  }) => {
    await expect(page.getByText("Import Products from CSV")).toBeVisible();
    await expect(page.getByText(/select location/i)).toBeVisible();
    await expect(page.getByText(/select supplier/i)).toBeVisible();
    await expect(
      page.getByText(/without a location and supplier/i),
    ).toBeVisible();
    await expect(
      page.locator('input[type="file"][accept=".csv"]'),
    ).toBeAttached();
  });

  test("should download sample CSV", async ({ page }) => {
    const download = await downloadSampleCsv(page);
    expect(download.suggestedFilename()).toContain("product");
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
  });

  test("should upload valid CSV without stock and import", async ({ page }) => {
    const suffix = Date.now();
    const csvPath = createTempCsv(
      ["name", "type", "product_knowledge_name"],
      [[`Test Product ${suffix}`, "medication", `Test PK ${suffix}`]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 1, totalCount: 1 });
      await clickImportButton(page);
      await expectImportSuccess(page);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should add stock, then update the same lot on re-import", async ({
    page,
  }) => {
    await configureInventory(page);

    const suffix = Date.now();
    const csvPath = createTempCsv(
      [
        "name",
        "type",
        "inventoryQuantity",
        "lot_number",
        "expiration_date",
        "product_knowledge_name",
      ],
      [
        [
          `Inventory Product ${suffix}`,
          "medication",
          "50",
          `LOT-${suffix}`,
          "31/12/2027",
          `Test PK ${suffix}`,
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 1, totalCount: 1 });
      await clickImportButton(page);
      await expectImportSuccess(page);
      await expect(page.getByText("1 created")).toBeVisible();
      await expect(page.getByText(/failed/i)).toHaveCount(0);

      // Same product knowledge and lot: the product is updated, not duplicated
      await goToImport(page, "product");
      await uploadCsvFile(page, csvPath);
      await expect(page.getByText(/match an existing product/i)).toBeVisible();
      await clickImportButton(page);
      await expectImportSuccess(page);
      await expect(page.getByText("1 updated")).toBeVisible();
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  // ─── Validation Errors (after skipping config) ──────────────────

  test("should show error for invalid product type", async ({ page }) => {
    const csvPath = createTempCsv(
      ["name", "type", "product_knowledge_name"],
      [["Test Product", "invalid_type", "Some PK"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /medication.*consumable/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error when neither PK name nor PK slug provided", async ({
    page,
  }) => {
    const csvPath = createTempCsv(
      ["name", "type", "product_knowledge_name", "product_knowledge_slug"],
      [["Test Product", "medication", "", ""]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(
        page,
        /product_knowledge_name or product_knowledge_slug/i,
      );
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error when CID name provided without basePrice", async ({
    page,
  }) => {
    const csvPath = createTempCsv(
      [
        "name",
        "type",
        "basePrice",
        "product_knowledge_name",
        "charge_item_definition_name",
        "charge_item_definition_slug",
      ],
      [["Test Product", "medication", "", "Some PK", "Some CID", ""]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /basePrice is required/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should require a SNOMED dosageFormCode alongside dosageForm", async ({
    page,
  }) => {
    const csvPath = createTempCsv(
      ["name", "type", "product_knowledge_name", "dosageForm"],
      [["Test Product", "medication", "Some PK", "tablet"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /dosageForm needs a dosageFormCode/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should reject a non-numeric dosageFormCode", async ({ page }) => {
    const csvPath = createTempCsv(
      [
        "name",
        "type",
        "product_knowledge_name",
        "dosageForm",
        "dosageFormCode",
      ],
      [["Test Product", "medication", "Some PK", "Tablet", "tablet"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /numeric SNOMED CT code/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should accept dosageForm with a SNOMED dosageFormCode", async ({
    page,
  }) => {
    const csvPath = createTempCsv(
      [
        "name",
        "type",
        "product_knowledge_name",
        "dosageForm",
        "dosageFormCode",
      ],
      [["Test Product", "medication", "Some PK", "Tablet", "385055001"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 1, totalCount: 1 });
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should reject pack columns that disagree with inventoryQuantity", async ({
    page,
  }) => {
    const csvPath = createTempCsv(
      [
        "name",
        "type",
        "product_knowledge_name",
        "inventoryQuantity",
        "supplied_item_pack_quantity",
        "supplied_item_pack_size",
      ],
      [["Test Product", "medication", "Some PK", "7", "2", "5"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /inventoryQuantity must equal/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for missing product name", async ({ page }) => {
    const csvPath = createTempCsv(
      ["name", "type", "product_knowledge_name"],
      [["", "medication", "Some PK"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /name is required/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });
});
