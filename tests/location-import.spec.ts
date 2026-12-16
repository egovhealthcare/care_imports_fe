import { expect, test } from "@playwright/test";
import { fetchApiResults } from "./helpers/api";
import { cleanupTempFile, createTempCsv, uploadCsvFile } from "./helpers/csv";
import {
  clickImportButton,
  downloadSampleCsv,
  expectImportSuccess,
  expectReviewTable,
  expectUploadError,
  expectValidationError,
} from "./helpers/import-flow";
import { goToImport } from "./helpers/navigation";
import { getFacility } from "./utils/facility";

test.use({ storageState: "tests/.auth/user.json" });

test.describe("Location Import", () => {
  test.beforeEach(async ({ page }) => {
    await goToImport(page, "locations");
  });

  test("should show upload UI with sample download", async ({ page }) => {
    await expect(page.getByText("Import Locations from CSV")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /download sample/i }),
    ).toBeVisible();
  });

  test("should download sample CSV", async ({ page }) => {
    const download = await downloadSampleCsv(page);
    expect(download.suggestedFilename()).toContain("location");
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
  });

  test("should upload valid hierarchical location CSV and import", async ({
    page,
  }) => {
    const suffix = Date.now();
    // Location CSV uses the hierarchical format: (Name, type, description) × N levels + department
    const csvPath = createTempCsv(
      [
        "Building",
        "type",
        "description",
        "Ward",
        "type",
        "description",
        "Bed",
        "type",
        "description",
      ],
      [
        [
          `Main_${suffix}`,
          "building",
          "Main building",
          `ICU_${suffix}`,
          "ward",
          "ICU",
          `Bed1_${suffix}`,
          "bed",
          "Bed 1",
        ],
        [
          `Main_${suffix}`,
          "building",
          "",
          `ICU_${suffix}`,
          "ward",
          "",
          `Bed2_${suffix}`,
          "bed",
          "Bed 2",
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 4 }); // 1 building + 1 ward + 2 beds
      await clickImportButton(page);
      await expectImportSuccess(page);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should import inventory usage per level and verify via API", async ({
    page,
    request,
  }) => {
    const suffix = Date.now();
    // Export-style numbered headers; inventory_usage only on the second level.
    const csvPath = createTempCsv(
      [
        "location_1",
        "type_1",
        "description_1",
        "location_2",
        "type_2",
        "description_2",
        "inventory_usage_2",
      ],
      [
        [
          `Annex_${suffix}`,
          "building",
          "",
          `Store_${suffix}`,
          "room",
          "",
          "Store",
        ],
        [`Annex_${suffix}`, "building", "", `Ward_${suffix}`, "ward", "", ""],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 3 });
      await clickImportButton(page);
      await expectImportSuccess(page);

      const usageOf = async (name: string) => {
        const [location] = await fetchApiResults<{
          name: string;
          inventory_usage: string;
        }>(request, "location/", {
          facilityId: getFacility().id,
          params: { name, mode: "kind" },
        });
        expect(location?.name).toBe(name);
        return location.inventory_usage;
      };
      expect(await usageOf(`Store_${suffix}`)).toBe("store");
      expect(await usageOf(`Ward_${suffix}`)).toBe("none");
      expect(await usageOf(`Annex_${suffix}`)).toBe("none");
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should detect invalid inventory usage", async ({ page }) => {
    const csvPath = createTempCsv(
      ["Building", "type", "description", "inventory_usage"],
      [["TestBuilding", "building", "", "warehouse"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /invalid inventory usage/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should detect invalid location type", async ({ page }) => {
    const csvPath = createTempCsv(
      ["Building", "type", "description"],
      [["TestBuilding", "invalid_type", ""]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /invalid location type/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should detect beds with department assignments", async ({ page }) => {
    const csvPath = createTempCsv(
      [
        "Building",
        "type",
        "description",
        "Bed",
        "type",
        "description",
        "department",
      ],
      [
        [
          "TestBuilding",
          "building",
          "",
          "TestBed",
          "bed",
          "",
          "SomeDepartment", // beds can't have departments
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      // Should show error about beds not being able to have departments
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(
        page,
        /beds cannot have managing organizations/i,
      );
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should accept all valid location types", async ({ page }) => {
    const suffix = Date.now();
    const csvPath = createTempCsv(
      ["Location", "type", "description"],
      [
        [`Building_${suffix}`, "building", "Test building"],
        [`Ward_${suffix}`, "ward", "Test ward"],
        [`Room_${suffix}`, "room", "Test room"],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 3, invalidCount: 0 });
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for missing required headers", async ({ page }) => {
    const csvPath = createTempCsv(
      ["Location"], // missing 'type' and 'description'
      [["TestLocation"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectUploadError(page, /csv format invalid/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });
});
