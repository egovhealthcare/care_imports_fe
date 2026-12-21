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

const SD_REQUIRED_HEADERS = [
  "title",
  "slug_value",
  "description",
  "type_collected_system",
  "type_collected_code",
  "type_collected_display",
];

const SD_OPTIONAL_HEADERS = [
  "status",
  "derived_from_uri",
  "collection_system",
  "collection_code",
  "collection_display",
  "collection_quantity_value",
  "collection_quantity_unit_system",
  "collection_quantity_unit_code",
  "collection_quantity_unit_display",
  "collection_method_system",
  "collection_method_code",
  "collection_method_display",
  "collection_body_site_system",
  "collection_body_site_code",
  "collection_body_site_display",
  "patient_preparation_1_system",
  "patient_preparation_1_code",
  "patient_preparation_1_display",
  "is_derived",
  "preference",
  "single_use",
  "requirement",
  "retention_value",
  "retention_unit_system",
  "retention_unit_code",
  "retention_unit_display",
  "container_description",
  "container_capacity_value",
  "container_capacity_unit_system",
  "container_capacity_unit_code",
  "container_capacity_unit_display",
  "container_minimum_volume_quantity_value",
  "container_minimum_volume_quantity_unit_system",
  "container_minimum_volume_quantity_unit_code",
  "container_minimum_volume_quantity_unit_display",
  "container_minimum_volume_string",
  "container_cap_system",
  "container_cap_code",
  "container_cap_display",
  "container_preparation",
];

test.use({ storageState: "tests/.auth/user.json" });

function makeValidSdRow(suffix: string | number): string[] {
  return [
    `Blood ${suffix}`, // title
    `blood-${suffix}`, // slug_value
    "Blood specimen", // description
    "http://terminology.hl7.org/CodeSystem/v2-0487", // type_collected_system
    "ACNFLD", // type_collected_code
    "Fluid, Acne", // type_collected_display
    ...new Array(SD_OPTIONAL_HEADERS.length).fill(""),
  ];
}

/** Valid row with the given optional columns filled in by header name. */
function makeSdRowWith(
  suffix: string | number,
  values: Record<string, string>,
): string[] {
  const headers = [...SD_REQUIRED_HEADERS, ...SD_OPTIONAL_HEADERS];
  const row = makeValidSdRow(suffix);
  for (const [key, value] of Object.entries(values)) {
    const index = headers.indexOf(key);
    if (index < 0) throw new Error(`Unknown header ${key}`);
    row[index] = value;
  }
  return row;
}

const SNOMED = "http://snomed.info/sct";

test.describe("Specimen Definition Import", () => {
  test.beforeEach(async ({ page }) => {
    await goToImport(page, "specimen-definitions");
  });

  test("should show upload UI with CSV and master data options", async ({
    page,
  }) => {
    await expect(
      page.getByText(/import specimen definitions from csv/i),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /download sample/i }),
    ).toBeVisible();
  });

  test("should download sample CSV", async ({ page }) => {
    const download = await downloadSampleCsv(page);
    expect(download.suggestedFilename()).toMatch(/specimen/i);
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
  });

  test("should upload valid CSV and import", async ({ page }) => {
    const suffix = Date.now();
    const csvPath = createTempCsv(
      [...SD_REQUIRED_HEADERS, ...SD_OPTIONAL_HEADERS],
      [makeValidSdRow(suffix)],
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

  test("should show error for missing type_collected fields", async ({
    page,
  }) => {
    const csvPath = createTempCsv(
      [...SD_REQUIRED_HEADERS, ...SD_OPTIONAL_HEADERS],
      [
        [
          "Blood Test",
          "blood-test",
          "Blood specimen",
          "", // missing type_collected_system
          "", // missing type_collected_code
          "", // missing type_collected_display
          ...new Array(SD_OPTIONAL_HEADERS.length).fill(""),
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      // CodeSchema requires system, code, display
      await expectValidationError(
        page,
        /system is required|code is required|required/i,
      );
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for invalid derived_from_uri", async ({ page }) => {
    const csvPath = createTempCsv(
      [...SD_REQUIRED_HEADERS, ...SD_OPTIONAL_HEADERS],
      [
        [
          "Blood Test",
          "blood-test-uri",
          "Blood specimen",
          "http://terminology.hl7.org/CodeSystem/v2-0487",
          "ACNFLD",
          "Fluid, Acne",
          "", // status
          "not-a-valid-url", // derived_from_uri — invalid!
          ...new Array(SD_OPTIONAL_HEADERS.length - 2).fill(""),
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /valid url/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for invalid slug format", async ({ page }) => {
    const csvPath = createTempCsv(
      [...SD_REQUIRED_HEADERS, ...SD_OPTIONAL_HEADERS],
      [
        [
          "Blood Test",
          "INVALID SLUG", // uppercase and spaces
          "Blood specimen",
          "http://terminology.hl7.org/CodeSystem/v2-0487",
          "ACNFLD",
          "Fluid, Acne",
          ...new Array(SD_OPTIONAL_HEADERS.length).fill(""),
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /slug must contain only/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for missing required headers", async ({ page }) => {
    const csvPath = createTempCsv(
      ["title", "slug_value"], // missing description and type_collected_*
      [["Test", "test-slug"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectUploadError(page, /missing required headers/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for missing title", async ({ page }) => {
    const csvPath = createTempCsv(
      [...SD_REQUIRED_HEADERS, ...SD_OPTIONAL_HEADERS],
      [
        [
          "", // empty title
          "blood-test",
          "Desc",
          "http://terminology.hl7.org/CodeSystem/v2-0487",
          "ACNFLD",
          "Fluid, Acne",
          ...new Array(SD_OPTIONAL_HEADERS.length).fill(""),
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /title is required/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should import status, collection details, and patient preparation", async ({
    page,
    request,
  }) => {
    const suffix = Date.now();
    const slug = `blood-${suffix}`;
    const csvPath = createTempCsv(
      [...SD_REQUIRED_HEADERS, ...SD_OPTIONAL_HEADERS],
      [
        makeSdRowWith(suffix, {
          status: "draft",
          collection_system: SNOMED,
          collection_code: "278450005",
          collection_display: "Finger-prick sampling",
          collection_quantity_value: "5",
          collection_quantity_unit_system: "http://unitsofmeasure.org",
          collection_quantity_unit_code: "mL",
          collection_quantity_unit_display: "milliliter",
          collection_method_system: SNOMED,
          collection_method_code: "129316008",
          collection_method_display: "Aspiration - action",
          collection_body_site_system: SNOMED,
          collection_body_site_code: "53075003",
          collection_body_site_display: "Distal phalanx of hallux",
          patient_preparation_1_system: SNOMED,
          patient_preparation_1_code: "726054005",
          patient_preparation_1_display: "After fasting",
        }),
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 1, totalCount: 1 });
      await clickImportButton(page);
      await expectImportSuccess(page);

      const facility = getFacility();
      const created = await fetchApiResults<{
        status: string;
        patient_preparation?: Array<{ code: string }>;
        collection?: {
          code?: { code: string } | null;
          quantity?: { value: string; unit: { code: string } } | null;
          method?: { code: string } | null;
          body_site?: { code: string } | null;
        } | null;
      }>(request, `specimen_definition/f-${facility.id}-${slug}/`, {
        facilityId: facility.id,
        paginated: false,
      });

      expect(created.status).toBe("draft");
      expect(created.collection?.code?.code).toBe("278450005");
      expect(Number(created.collection?.quantity?.value)).toBe(5);
      expect(created.collection?.quantity?.unit.code).toBe("mL");
      expect(created.collection?.method?.code).toBe("129316008");
      expect(created.collection?.body_site?.code).toBe("53075003");
      expect(created.patient_preparation?.map((c) => c.code)).toEqual([
        "726054005",
      ]);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should name the incomplete patient preparation group", async ({
    page,
  }) => {
    const csvPath = createTempCsv(
      [...SD_REQUIRED_HEADERS, ...SD_OPTIONAL_HEADERS],
      [
        makeSdRowWith(Date.now(), {
          patient_preparation_1_system: SNOMED,
          patient_preparation_1_code: "726054005",
        }),
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /patient preparation 1: display/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for invalid status", async ({ page }) => {
    const csvPath = createTempCsv(
      [...SD_REQUIRED_HEADERS, ...SD_OPTIONAL_HEADERS],
      [makeSdRowWith(Date.now(), { status: "archived" })],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /status/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });
});
