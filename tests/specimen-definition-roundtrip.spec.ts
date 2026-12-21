import * as fs from "fs";

import { expect, test, type Download } from "@playwright/test";

import { cleanupTempFile, createTempCsv, uploadCsvFile } from "./helpers/csv";
import {
  clickImportButton,
  downloadSampleCsv,
  expectImportSuccess,
  expectReviewTable,
} from "./helpers/import-flow";
import { goToImport } from "./helpers/navigation";

test.use({ storageState: "tests/.auth/user.json" });

/** Enough for the app's own CSVs: quoted cells, "" escapes, no line breaks in cells. */
function parseCsv(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) =>
      [...line.matchAll(/("((?:[^"]|"")*)"|[^,]*)(,|$)/g)]
        .slice(0, -1)
        .map((m) => (m[2] !== undefined ? m[2].replace(/""/g, '"') : m[1])),
    );
}

const readCsv = async (download: Download) =>
  parseCsv(fs.readFileSync((await download.path())!, "utf-8"));

test("specimen definition export re-imports as the same rows", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const slug = `round-trip-${Date.now()}`;

  await goToImport(page, "specimen-definitions");
  const [headers, sample] = await readCsv(await downloadSampleCsv(page));
  sample[headers.indexOf("slug_value")] = slug;
  sample[headers.indexOf("title")] = `Round trip ${slug}`;
  const input = Object.fromEntries(headers.map((h, i) => [h, sample[i]]));

  const created = createTempCsv(headers, [sample]);
  try {
    await uploadCsvFile(page, created);
    await expectReviewTable(page, { validCount: 1, totalCount: 1 });
    await clickImportButton(page);
    await expectImportSuccess(page);
    await expect(page.getByText("1 created")).toBeVisible();
  } finally {
    cleanupTempFile(created);
  }

  await page.goto("/admin/data/export/specimen-definitions");
  await expect(page.getByText(/records ready/i)).toBeVisible({
    timeout: 60_000,
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /download csv/i }).click(),
  ]);
  const [exportHeaders, ...rows] = await readCsv(download);
  // Export drops numbered groups (patient_preparation_3_*, …) that are empty in every row
  expect(exportHeaders).toEqual(
    headers.filter((h) => exportHeaders.includes(h) || !/_\d+_/.test(h)),
  );
  const exported = rows.find(
    (r) => r[exportHeaders.indexOf("slug_value")] === slug,
  );
  expect(exported, "exported row for the new slug").toBeDefined();
  expect(
    Object.fromEntries(exportHeaders.map((h, i) => [h, exported![i]])),
  ).toEqual(Object.fromEntries(exportHeaders.map((h) => [h, input[h]])));

  await goToImport(page, "specimen-definitions");
  const again = createTempCsv(exportHeaders, [exported!]);
  try {
    await uploadCsvFile(page, again);
    await expectReviewTable(page, { validCount: 1, totalCount: 1 });
    await clickImportButton(page);
    await expectImportSuccess(page);
    await expect(page.getByText("1 updated")).toBeVisible();
  } finally {
    cleanupTempFile(again);
  }
});
