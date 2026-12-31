import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { openCommandMenu } from "./command-menu.ts";
import { rpc, testCode } from "./print-helpers.ts";

/**
 * A tab left open across a deploy (docs/ci.md, "What browsers download after a deploy"): the
 * files of the old build that it hasn't loaded yet are gone.
 */

// The dev server serves source files, so it has none of this.
test.skip(Boolean(process.env.E2E_DEV_SERVER), "needs the built website");
// The service worker fetches files itself, where `page.route` can't see them.
test.use({ storageState: STAFF_STATE, serviceWorkers: "block" });

/**
 * From now on no script loads that the page doesn't have already, until it reloads; the ones
 * `forGood` names stay missing after that too. Returns how often the page has reloaded.
 */
async function deployOver(page: Page, forGood?: RegExp) {
  let reloads = 0;
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) reloads += 1;
  });
  await page.route(/\/assets\/[^/]+\.js$/, async (route) => {
    if (reloads > 0 && !forGood?.test(route.request().url())) return route.continue();
    await route.fulfill({ status: 404, contentType: "text/html", body: "Not found" });
  });
  return () => reloads;
}

async function newSupplier(page: Page) {
  const { menu, input } = await openCommandMenu(page);
  await input.fill("New supplier");
  await menu.getByRole("option", { name: "New supplier", exact: true }).click();
}

test("a screen the old build no longer has opens after one reload", async ({ page }) => {
  await page.goto("/customers");
  await expect(page.getByRole("heading", { name: "Customers", level: 1 })).toBeVisible();
  // The menu loads once the browser is idle, and with it the page has all it needs.
  const { input } = await openCommandMenu(page);
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();

  const reloads = await deployOver(page);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Delivery schedule" })
    .click();
  await expect(page.getByRole("heading", { name: "Delivery schedule", level: 1 })).toBeVisible();
  await expect.poll(reloads).toBe(1);
  await expect(page).toHaveURL(/\/trips\/schedule$/);
});

test("a form the old build no longer has reloads the page once, then says so", async ({ page }) => {
  await page.goto("/customers");
  const { input } = await openCommandMenu(page);
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();

  const reloads = await deployOver(page, /\/supplier-form-/);
  const reloaded = page.waitForEvent("load");
  await newSupplier(page);
  // The new page, not only the request for it: the old one still takes clicks until it comes.
  await reloaded;
  expect(reloads()).toBe(1);
  await expect(page).toHaveURL(/\/customers$/);

  // Still missing: it says so instead of reloading again and again.
  await newSupplier(page);
  await expect(page.getByText("That part of RL One didn't load")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Customers", level: 1 })).toBeVisible();
  expect(reloads()).toBe(1);
});

test("typed work stays when a form over it is missing", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Stale ${code}` });
  await page.goto(`/orders/new?customer=${code}`);
  const instructions = page.getByLabel("Special instructions");
  await expect(instructions).toBeVisible();
  const { input } = await openCommandMenu(page);
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await instructions.fill("ZZ typed, not saved");

  const reloads = await deployOver(page);
  await newSupplier(page);
  await expect(page.getByText("RL One was updated while this page was open")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  await expect(instructions).toHaveValue("ZZ typed, not saved");
  expect(reloads()).toBe(0);
});
