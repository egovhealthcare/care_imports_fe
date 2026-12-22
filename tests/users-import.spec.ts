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

test.use({ storageState: "tests/.auth/user.json" });

test.describe("Users Import", () => {
  test.beforeEach(async ({ page }) => {
    await goToImport(page, "users");
  });

  test("should show upload UI with sample download", async ({ page }) => {
    await expect(page.getByText("Import Users from CSV")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /download sample/i }),
    ).toBeVisible();
  });

  test("should download sample CSV", async ({ page }) => {
    const download = await downloadSampleCsv(page);
    expect(download.suggestedFilename()).toContain("user");
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
  });

  test("should upload valid CSV and import successfully", async ({ page }) => {
    const csvPath = createTempCsv(
      [
        "User Type",
        "Prefix",
        "First Name",
        "Last Name",
        "Email",
        "Phone Number",
        "Gender",
        "Password",
        "Username",
        "Geo Organization",
      ],
      [
        [
          "doctor",
          "Dr.",
          "Test",
          "User",
          `test.user.${Date.now()}@example.com`,
          "+919" + Math.floor(100000000 + Math.random() * 900000000).toString(),
          "male",
          "SecurePass123!",
          `testuser_${Date.now()}`,
          "",
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 1, totalCount: 1 });
      await clickImportButton(page);
      await expectImportSuccess(page);
      await expect(page.getByText("1 created")).toBeVisible();

      await goToImport(page, "users");
      await uploadCsvFile(page, csvPath);
      await clickImportButton(page);
      await expectImportSuccess(page);
      await expect(page.getByText("1 skipped")).toBeVisible();
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for missing required field (email)", async ({
    page,
  }) => {
    const csvPath = createTempCsv(
      [
        "User Type",
        "Prefix",
        "First Name",
        "Last Name",
        "Email",
        "Phone Number",
        "Gender",
        "Password",
        "Username",
      ],
      [
        [
          "doctor",
          "Dr.",
          "Test",
          "User",
          "", // empty email
          "+919876543210",
          "male",
          "SecurePass123!",
          "testuser",
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /invalid email/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for invalid email format", async ({ page }) => {
    const csvPath = createTempCsv(
      [
        "User Type",
        "Prefix",
        "First Name",
        "Last Name",
        "Email",
        "Phone Number",
        "Gender",
        "Password",
        "Username",
      ],
      [
        [
          "doctor",
          "Dr.",
          "Test",
          "User",
          "not-an-email",
          "+919876543210",
          "male",
          "SecurePass123!",
          "testuser",
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /invalid email/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for short password", async ({ page }) => {
    const csvPath = createTempCsv(
      [
        "User Type",
        "Prefix",
        "First Name",
        "Last Name",
        "Email",
        "Phone Number",
        "Gender",
        "Password",
        "Username",
      ],
      [
        [
          "doctor",
          "Dr.",
          "Test",
          "User",
          "a@b.com",
          "+91123",
          "male",
          "short",
          "user1",
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /password must be at least 8/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for missing required headers", async ({ page }) => {
    const csvPath = createTempCsv(
      ["User Type", "First Name"], // missing most required headers
      [["doctor", "Test"]],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectUploadError(page, /missing required headers/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show error for missing first name", async ({ page }) => {
    const csvPath = createTempCsv(
      [
        "User Type",
        "Prefix",
        "First Name",
        "Last Name",
        "Email",
        "Phone Number",
        "Gender",
        "Password",
        "Username",
      ],
      [
        [
          "doctor",
          "Dr.",
          "", // missing first name
          "User",
          "test@example.com",
          "+919876543210",
          "male",
          "SecurePass123!",
          "testuser",
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(page, /first name is required/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should import communication and qualification column groups", async ({
    page,
    request,
  }) => {
    const username = `testuser_profile_${Date.now()}`;
    const csvPath = createTempCsv(
      [
        "Prefix",
        "First Name",
        "Last Name",
        "Email",
        "Phone Number",
        "Gender",
        "Password",
        "Username",
        "Suffix",
        "communication_1_language",
        "communication_1_preferred",
        "communication_1_proficiency",
        // Spaced, title-cased headers map to the same columns.
        "Communication 2 Language",
        "Communication 2 Preferred",
        "Communication 2 Proficiency",
        "qualification_1_degree",
        "qualification_1_registration_number",
        "qualification_1_issuer",
        "qualification_2_degree",
        "qualification_2_registration_number",
        "qualification_2_issuer",
      ],
      [
        [
          "Dr.",
          "Profile",
          "User",
          `${username}@example.com`,
          "+919" + Math.floor(100000000 + Math.random() * 900000000).toString(),
          "female",
          "SecurePass123!",
          username,
          "MD",
          // Language by English name or code, any case.
          "english",
          "Yes",
          "c1",
          "HIN",
          "",
          "B2",
          // Degree by display name or code.
          "MBBS",
          "KMC-12345",
          "Kerala Medical Council",
          "md",
          "KMC-12345-PG",
          "Kerala Medical Council",
        ],
      ],
    );

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 1, totalCount: 1 });
      await clickImportButton(page);
      await expectImportSuccess(page);

      const user = await fetchApiResults<{
        prefix?: string;
        suffix?: string;
        communication: Array<{
          language: { code: string };
          preferred: boolean;
          proficiency?: string | null;
        }>;
        qualification: Array<{
          registration_number: string;
          issuer: string;
          degree: { code: string };
        }>;
      }>(request, `/api/v1/users/${username}/`, { paginated: false });

      expect(user.prefix).toBe("Dr.");
      expect(user.suffix).toBe("MD");
      expect(user.communication).toEqual([
        expect.objectContaining({
          language: expect.objectContaining({ code: "eng" }),
          preferred: true,
          proficiency: "C1",
        }),
        expect.objectContaining({
          language: expect.objectContaining({ code: "hin" }),
          preferred: false,
          proficiency: "B2",
        }),
      ]);
      expect(user.qualification).toEqual([
        expect.objectContaining({
          registration_number: "KMC-12345",
          issuer: "Kerala Medical Council",
          degree: expect.objectContaining({ code: "mbbs" }),
        }),
        expect.objectContaining({
          registration_number: "KMC-12345-PG",
          degree: expect.objectContaining({ code: "md" }),
        }),
      ]);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show errors for invalid communication and qualification groups", async ({
    page,
  }) => {
    const headers = [
      "Prefix",
      "First Name",
      "Last Name",
      "Email",
      "Phone Number",
      "Gender",
      "Password",
      "Username",
      "communication_1_language",
      "communication_1_preferred",
      "qualification_2_degree",
      "qualification_2_registration_number",
      "qualification_2_issuer",
    ];
    const row = (
      username: string,
      language: string,
      preferred: string,
      qualification: [string, string, string],
    ) => [
      "Dr.",
      "Test",
      "User",
      `${username}@example.com`,
      "+919876543210",
      "male",
      "SecurePass123!",
      username,
      language,
      preferred,
      ...qualification,
    ];
    const csvPath = createTempCsv(headers, [
      row("partial_qual_user", "", "", ["mbbs", "KMC-1", ""]),
      row("bad_degree_user", "", "", ["notadegree", "KMC-2", "KMC"]),
      row("bad_lang_user", "Klingonish", "", ["", "", ""]),
      row("bad_pref_user", "eng", "maybe", ["", "", ""]),
    ]);

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 4 });
      await expectValidationError(page, /qualification 2: issuer is required/i);
      await expectValidationError(
        page,
        /qualification 2: unknown degree "notadegree"\. allowed: .*mbbs/i,
      );
      await expectValidationError(
        page,
        /communication 1: unknown language "Klingonish"/i,
      );
      await expectValidationError(
        page,
        /communication 1: preferred must be yes or no/i,
      );
    } finally {
      cleanupTempFile(csvPath);
    }
  });
});
