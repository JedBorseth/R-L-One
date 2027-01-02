import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { newCustomer } from "./quotes-helpers.ts";

test.describe.configure({ timeout: 90_000 });

const CATCH_UP = { timeout: 30_000 };

/** Marks the page, so a reload (which would also show the change) fails the test. */
const markLoaded = (page: Page) =>
  page.evaluate(() => {
    (window as { zzStillHere?: boolean }).zzStillHere = true;
  });
const stillHere = (page: Page) =>
  page.evaluate(() => (window as { zzStillHere?: boolean }).zzStillHere === true);

test("a screen shows what somebody else changed, without a reload", async ({ page, rpc }) => {
  const customer = await newCustomer(rpc);
  await page.goto(`/customers/${customer.code}`);
  await expect(page.getByRole("heading", { level: 1, name: customer.name })).toBeVisible();
  await markLoaded(page);

  const name = `${customer.name} renamed`;
  await rpc.updateCustomer({ code: customer.code, name });

  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible(CATCH_UP);
  expect(await stillHere(page)).toBe(true);
});

test("somebody else's change to a record never throws away what is being typed", async ({
  page,
  rpc,
}) => {
  const customer = await newCustomer(rpc);
  const draft = {
    kind: "customer",
    name: `ZZ live ${customer.code}`,
    effectiveDate: "2034-01-15",
    defaultPct: 4,
    customers: [{ customerCode: customer.code, pct: 4, reason: "" }],
  };
  const increase = await rpc.savePriceIncrease(draft);
  await page.goto(`/price-increases/${increase.id}`);
  const name = page.getByLabel("Name", { exact: true });
  await expect(name).toHaveValue(draft.name);
  await name.fill(`${draft.name}, half typed`);

  await rpc.savePriceIncrease({ ...draft, id: increase.id, notes: "ZZ theirs" });
  // Longer than the browser takes to hear of it.
  await page.waitForTimeout(14_000);
  await expect(name).toHaveValue(`${draft.name}, half typed`);

  // Put back as it was, nothing is at stake and their change comes in.
  await name.fill(draft.name);
  await expect(
    page.getByText("ZZ theirs").or(page.locator("textarea", { hasText: "ZZ theirs" })),
  ).toBeVisible(CATCH_UP);
  await rpc.deletePriceIncrease({ id: increase.id });
});
