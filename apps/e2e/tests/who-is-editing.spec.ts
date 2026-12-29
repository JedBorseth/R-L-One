import { expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { newCustomer } from "./quotes-helpers.ts";

/*
 * "… is editing…" (docs/live-updates.md, "Who else is editing"). Without Neon Realtime a
 * browser asks every ten seconds whether anyone started or stopped.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

const HEARD = { timeout: 30_000 };

/** The label in the page's header, and the one over an open dialog: the last is on top. */
const label = (page: Page) => page.locator('[data-slot="editing-label"]').last();

const openEdit = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: `Edit ${name}` });
  await expect(sheet).toBeVisible();
  return sheet;
};

test("shows who else is editing a record until they stop", async ({ page, browser, request }) => {
  const customer = await newCustomer(request);
  const path = `/customers/${customer.code}`;
  const sales = await pageAs(browser, ["sales"]);
  for (const each of [page, sales]) {
    await each.goto(path);
    await expect(each.getByRole("heading", { level: 1, name: customer.name })).toBeVisible();
  }

  // Looking, or opening the form without changing anything, is not editing.
  const theirs = await openEdit(sales, customer.name);
  await page.waitForTimeout(12_000);
  await expect(label(page)).toHaveCount(0);

  await theirs.getByLabel("City").fill("Zedton");
  await expect(label(page)).toHaveText("zz-e2e-sales is editing…", HEARD);
  await expect(label(sales)).toHaveCount(0);

  // It stays in sight over a form of one's own, and each sees the other.
  const ours = await openEdit(page, customer.name);
  await expect(page.locator('[data-slot="editing-label"]')).toHaveCount(2);
  await expect(label(page)).toBeInViewport();
  await ours.getByLabel("City").fill("Zedville");
  await expect(label(sales)).toContainText("is editing…", HEARD);

  await theirs.getByRole("button", { name: "Save" }).click();
  await expect(theirs).toBeHidden();
  await expect(label(page)).toHaveCount(0, HEARD);

  // Leaving the site altogether with a change unsaved ends it as well.
  await (await openEdit(sales, customer.name)).getByLabel("City").fill("Zedham");
  await expect(label(page)).toBeVisible(HEARD);
  await sales.goto("about:blank");
  await expect(label(page)).toHaveCount(0, HEARD);
  await sales.context().close();
});
