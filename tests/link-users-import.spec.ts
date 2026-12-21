import { expect, test, type APIRequestContext } from "@playwright/test";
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

const HEADERS = ["username", "role", "department"];

async function post(request: APIRequestContext, path: string, data: object) {
  const res = await request.post(new URL(path, getApiBaseUrl()).toString(), {
    headers: getAuthHeaders(),
    data,
  });
  if (!res.ok())
    throw new Error(`${path}: ${res.status()} ${await res.text()}`);
  return (await res.json()) as { id: string; username?: string; name: string };
}

test.describe("Link Users Import", () => {
  const suffix = Date.now();
  const username = `link_${suffix}`;
  const departments = [`LinkDeptA_${suffix}`, `LinkDeptB_${suffix}`];
  let roles: string[];
  let departmentIds: string[];

  test.beforeAll(async ({ request }) => {
    const facilityId = getFacility().id;
    await post(request, "/api/v1/users/", {
      username,
      first_name: "Link",
      last_name: "Test",
      email: `${username}@example.com`,
      phone_number: `+919${String(suffix).slice(-9)}`,
      gender: "male",
      password: "SecurePass123!",
      role_orgs: [],
    });
    departmentIds = await Promise.all(
      departments.map(
        async (name) =>
          (
            await post(
              request,
              `/api/v1/facility/${facilityId}/organizations/`,
              {
                name,
                org_type: "team",
                facility: facilityId,
              },
            )
          ).id,
      ),
    );
    roles = (await fetchApiResults<{ name: string }>(request, "/api/v1/role/"))
      .slice(0, 2)
      .map((r) => r.name);
  });

  test.beforeEach(async ({ page }) => {
    await goToImport(page, "link-users");
  });

  test("should show upload UI and download a sample", async ({ page }) => {
    await expect(page.getByText("Import User links from CSV")).toBeVisible();
    const download = await downloadSampleCsv(page);
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
  });

  test("should link, skip unchanged and update the role", async ({
    page,
    request,
  }) => {
    const run = async (role: string, outcome: string) => {
      const csvPath = createTempCsv(HEADERS, [
        [username, role, departments[0]],
      ]);
      try {
        await goToImport(page, "link-users");
        await uploadCsvFile(page, csvPath);
        await expectReviewTable(page, { validCount: 1, totalCount: 1 });
        await clickImportButton(page);
        await expectImportSuccess(page);
        await expect(page.getByText(outcome)).toBeVisible();
      } finally {
        cleanupTempFile(csvPath);
      }
    };
    await run(roles[0], "1 created");
    await run(roles[0], "1 skipped");
    await run(roles[1], "1 updated");

    const members = await fetchApiResults<{
      user: { username: string };
      role: { name: string };
    }>(request, `organizations/${departmentIds[0]}/users/`, {
      facilityId: getFacility().id,
    });
    expect(members.find((m) => m.user.username === username)?.role.name).toBe(
      roles[1],
    );
  });

  test("should split packed role and department cells", async ({ page }) => {
    const csvPath = createTempCsv(HEADERS, [
      [username, `${roles[0]}, ${roles[1]}`, departments.join(", ")],
    ]);
    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 2, totalCount: 2 });
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should flag mismatched packed cells", async ({ page }) => {
    const csvPath = createTempCsv(HEADERS, [
      [username, `${roles[0]}, ${roles[1]}`, departments[0]],
    ]);
    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 1 });
      await expectValidationError(
        page,
        "Role and department counts do not match",
      );
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should flag unknown user, role and department", async ({ page }) => {
    const csvPath = createTempCsv(HEADERS, [
      [`nobody_${suffix}`, roles[0], departments[0]],
      [username, `NoRole_${suffix}`, departments[0]],
      [username, roles[0], `NoDept_${suffix}`],
    ]);
    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { validCount: 0, invalidCount: 3 });
      await expectValidationError(page, `User not found: nobody_${suffix}`);
      await expectValidationError(page, `Role not found: NoRole_${suffix}`);
      await expectValidationError(
        page,
        `Department not found: NoDept_${suffix}`,
      );
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should flag the same user and department twice", async ({ page }) => {
    const csvPath = createTempCsv(HEADERS, [
      [username, roles[0], departments[1]],
      [username, roles[1], departments[1]],
    ]);
    try {
      await uploadCsvFile(page, csvPath);
      await expectReviewTable(page, { invalidCount: 2 });
      await expectValidationError(page, /Duplicate username/);
    } finally {
      cleanupTempFile(csvPath);
    }
  });

  test("should reject a file without required headers", async ({ page }) => {
    const csvPath = createTempCsv(["username", "role"], [[username, "x"]]);
    try {
      await uploadCsvFile(page, csvPath);
      await expectUploadError(page, /Missing required headers: department/);
    } finally {
      cleanupTempFile(csvPath);
    }
  });
});
