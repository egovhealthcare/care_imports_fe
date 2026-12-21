import { expect, type Page } from "@playwright/test";
import { getFacility } from "../utils/facility";

export type ImportTab =
  | "users"
  | "link-users"
  | "departments"
  | "locations"
  | "charge-item-definition"
  | "product-knowledge"
  | "product"
  | "observation-definition"
  | "activity-definition"
  | "valuesets"
  | "specimen-definitions";

/**
 * Navigate to an import tab and select a facility if required.
 * Users and ValueSets don't require a facility.
 */
export async function goToImport(
  page: Page,
  tab: ImportTab,
  options?: { facilityName?: string; disableFacilitySelect?: boolean },
) {
  await page.goto(`/admin/data/import/${tab}`);

  // Wait for the plug (or care_fe's 404) to render. networkidle never settles on
  // some loads because care_fe keeps polling, which stalls tests until timeout.
  const plug = page.locator(".care-imports-scope").first();
  const notFound = page.getByRole("heading", { name: "Page Not Found" });
  for (let attempt = 0; attempt < 5; attempt++) {
    await plug.or(notFound).first().waitFor({ timeout: 20_000 });
    if (await plug.isVisible()) break;
    await page.reload();
  }
  // Let the post-load re-render settle (it swaps the file input); capped because
  // care_fe's polling means networkidle sometimes never comes.
  await page
    .waitForLoadState("networkidle", { timeout: 5_000 })
    .catch(() => {});

  // Most tabs require a facility selection — select the first one if not specified
  const noFacilityTabs: ImportTab[] = ["users", "valuesets"];
  if (!noFacilityTabs.includes(tab) && !options?.disableFacilitySelect) {
    if (!options?.facilityName) {
      const { name } = getFacility();
      options = { ...options, facilityName: name };
    }
    await selectFacility(page, options?.facilityName);
  }
}

/**
 * Select a facility from the facility dropdown.
 * If no facilityName is given, selects the first available facility.
 */
async function selectFacility(page: Page, facilityName?: string) {
  // FacilitySelector (#19) is a popover button, not a combobox.
  const trigger = page.getByRole("button", { name: "Select a facility" });
  // Only select if the dropdown exists and no facility is already selected
  const ready = await trigger
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (ready) {
    const search = page.getByPlaceholder("Search facilities...");
    // The plug can re-render just after load and close the popover, so retry the whole pick.
    await expect(async () => {
      if ((await trigger.getAttribute("aria-expanded")) !== "true")
        await trigger.click({ timeout: 2_000 });
      if (facilityName) {
        // Long list (100+ facilities); search so the option is rendered.
        await search.fill(facilityName, { timeout: 2_000 });
        await page
          .getByRole("option", { name: facilityName })
          .click({ timeout: 2_000 });
      } else {
        await page.getByRole("option").first().click({ timeout: 2_000 });
      }
      await expect(trigger).toBeHidden({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  }
}
