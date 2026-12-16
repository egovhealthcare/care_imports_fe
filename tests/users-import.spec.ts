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

  test("should import suffix, communication and qualification", async ({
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
        "Communication",
        "Qualification",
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
          "eng:preferred:C1;hin:B2",
          "KMC-12345|Kerala Medical Council|mbbs",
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
      ]);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should show errors for invalid communication and qualification", async ({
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
      "Communication",
      "Qualification",
    ];
    const row = (
      username: string,
      communication: string,
      qualification: string,
    ) => [
      "Dr.",
      "Test",
      "User",
      `${username}@example.com`,
      "+919876543210",
      "male",
      "SecurePass123!",
      username,
      communication,
      qualification,
    ];
    const csvPath = createTempCsv(headers, [
      row("bad_lang_user", "eng:Z9", ""),
      row("bad_qual_user", "", "KMC-1|Kerala Medical Council"),
      row("bad_degree_user", "", "KMC-2|Kerala Medical Council|notadegree"),
    ]);

    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 3 });
      await expectValidationError(page, /must be "preferred" or a CEFR level/i);
      await expectValidationError(
        page,
        /expected registration_number\|issuer\|degree/i,
      );
      await expectValidationError(page, /unknown qualification degree/i);
    } finally {
      cleanupTempFile(csvPath);
    }
  });
});
