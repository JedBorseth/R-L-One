import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Setup > QuickBooks (docs/quickbooks.md). The browser tests run without the Intuit app's
 * keys and never reach Intuit, so this covers the screen and the way back from Intuit's page.
 */
test("shows the QuickBooks connection and what came back from Intuit", async ({ page }) => {
  await page.goto("/setup/quickbooks");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("QuickBooks");
  // Without keys it says so; a checkout with keys in .env offers to connect.
  await expect(page.getByText(/^(Not set up|Not connected)$/)).toBeVisible();

  // Turning down the approval on Intuit's page brings the admin back here, told why.
  await page.goto("/quickbooks/callback?error=access_denied&state=zz");
  await expect(page).toHaveURL(/\/setup\/quickbooks\?error=/);
  await expect(page.getByRole("alert")).toContainText("the approval was cancelled");

  // An answer RL One didn't ask for is refused, never saved.
  await page.goto("/quickbooks/callback?code=zz-code&state=zz-not-ours&realmId=9130000000000001");
  await expect(page).toHaveURL(/\/setup\/quickbooks\?error=/);
  await expect(page.getByRole("alert")).toContainText(/isn't set up|expired/);
  await expect(page.getByText(/^(Not set up|Not connected)$/)).toBeVisible();
});
