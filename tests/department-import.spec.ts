import * as fs from "fs";

import { expect, test } from "@playwright/test";
import { cleanupTempFile, createTempCsv, uploadCsvFile } from "./helpers/csv";
import {
  clickImportButton,
  downloadSampleCsv,
  expectImportSuccess,
  expectReviewTable,
  expectValidationError,
} from "./helpers/import-flow";
import { goToImport } from "./helpers/navigation";
import { fetchApiResults } from "./helpers/api";
import { getFacility } from "./utils/facility";

test.use({ storageState: "tests/.auth/user.json" });

test.describe("Department Import", () => {
  test.beforeEach(async ({ page }) => {
    await goToImport(page, "departments");
  });

  test("should show upload UI with sample download", async ({ page }) => {
    await expect(page.getByText("Import Departments from CSV")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /download sample/i }),
    ).toBeVisible();
  });

  test("should download sample CSV", async ({ page }) => {
    const download = await downloadSampleCsv(page);
    expect(download.suggestedFilename()).toContain("department");
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
  });

  test("should upload valid hierarchical CSV and import", async ({ page }) => {
    const suffix = Date.now();
    const csvPath = createTempCsv(
      ["Name", "Parent"],
      [
        [`Cardiology_${suffix}`, ""],
        [`Cardiac ICU_${suffix}`, `Cardiology_${suffix}`],
        [`Cardiac Surgery_${suffix}`, `Cardiology_${suffix}`],
        [`Pediatrics_${suffix}`, ""],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 4, totalCount: 4 });
      await expect(page.getByText(/old name\/parent layout/i)).toBeVisible();
      await clickImportButton(page);
      await expectImportSuccess(page);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should detect circular references", async ({ page }) => {
    const csvPath = createTempCsv(
      ["Name", "Parent"],
      [
        ["DeptA", "DeptC"],
        ["DeptB", "DeptA"],
        ["DeptC", "DeptB"],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 3 });
      await expectValidationError(page, /circular reference/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should detect missing parent", async ({ page }) => {
    const csvPath = createTempCsv(
      ["Name", "Parent"],
      [["SubDept", "NonExistentParent"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /parent.*not found/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should detect duplicate departments under same parent", async ({
    page,
  }) => {
    const csvPath = createTempCsv(
      ["Name", "Parent"],
      [
        ["Cardiology", ""],
        ["Cardiology", ""], // duplicate at root
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 2 });
      await expectValidationError(page, /duplicate/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for missing department name", async ({ page }) => {
    const csvPath = createTempCsv(
      ["Name", "Parent"],
      [["", "Foobar"]], // empty name
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /department name is required/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should handle self-referencing parent", async ({ page }) => {
    const csvPath = createTempCsv(
      ["Name", "Parent"],
      [["SelfDept", "SelfDept"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      // Either circular reference or missing parent error
      await expectValidationError(page, /circular|not found/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should import id/parent_id rows, then update them on re-import", async ({
    page,
  }) => {
    const suffix = Date.now();
    const csvPath = createTempCsv(
      ["id", "name", "parent_id"],
      [
        ["root", `Surgery_${suffix}`, ""],
        ["child", `Ortho_${suffix}`, "root"],
        ["grandchild", `Spine_${suffix}`, "child"],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 3, totalCount: 3 });
      await clickImportButton(page);
      await expectImportSuccess(page);
      await expect(page.getByText("3 created")).toBeVisible();

      await goToImport(page, "departments");
      await uploadCsvFile(page, csvPath);
      await clickImportButton(page);
      await expectImportSuccess(page);
      await expect(page.getByText("3 updated")).toBeVisible();
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should re-import exported departments as updates", async ({ page }) => {
    const suffix = Date.now();
    const names = [`ExpRoot_${suffix}`, `ExpChild_${suffix}`];
    const csvPath = createTempCsv(
      ["id", "name", "parent_id"],
      [
        ["a", names[0], ""],
        ["b", names[1], "a"],
      ],
    );
    try {
      await uploadCsvFile(page, csvPath);
      await clickImportButton(page);
      await expectImportSuccess(page);
    } finally {
      cleanupTempFile(csvPath);
    }

    await page.goto("/admin/data/export/departments");
    await expect(page.getByText(/records ready/i)).toBeVisible({
      timeout: 60_000,
    });
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /download csv/i }).click(),
    ]);
    const lines = fs
      .readFileSync((await download.path())!, "utf-8")
      .split(/\r?\n/)
      .filter(Boolean);
    const ours = lines.filter((l) => names.some((n) => l.includes(n)));
    expect(ours).toHaveLength(2);

    const again = createTempCsv([], []);
    fs.writeFileSync(again, [lines[0], ...ours].join("\n"));
    try {
      await goToImport(page, "departments");
      await uploadCsvFile(page, again);
      await expectReviewTable(page, { validCount: 2, totalCount: 2 });
      await clickImportButton(page);
      await expectImportSuccess(page);
      await expect(page.getByText("2 updated")).toBeVisible();
    } finally {
      cleanupTempFile(again);
    }
  });
  test("should import description and org type", async ({ page, request }) => {
    const suffix = Date.now();
    const csvPath = createTempCsv(
      ["ID", "Name", "Parent ID", "Description", "Org Type"],
      [
        ["rad", `Radiology_${suffix}`, "", "Imaging services", ""],
        ["rad-night", `Radiology Night Team_${suffix}`, "rad", "", "Team"],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 2, totalCount: 2 });
      await clickImportButton(page);
      await expectImportSuccess(page);

      const orgs = await fetchApiResults<{
        name: string;
        description: string | null;
        org_type: string;
      }>(request, "organizations/", {
        facilityId: getFacility().id,
        params: { name: String(suffix) },
      });
      expect(orgs.find((o) => o.name === `Radiology_${suffix}`)).toMatchObject(
        { description: "Imaging services", org_type: "dept" },
      );
      expect(
        orgs.find((o) => o.name === `Radiology Night Team_${suffix}`)?.org_type,
      ).toBe("team");
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for invalid org type", async ({ page }) => {
    const csvPath = createTempCsv(
      ["id", "name", "org_type"],
      [["bad", "BadTypeDept", "root"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /org type must be "dept" or "team"/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });
});
