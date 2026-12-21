import { expect, test } from "@playwright/test";
import { fetchApiResults, getApiBaseUrl, getAuthHeaders } from "./helpers/api";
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

const HEADERS = [
  "id",
  "name",
  "type",
  "description",
  "inventory_usage",
  "parent_id",
  "department",
];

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
      await expect(
        page.getByText(/old column-per-level layout/i),
      ).toBeVisible();
      await clickImportButton(page);
      await expectImportSuccess(page);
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
      // The bed can't have departments; the building fails on the unknown department
      await expectReviewTable(page, { invalidCount: 2 });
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

  test("should import id/parent_id rows with departments, then update them", async ({
    page,
    request,
  }) => {
    const suffix = Date.now();
    const facility = getFacility();
    const department = `LocDept_${suffix}`;
    const created = await request.post(
      `${getApiBaseUrl()}/api/v1/facility/${facility.id}/organizations/`,
      {
        headers: getAuthHeaders(),
        data: { name: department, org_type: "team", facility: facility.id },
      },
    );
    expect(created.ok()).toBeTruthy();
    const departmentId = (await created.json()).id;

    const csvPath = createTempCsv(
      ["id", "name", "type", "parent_id", "department"],
      [
        ["b", `Block_${suffix}`, "building", "", department],
        ["w", `Ward_${suffix}`, "ward", "b", ""],
        ["bed", `Bed_${suffix}`, "bed", "w", ""],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 3, totalCount: 3 });
      await clickImportButton(page);
      await expectImportSuccess(page);
      await expect(page.getByText("3 created")).toBeVisible();

      const [block] = await fetchApiResults<{ id: string }>(
        request,
        "location/",
        { facilityId: facility.id, params: { name: `Block_${suffix}` } },
      );
      const orgs = await fetchApiResults<{ id: string }>(
        request,
        `location/${block.id}/organizations`,
        { facilityId: facility.id },
      );
      expect(orgs.map((o) => o.id)).toContain(departmentId);

      await goToImport(page, "locations");
      await uploadCsvFile(page, csvPath);
      await clickImportButton(page);
      await expectImportSuccess(page);
      await expect(page.getByText("3 updated")).toBeVisible();
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should import out-of-order rows and link parents (verified via API)", async ({
    page,
    request,
  }) => {
    const suffix = Date.now();
    // Children before parents, mixed-case types and inventory usage
    const csvPath = createTempCsv(HEADERS, [
      ["r1", `Store_${suffix}`, "Room", "", "Store", "w1", ""],
      ["w1", `Ward_${suffix}`, "WARD", "", "", "b1", ""],
      ["b1", `Main_${suffix}`, "building", "Main building", "", "", ""],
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
      ["ok", "Valid", "building", "", "", "", ""],
      ["dup", "Dup A", "room", "", "", "", ""],
      ["dup", "Dup B", "room", "", "", "", ""],
      ["orphan", "Orphan", "room", "", "", "nowhere", ""],
      ["a", "Loop A", "room", "", "", "b", ""],
      ["b", "Loop B", "room", "", "", "a", ""],
      ["inv", "Bad usage", "room", "", "warehouse", "", ""],
      ["kid", "Under bad parent", "room", "", "", "inv", ""],
      ["nodept", "No dept", "room", "", "", "", "NoSuchDept_xyz"],
    ]);

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 1, invalidCount: 8 });
      await expectValidationError(page, /duplicate id/i);
      await expectValidationError(page, /parent "nowhere" not found/i);
      await expectValidationError(page, /circular reference/i);
      await expectValidationError(page, /invalid inventory usage/i);
      await expectValidationError(
        page,
        /parent "inv" is missing or has errors/i,
      );
      await expectValidationError(
        page,
        /department "NoSuchDept_xyz" not found/i,
      );
    } finally {
      cleanupTempFile(csvPath);
    }
  });
});
