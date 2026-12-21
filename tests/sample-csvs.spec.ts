import { expect, type Page, test } from "@playwright/test";
import os from "node:os";
import path from "node:path";

import { uploadCsvFile } from "./helpers/csv";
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

/** Clicks "Download sample" and saves every file it downloads. */
async function saveSamples(page: Page, count: number): Promise<string[]> {
  const files: string[] = [];
  const saved = new Promise<void>((resolve) => {
    page.on("download", async (download) => {
      const file = path.join(
        os.tmpdir(),
        `sample-${Date.now()}-${download.suggestedFilename()}`,
      );
      await download.saveAs(file);
      files.push(file);
      if (files.length === count) resolve();
    });
  });
  await page.getByRole("button", { name: /download sample/i }).click();
  await saved;
  return files;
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

const CASES: { tab: ImportTab; files?: number }[] = [
  { tab: "users" },
  { tab: "departments" },
  { tab: "locations" },
  { tab: "charge-item-definition" },
  { tab: "product-knowledge" },
  { tab: "specimen-definitions" },
  { tab: "activity-definition" },
  { tab: "product" },
  { tab: "valuesets" },
  { tab: "observation-definition", files: 2 },
];

test.describe("Sample CSVs", () => {
  for (const { tab, files = 1 } of CASES) {
    test(`${tab} sample imports cleanly`, async ({ page }) => {
      await goToImport(page, tab);
      await uploadCsvFile(page, await saveSamples(page, files));
      const errors = await reviewErrors(page);
      const formatErrors = errors.filter((e) => !MISSING_REFERENCE.test(e));
      expect(
        formatErrors,
        `sample rows with format errors:\n${errors.join("\n")}`,
      ).toEqual([]);
    });
  }
});
