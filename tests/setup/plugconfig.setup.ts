import { expect, test } from "@playwright/test";

test.use({ storageState: "tests/.auth/user.json" });

test("add plugin configuration", async ({ page }) => {
  await page.goto("/admin/apps/");
  // Plug already loaded (configured in the backend or via env): nothing to set.
  const navLink = page.getByRole("link", { name: "Import / Export" });
  if (
    await navLink
      .waitFor({ timeout: 15_000 })
      .then(() => true)
      .catch(() => false)
  ) {
    return;
  }
  // care_fe 3.1 app store: installed apps render as cards, not table rows.
  await page
    .getByText(/^(view|edit) config$/i)
    .first()
    .waitFor();
  const card = page
    .locator("div")
    .filter({ hasText: "care_imports_fe" })
    .filter({ has: page.getByText(/^(view|edit) config$/i) })
    .last();
  if (await card.isVisible()) {
    // "View config" = built into the deployment via env; nothing to set.
    if (await card.getByText(/^view config$/i).isVisible()) {
      return;
    }
    await card.getByText(/^edit config$/i).click();
  } else {
    await page.getByText(/manual setup/i).click();
    await page.locator("input").fill("care_imports_fe");
  }
  await page.locator("textarea").clear();
  await page.locator("textarea").fill(`{
  "url": "http://localhost:5273/assets/remoteEntry.js",
  "name": "care_imports_fe",
  "plug": "care_imports_fe"
}`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("care_imports_fe").first()).toBeVisible();
  await page.reload();
  await page.waitForLoadState("networkidle");
  let retryCount = 5;
  while (retryCount > 0) {
    const importBtn = await page
      .getByRole("link")
      .filter({ hasText: "Import / Export" })
      .isVisible();
    if (importBtn) {
      break;
    }
    await page.reload();
    await page.waitForLoadState("networkidle");
    retryCount--;
  }
});
