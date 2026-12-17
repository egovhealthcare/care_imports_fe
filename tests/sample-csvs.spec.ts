import { expect, type Page, test } from "@playwright/test";
import os from "node:os";
import path from "node:path";

import { uploadCsvFile, uploadValueSetCsv } from "./helpers/csv";
import { downloadSampleCsv } from "./helpers/import-flow";
import { goToImport, type ImportTab } from "./helpers/navigation";

test.use({ storageState: "tests/.auth/user.json" });

/**
 * Every import page's "Download sample" file must upload and parse cleanly:
 * the sample is the template deployment teams copy, so a broken one spreads.
 * Rows whose only errors are references this server doesn't have (a
 * department, a tax code, a slug from another import) are allowed.
 */
// "has errors" marks rows under a parent that failed one of these lookups.
const MISSING_REFERENCE =
  /not found|does not exist|doesn't exist|no .* configured|not configured|unknown (tax|discount|department)|must already exist|has errors/i;

async function saveSample(page: Page): Promise<string> {
  const download = await downloadSampleCsv(page);
  const file = path.join(
    os.tmpdir(),
    `sample-${Date.now()}-${download.suggestedFilename()}`,
  );
  await download.saveAs(file);
  return file;
}

/** Errors shown on the review step, one string per invalid row. */
async function reviewErrors(page: Page): Promise<string[]> {
  await expect(page.getByText(/^Review /)).toBeVisible({ timeout: 60_000 });
  const table = page.getByRole("table").first();
  const headers = await table.getByRole("columnheader").allInnerTexts();
  const errorCol = headers.findIndex((h) => /errors?/i.test(h));
  if (errorCol < 0) return [];
  const rows = await table.locator("tbody tr").all();
  const errors: string[] = [];
  for (const row of rows) {
    const cell = (await row.locator("td").nth(errorCol).innerText()).trim();
    if (cell && !/^(-|valid)$/i.test(cell)) errors.push(cell);
  }
  return errors;
}

const CASES: {
  tab: ImportTab;
  upload?: typeof uploadCsvFile;
  before?: (page: Page) => Promise<void>;
}[] = [
  { tab: "users" },
  { tab: "departments" },
  { tab: "locations" },
  {
    tab: "charge-item-definition",
    // Reviewing doesn't create the category; only importing would.
    before: async (page) => {
      await page
        .getByRole("textbox", { name: "e.g. Consultation Charges" })
        .fill(`Sample Category ${Date.now()}`);
      await page.getByRole("button", { name: "Continue to Upload" }).click();
    },
  },
  { tab: "product-knowledge" },
  { tab: "specimen-definitions" },
  { tab: "activity-definition" },
  {
    tab: "product",
    before: (page) => page.getByRole("button", { name: /skip/i }).click(),
  },
  {
    tab: "valuesets",
    upload: (page, file) => uploadValueSetCsv(page, file as string),
  },
];

test.describe("Sample CSVs", () => {
  for (const { tab, upload = uploadCsvFile, before } of CASES) {
    test(`${tab} sample imports cleanly`, async ({ page }) => {
      await goToImport(page, tab);
      await before?.(page);
      await upload(page, await saveSample(page));
      const errors = await reviewErrors(page);
      const formatErrors = errors.filter((e) => !MISSING_REFERENCE.test(e));
      expect(
        formatErrors,
        `sample rows with format errors:\n${errors.join("\n")}`,
      ).toEqual([]);
    });
  }

  test("observation-definition samples import cleanly", async ({ page }) => {
    await goToImport(page, "observation-definition");
    const files: string[] = [];
    const saved = new Promise<void>((resolve) => {
      page.on("download", async (download) => {
        const file = path.join(
          os.tmpdir(),
          `sample-${Date.now()}-${download.suggestedFilename()}`,
        );
        await download.saveAs(file);
        files.push(file);
        if (files.length === 2) resolve();
      });
    });
    await page.getByRole("button", { name: /download sample/i }).click();
    await saved;
    await page.locator("#obs-def-csv-upload").setInputFiles(files);
    const errors = await reviewErrors(page);
    const formatErrors = errors.filter((e) => !MISSING_REFERENCE.test(e));
    expect(
      formatErrors,
      `sample rows with format errors:\n${errors.join("\n")}`,
    ).toEqual([]);
  });
});
