import * as fs from "fs";

import { expect, test, type Download } from "@playwright/test";

import { fetchApiResults } from "./helpers/api";
import { cleanupTempFile, createTempCsv, uploadCsvFile } from "./helpers/csv";
import {
  clickImportButton,
  expectImportSuccess,
  expectReviewTable,
} from "./helpers/import-flow";
import { goToImport } from "./helpers/navigation";
import { getFacility } from "./utils/facility";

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

test("activity definition export re-imports as the same rows", async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  const slug = `ad-round-trip-${Date.now()}`;
  const facility = getFacility();
  const [service] = await fetchApiResults<{ name: string }>(
    request,
    "healthcare_service/",
    { facilityId: facility.id },
  );

  const input: Record<string, string> = {
    title: `Round trip ${slug}`,
    description: "Round trip activity",
    usage: "Round trip usage",
    classification: "laboratory",
    code_system: "http://snomed.info/sct",
    code_value: "26604007",
    code_display: "Complete blood count",
    category_name: "Round Trip Category",
    slug_value: slug,
    status: "active",
    kind: "service_request",
    body_site_system: "",
    body_site_code: "",
    body_site_display: "",
    diagnostic_report_system: "http://loinc.org",
    diagnostic_report_code: "58410-2",
    diagnostic_report_display: "CBC panel - Blood by Automated count",
    derived_from_uri: "",
    specimen_slugs: "",
    observation_slugs: "",
    charge_item_slugs: "",
    location_names: "",
    healthcare_service_name: service?.name ?? "",
  };
  const headers = Object.keys(input);

  await goToImport(page, "activity-definition");
  const created = createTempCsv(headers, [Object.values(input)]);
  try {
    await uploadCsvFile(page, created);
    await expectReviewTable(page, { validCount: 1, totalCount: 1 });
    await clickImportButton(page);
    await expectImportSuccess(page);
    await expect(page.getByText("1 created")).toBeVisible();
  } finally {
    cleanupTempFile(created);
  }

  await page.goto("/admin/data/export/activity-definition");
  await expect(page.getByText(/records ready/i)).toBeVisible({
    timeout: 60_000,
  });
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 120_000 }),
    page.getByRole("button", { name: /download csv/i }).click(),
  ]);
  const [exportHeaders, ...rows] = await readCsv(download);
  expect([...exportHeaders].sort()).toEqual([...headers].sort());
  const exported = rows.find(
    (r) => r[exportHeaders.indexOf("slug_value")] === slug,
  );
  expect(exported, "exported row for the new slug").toBeDefined();
  expect(
    Object.fromEntries(exportHeaders.map((h, i) => [h, exported![i]])),
  ).toEqual(input);

  await goToImport(page, "activity-definition");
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
