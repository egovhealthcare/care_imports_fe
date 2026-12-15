import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * Check whether the inline master dataset card is shown on the upload screen.
 * It only appears when the build points at a master data repo
 * (REACT_MASTER_DATA_REPO) that has files for this import.
 */
export async function isMasterDataAvailable(page: Page): Promise<boolean> {
  return page
    .getByText(/from dataset/i)
    .first()
    .waitFor({ timeout: 15_000 })
    .then(
      () => true,
      () => false,
    );
}

/**
 * Wait for the inline master dataset card (it lists the repo's files).
 */
export async function openMasterDataSelector(page: Page) {
  await expect(page.getByText(/from dataset/i).first()).toBeVisible({
    timeout: 15_000,
  });
}

/**
 * In the MasterDataFileSelector (single-select), click the first available file.
 * The selector fetches the CSV and transitions to the import flow.
 */
export async function selectFirstMasterFile(page: Page) {
  // Each file is rendered as a button with a FileText icon — click the first one
  const fileButtons = page
    .locator("button", { has: page.locator("svg") })
    .filter({
      hasText: /\.csv\b/,
    });
  await fileButtons.first().click();
}

/**
 * In the MasterDataFileSelector (multi-select, e.g. OD with selectCount=2),
 * select the first N files then click Continue.
 */
export async function selectMasterFiles(page: Page, count: number) {
  const fileButtons = page
    .locator("button", { has: page.locator("svg") })
    .filter({
      hasText: /\.csv\b/,
    });
  for (let i = 0; i < count; i++) {
    await fileButtons.nth(i).click();
  }
  await page
    .getByRole("button", { name: new RegExp(`continue with ${count}`, "i") })
    .click();
}
