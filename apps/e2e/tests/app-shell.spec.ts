import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** A ZZ customer with an approved spec and an order on it. */
async function newOrder(request: Parameters<typeof rpc>[0]) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Shell ${code}` });
  const spec = await rpc<{ specNo: number }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ shell shipper",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, priceEach: 0.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 0.5,
    dueOn: businessDaysFromToday(15),
  });
  return created.order.orderNo;
}

test("an unknown address shows the not-found page inside the app", async ({ page }) => {
  await page.goto("/ordrs/123");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
  await expect(page.getByText("/ordrs/123")).toBeVisible();
  // The sidebar and header are still there, so there is a way on.
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "breadcrumb" })).toContainText(
    "Page not found",
  );
  await expect(page).toHaveTitle("Page not found · RL One");
  await page.getByRole("link", { name: "Go to the dashboard" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("a malformed stocktake id says the stocktake doesn't exist", async ({ page }) => {
  await page.goto("/stock/stocktakes/abc");
  await expect(page.getByText("Stocktake abc doesn't exist")).toBeVisible();
  await page.getByRole("link", { name: "All stocktakes" }).click();
  await expect(page).toHaveURL(/\/stock\/stocktakes$/);
});

test("a malformed supplier code says the supplier doesn't exist", async ({ page }) => {
  await page.goto("/suppliers/AB-1");
  await expect(page.getByText("Supplier AB-1 doesn't exist")).toBeVisible();
  await expect(page.getByRole("link", { name: "All suppliers" })).toBeVisible();
});

test("breadcrumbs and tab titles name the list, the record and the sub-page", async ({
  page,
  request,
}) => {
  const orderNo = await newOrder(request);
  const crumbs = page.getByRole("navigation", { name: "breadcrumb" });

  await page.goto("/orders");
  await expect(page).toHaveTitle("Sales orders · RL One");

  await page.goto(`/orders/${orderNo}`);
  await expect(page).toHaveTitle(`Order ${orderNo} · Sales orders · RL One`);

  await page.goto(`/orders/${orderNo}/acknowledgement`);
  await expect(page).toHaveTitle(`Acknowledgement · Order ${orderNo} · Sales orders · RL One`);
  await expect(crumbs).toContainText("Acknowledgement");
  await crumbs.getByRole("link", { name: `Order ${orderNo}` }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));

  await page.goto("/quotes/new");
  await expect(crumbs).toContainText("New quote");
  await expect(page).toHaveTitle("New quote · Quotes · RL One");
});

test("the command menu jumps to an order by its number", async ({ page, request }) => {
  const orderNo = await newOrder(request);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Recent orders" })).toBeVisible();
  // The shell is server-rendered: retry until the shortcut lands after hydration.
  const input = page.getByPlaceholder(/type a number/);
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible({ timeout: 1000 });
  }).toPass();
  await input.fill(String(orderNo));
  await page.getByRole("option", { name: `Order ${orderNo}`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(
    page.getByRole("heading", { level: 1, name: new RegExp(String(orderNo)) }),
  ).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the sidebar closes once a screen is picked", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(async () => {
      await page.locator('[data-sidebar="trigger"]').click();
      await expect(nav).toBeVisible({ timeout: 1000 });
    }).toPass();
    await nav.getByRole("link", { name: "Stocktakes" }).click();
    await expect(page).toHaveURL(/\/stock\/stocktakes$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Stocktakes");
    await expect(nav).toBeHidden();
  });
});
