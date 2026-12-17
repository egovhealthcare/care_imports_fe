import { expect, test } from "@playwright/test";
import { fetchApiResults } from "./helpers/api";
import { cleanupTempFile, createTempCsv, uploadCsvFile } from "./helpers/csv";
import {
  clickImportButton,
  downloadSampleCsv,
  expectImportSuccess,
  expectReviewTable,
  expectValidationError,
} from "./helpers/import-flow";
import { goToImport } from "./helpers/navigation";
import { getFacility } from "./utils/facility";

test.use({ storageState: "tests/.auth/user.json" });

const HEADERS = [
  "id",
  "name",
  "type",
  "description",
  "inventory_usage",
  "parent_id",
];

test.describe("Location Import", () => {
  test.beforeEach(async ({ page }) => {
    await goToImport(page, "locations");
  });

  test("should download sample CSV", async ({ page }) => {
    const download = await downloadSampleCsv(page);
    expect(download.suggestedFilename()).toContain("location");
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
  });

  test("should import out-of-order rows and link parents (verified via API)", async ({
    page,
    request,
  }) => {
    const suffix = Date.now();
    // Children before parents, mixed-case ids, types and inventory usage.
    const csvPath = createTempCsv(HEADERS, [
      [`r1`, `Store_${suffix}`, "Room", "", "Store", "W1"],
      [`w1`, `Ward_${suffix}`, "WARD", "", "", "b1"],
      [`B1`, `Main_${suffix}`, "building", "Main building", "", ""],
    ]);

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 3 });
      await clickImportButton(page);
      await expectImportSuccess(page);

      const fetchLocation = async (name: string) => {
        const [location] = await fetchApiResults<{
          id: string;
          name: string;
          inventory_usage: string;
          parent?: { id: string };
        }>(request, "location/", {
          facilityId: getFacility().id,
          params: { name, mode: "kind" },
        });
        expect(location?.name).toBe(name);
        return location;
      };
      const building = await fetchLocation(`Main_${suffix}`);
      const ward = await fetchLocation(`Ward_${suffix}`);
      const store = await fetchLocation(`Store_${suffix}`);
      expect(building.parent?.id).toBeFalsy();
      expect(ward.parent?.id).toBe(building.id);
      expect(store.parent?.id).toBe(ward.id);
      expect(store.inventory_usage).toBe("store");
      expect(ward.inventory_usage).toBe("none");
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should flag duplicate ids, missing parents, cycles and invalid values", async ({
    page,
  }) => {
    const csvPath = createTempCsv(HEADERS, [
      ["ok", "Valid", "building", "", "", ""],
      ["dup", "Dup A", "room", "", "", ""],
      ["DUP", "Dup B", "room", "", "", ""],
      ["orphan", "Orphan", "room", "", "", "nowhere"],
      ["a", "Loop A", "room", "", "", "b"],
      ["b", "Loop B", "room", "", "", "a"],
      ["inv", "Bad usage", "room", "", "warehouse", ""],
    ]);

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 1, invalidCount: 6 });
      await expectValidationError(page, /duplicate id/i);
      await expectValidationError(page, /parent_id "nowhere" not found/i);
      await expectValidationError(page, /circular parent reference/i);
      await expectValidationError(page, /invalid inventory usage/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });
});
