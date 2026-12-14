import { expect, test } from "@playwright/test";

const authFile = "tests/.auth/user.json";

test("authenticate", async ({ page }) => {
  // Navigate to login page
  await page.goto("/login");

  // Fill in credentials
  // These should match the credentials from your local backend setup
  await page.getByRole("textbox", { name: /username/i }).fill("admin");
  await page.getByLabel("Password", { exact: true }).fill("admin");

  // Click login button
  await page.getByRole("button", { name: /login|sign in/i }).click();

  // Wait for successful login - adjust based on your app's behavior
  // This could be checking for a redirect, a user menu, etc.
  await page.waitForURL((url) => !url.pathname.includes("login"), {
    timeout: 15000,
  });

  // Verify we're logged in by checking for user-specific elements
  // Adjust this selector based on your application
  await expect(page.getByRole("tab", { name: "Facilities" })).toBeVisible();

  // Save signed-in state to 'authFile'
  await page.context().storageState({ path: authFile });
});
