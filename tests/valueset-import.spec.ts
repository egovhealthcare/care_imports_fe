import { expect, test } from "@playwright/test";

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

test.use({ storageState: "tests/.auth/user.json" });

const HEADERS = [
  "name",
  "slug",
  "description",
  "compose_type",
  "system",
  "entry_type",
  "code",
  "display",
  "filter_property",
  "filter_op",
  "filter_value",
] as const;
type Entry = Partial<Record<(typeof HEADERS)[number], string>>;

const SNOMED = "http://snomed.info/sct";

function entry(slug: string, overrides: Entry = {}): string[] {
  const row: Entry = {
    name: `VS ${slug}`,
    slug,
    description: "Test value set",
    compose_type: "include",
    system: SNOMED,
    entry_type: "concept",
    code: "386661006",
    display: "Fever",
    ...overrides,
  };
  return HEADERS.map((h) => row[h] ?? "");
}

async function upload(page: import("@playwright/test").Page, rows: string[][]) {
  const csvPath = createTempCsv([...HEADERS], rows);
  try {
    await uploadCsvFile(page, csvPath);
  } finally {
    cleanupTempFile(csvPath);
  }
}

test.describe("ValueSet Import", () => {
  test.beforeEach(async ({ page }) => {
    await goToImport(page, "valuesets");
  });

  test("should show upload UI with sample download", async ({ page }) => {
    await expect(page.getByText("Import Value Sets from CSV")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /download sample/i }),
    ).toBeVisible();
  });

  test("should download sample CSV", async ({ page }) => {
    const download = await downloadSampleCsv(page);
    expect(download.suggestedFilename()).toMatch(/value set/i);
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
  });

  test("should show error for missing required headers", async ({ page }) => {
    const csvPath = createTempCsv(["name", "slug"], [["Test", "test"]]);
    try {
      await uploadCsvFile(page, csvPath);
      await expectUploadError(page, /missing required/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  const invalid: [string, Entry, RegExp][] = [
    [
      "invalid slug characters",
      { slug: "Invalid Slug!" },
      /invalid characters/i,
    ],
    ["invalid compose_type", { compose_type: "both" }, /invalid compose_type/i],
    ["concept entry missing code", { code: "" }, /missing code/i],
    [
      "filter entry with invalid op",
      {
        entry_type: "filter",
        code: "",
        display: "",
        filter_property: "concept",
        filter_op: "bogus",
        filter_value: "1",
      },
      /invalid op/i,
    ],
    [
      "filter entry missing filter_property",
      {
        entry_type: "filter",
        code: "",
        display: "",
        filter_op: "is-a",
        filter_value: "404684003",
      },
      /missing filter_property/i,
    ],
    ["invalid system", { system: "http://example.com" }, /invalid system/i],
  ];
  for (const [name, overrides, error] of invalid) {
    test(`should show error for ${name}`, async ({ page }) => {
      await upload(page, [entry(`vs-err-${Date.now()}`, overrides)]);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, error);
    });
  }

  test("should flag codes that the terminology server doesn't know", async ({
    page,
  }) => {
    await upload(page, [
      entry(`vs-unknown-${Date.now()}`, { code: "999999999999" }),
    ]);
    await expectReviewTable(page, { invalidCount: 1 });
    await expectValidationError(page, /not found in system/i);
  });

  test("should complete full import flow and update on re-import", async ({
    page,
  }) => {
    const slug = `e2e-vs-${Date.now()}`;
    const rows = [
      entry(slug),
      entry(slug, { name: "", description: "", code: "25064002", display: "" }),
    ];
    await upload(page, rows);
    await expectReviewTable(page, { validCount: 1, totalCount: 1 });
    await clickImportButton(page);
    await expectImportSuccess(page);
    await expect(page.getByText("1 created")).toBeVisible();

    await goToImport(page, "valuesets");
    await upload(page, rows);
    await expectReviewTable(page, { validCount: 1, totalCount: 1 });
    await clickImportButton(page);
    await expectImportSuccess(page);
    await expect(page.getByText("1 updated")).toBeVisible();
  });

  test("should import only the valid groups of a mixed file", async ({
    page,
  }) => {
    const suffix = Date.now();
    await upload(page, [
      entry(`valid-vs-${suffix}`),
      entry(`invalid-vs-${suffix}`, { code: "" }),
    ]);
    await expectReviewTable(page, { validCount: 1, invalidCount: 1 });
    await expectValidationError(page, /missing code/i);
    await clickImportButton(page);
    await expectImportSuccess(page);
    await expect(page.getByText("1 created")).toBeVisible();
  });
});
