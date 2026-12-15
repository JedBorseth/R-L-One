import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newCustomer, rpc } from "./quotes-helpers.ts";

/*
 * These run against `alchemy dev`, which has no Neon Realtime, so they cover the fallback: the
 * browser asks every ten seconds whether anything changed (docs/live-updates.md). On staging
 * the same tests pass over the live connection.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

const CATCH_UP = { timeout: 30_000 };

/** Marks the page, so a reload (which would also show the change) fails the test. */
const markLoaded = (page: Page) =>
  page.evaluate(() => {
    (window as { zzStillHere?: boolean }).zzStillHere = true;
  });
const stillHere = (page: Page) =>
  page.evaluate(() => (window as { zzStillHere?: boolean }).zzStillHere === true);

test("a screen shows what somebody else changed, without a reload", async ({ page, request }) => {
  const customer = await newCustomer(request);
  await page.goto(`/customers/${customer.code}`);
  await expect(page.getByRole("heading", { level: 1, name: customer.name })).toBeVisible();
  await markLoaded(page);

  const name = `${customer.name} renamed`;
  await rpc(request, "updateCustomer", { code: customer.code, name });

  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible(CATCH_UP);
  expect(await stillHere(page)).toBe(true);
});

test("somebody else's change to a record never throws away what is being typed", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const draft = {
    kind: "customer",
    name: `ZZ live ${customer.code}`,
    effectiveDate: "2034-01-15",
    defaultPct: 4,
    customers: [{ customerCode: customer.code, pct: 4, reason: "" }],
  };
  const increase = await rpc<{ id: number }>(request, "savePriceIncrease", draft);
  await page.goto(`/price-increases/${increase.id}`);
  const name = page.getByLabel("Name", { exact: true });
  await expect(name).toHaveValue(draft.name, { timeout: 15_000 });
  await name.fill(`${draft.name}, half typed`);

  await rpc(request, "savePriceIncrease", { ...draft, id: increase.id, notes: "ZZ theirs" });
  // Longer than the browser takes to hear of it.
  await page.waitForTimeout(14_000);
  await expect(name).toHaveValue(`${draft.name}, half typed`);

  // Put back as it was, nothing is at stake and their change comes in.
  await name.fill(draft.name);
  await expect(
    page.getByText("ZZ theirs").or(page.locator("textarea", { hasText: "ZZ theirs" })),
  ).toBeVisible(CATCH_UP);
  await rpc(request, "deletePriceIncrease", { id: increase.id });
});
