import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** The RPC endpoint, which the browser calls as `/rpc` or `/rpc/` depending on the server. */
const RPC = /\/rpc\/?(\?.*)?$/;

/**
 * Every screen in the sidebar (apps/web/src/components/app/nav.ts) with its page heading,
 * plus the old URLs that now redirect.
 */
const screens: ReadonlyArray<readonly [path: string, heading: string | RegExp]> = [
  ["/", /^Good (morning|afternoon|evening)/],
  ["/connect-claude", "Connect Claude"],
  ["/customers", "Customers"],
  ["/crm", "CRM tasks"],
  ["/quote-requests", "Quote requests"],
  ["/quotes", "Quotes"],
  ["/specs", "Items"],
  ["/specs/by-size", "Search items by size"],
  ["/specs/recost", "Recost items"],
  ["/samples", "Samples"],
  ["/design-requests", "Design requests"],
  ["/prices", "Customer prices"],
  ["/price-increases", "Price increases"],
  ["/orders", "Sales orders"],
  ["/order-lines", "Order schedule"],
  ["/customer-requests", "Customer requests"],
  ["/production", "Production"],
  ["/planning", "Planning"],
  ["/planning/morning", /^Daily tasks /],
  ["/planning/work-to", /^Work-to list /],
  ["/floor", "Shop floor"],
  ["/floor-problems", "Shop floor problems"],
  ["/bookings", "Production bookings"],
  ["/tooling/dies", "Dies"],
  ["/tooling/plates", "Printing plates"],
  ["/to-order/not-sent", "POs not sent"],
  ["/to-order/empty-pallets", "Pallets to order"],
  ["/suppliers", "Suppliers"],
  ["/purchasing", "Purchase orders"],
  ["/board-to-order", "Board to order"],
  ["/po-lines", "PO order book"],
  ["/collection-schedule", "Collection schedule"],
  ["/purchasing/chase", "PO chase list"],
  ["/purchasing/board-orders", "Print board orders"],
  ["/purchasing/print", /^(Print board orders|\d+ orders? to print)$/],
  ["/purchasing/supplier-requests", "Supplier quote requests"],
  ["/purchasing/delete-board-orders", "Delete board orders"],
  ["/goods-in", "Goods received"],
  ["/supplier-invoices", "Supplier invoices"],
  ["/stock", "Inventory"],
  ["/stock/pallets", "Finished stock"],
  ["/stock/empty-pallets", "Empty pallets"],
  ["/stock/locations", "Inventory by location"],
  ["/stock/movements", "Inventory audit"],
  ["/stock/valuation", "Valuation and minimums"],
  ["/stock/stocktakes", "Stocktakes"],
  ["/reports/material-stock", "Material stock list"],
  ["/reports/material-stock-valuation", "Material stock valuation"],
  ["/reports/finished-stock-valuation", "Finished parts stock valuation"],
  ["/reports/minimum-stock", "Minimum stock list"],
  ["/reports/finished-stock-cover", "Finished stock cover"],
  ["/reports/customer-stock-status", "Customer stock status"],
  ["/reports/customer-stock-retention", "Customer stock retention"],
  ["/despatch", "Shipping"],
  ["/despatches", "BOLs"],
  ["/invoices", "Invoices"],
  ["/finance/calendar", "Accounting periods"],
  ["/finance/export", "Invoice export"],
  ["/finance/sales-tax", "Sales tax"],
  ["/finance/credit-overrides", "Credit overrides"],
  ["/finance/pallets", "Customer pallets"],
  ["/reports/production", "Production report"],
  ["/reports/production-efficiency", "Production efficiency"],
  ["/reports/production-valuation", "Production valuation"],
  ["/reports/job-profit", "Gross profit by job"],
  ["/reports/sales-by-rep", "Sales by rep"],
  ["/reports/redo-cost", "Redo cost"],
  ["/reports/on-time-shipping", "On-time shipping"],
  ["/reports/downtime", "Downtime"],
  ["/reports/oee", "OEE by machine"],
  ["/reports/waste", "Waste"],
  ["/reports/outstanding-orders", "Outstanding orders"],
  ["/reports/outstanding-orders-by-customer", "Outstanding orders by customer"],
  ["/reports/orders-due", "Orders due"],
  ["/reports/outstanding-purchase-orders", "Outstanding purchase orders"],
  ["/reports/purchase-orders-by-supplier", "Purchase orders by supplier"],
  ["/reports/exports", "Exports"],
  ["/reports/supplier-price-differences", "Supplier price differences"],
  ["/reports/landed-costs", "Landed costs"],
  ["/reports/unallocated-purchase-receipts", "Unmatched receipts and supplier invoices"],
  ["/reports/supplier-returns", "Supplier returns"],
  ["/setup/codes", "Code tables"],
  ["/setup/company", "Company"],
  ["/setup/sequences", "Document numbers"],
  ["/setup/flutes", "Flutes"],
  ["/setup/styles", "Styles"],
  ["/setup/materials", "Board grades"],
  ["/setup/board-prices", "Board prices"],
  ["/setup/supplier-prices", "Supplier price changes"],
  ["/setup/sheet-limits", "Supplier sheet limits"],
  ["/setup/quoting-rates", "Quoting rates"],
  ["/setup/machines", "Machines"],
  ["/setup/calendar", "Production calendar"],
  ["/setup/users", "Users and roles"],
  ["/setup/alerts", "Staff alerts"],
];

/** Pages that moved: the old address lands on the new one. */
const moved: ReadonlyArray<readonly [from: string, to: RegExp]> = [
  ["/jobs", /\/production$/],
  ["/schedule", /\/planning$/],
  ["/production?view=schedule", /\/planning$/],
  ["/purchase-orders", /\/purchasing$/],
];

/**
 * Screens per test. Playwright splits the suite across CI shards by test count, so one test
 * per screen put dozens of three-second tests in one shard and left the others to the long
 * ones. Each screen is still its own step in the report.
 */
const SCREENS_PER_TEST = 10;

for (let start = 0; start < screens.length; start += SCREENS_PER_TEST) {
  const group = screens.slice(start, start + SCREENS_PER_TEST);
  test(`${group[0]?.[0]} and the next ${group.length - 1} screens load without errors`, async ({
    page,
  }) => {
    // A cold dev server compiles each page on its first visit.
    test.setTimeout(group.length * 20_000);
    for (const [path, heading] of group) {
      await test.step(path, async () => {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
        // Queries run in the browser: wait for every placeholder to resolve, then no RPC failed.
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
        await expect(page.getByRole("alert")).toHaveCount(0);
      });
    }
  });
}

/** Addresses as a person types them: a bare number, or a date that isn't one. */
const typedAddresses: ReadonlyArray<string> = [
  "/bookings?job=10239",
  "/order-lines?customer=123",
  "/supplier-invoices?q=123",
  "/reports/waste?from=2026",
  "/reports/waste?from=2026-02-31",
  "/trips/list?from=soon",
  "/orders?rep=5&view=junk",
  "/invoices?from=1&view=3",
];

test("an address typed by hand opens its page", async ({ page }) => {
  // A cold dev server compiles each page on its first visit.
  test.setTimeout(typedAddresses.length * 20_000);
  for (const address of typedAddresses) {
    await test.step(address, async () => {
      await page.goto(address);
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByText(/Something went wrong|Couldn't load/)).toHaveCount(0);
    });
  }
  await page.goto("/bookings?job=10239");
  await expect(page.getByLabel("Job no.")).toHaveValue("10239");
});

test("old addresses redirect to their new pages", async ({ page }) => {
  for (const [from, to] of moved) {
    await test.step(from, async () => {
      await page.goto(from);
      await expect(page).toHaveURL(to);
    });
  }
});

test("a sidebar sub-group starts folded, shows the open screen and stays open", async ({
  page,
}) => {
  await page.goto("/reports/waste");
  const nav = page.getByRole("navigation", { name: "Main" });
  const group = nav.getByRole("button", { name: "Production reports" });
  const downtime = nav.getByRole("link", { name: "Downtime" });
  await expect(group).toHaveAttribute("aria-expanded", "false");
  // Folded, it still shows the screen you are on.
  await expect(nav.getByRole("link", { name: "Waste" })).toBeVisible();
  await expect(downtime).toBeHidden();
  // The sidebar is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    if ((await group.getAttribute("aria-expanded")) !== "true") await group.click();
    await expect(group).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
  }).toPass();
  await downtime.click();
  await expect(page).toHaveURL(/\/reports\/downtime$/);

  await page.reload();
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByRole("link", { name: "OEE by machine" })).toBeVisible();
});

test("screens that are tabs of a page open from it, and the sidebar lists only the page", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const nav = page.getByRole("navigation", { name: "Main" });
  const pages = [
    ["/specs", "Items", "By size", "Search items by size"],
    ["/po-lines", "PO order book", "Chase list", "PO chase list"],
    ["/stock/pallets", "Finished stock", "By location", "Inventory by location"],
    ["/stock/pallets", "Finished stock", "Customer locations", "Customer location inventory"],
  ] as const;
  for (const [path, title, tab, heading] of pages) {
    await test.step(tab, async () => {
      await page.goto(path);
      const tabs = page.getByRole("navigation", { name: title, exact: true });
      await tabs.getByRole("link", { name: tab, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
      await expect(tabs.getByRole("link", { name: tab, exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(nav.getByRole("link", { name: title, exact: true })).toBeVisible();
      await expect(nav.getByRole("link", { name: heading, exact: true })).toHaveCount(0);
    });
  }
  const buttons = [
    ["/stock", "Valuation and minimums"],
    ["/purchasing/board-orders", "Delete board orders"],
  ] as const;
  for (const [path, name] of buttons) {
    await test.step(name, async () => {
      await page.goto(path);
      await page.locator("main").getByRole("link", { name, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(0);
    });
  }
});

test("one button folds every sidebar section and sub-group, then opens them all", async ({
  page,
}) => {
  await page.goto("/reports/waste");
  const nav = page.getByRole("navigation", { name: "Main" });
  const section = (name: string) => nav.getByRole("button", { name, exact: true });
  const group = section("Production reports");
  // The sidebar is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    if ((await group.getAttribute("aria-expanded")) !== "true") await group.click();
    await expect(group).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
  }).toPass();

  await page.getByRole("button", { name: "Collapse all sections" }).click();
  for (const name of ["Sales", "Production", "Reports"]) {
    await expect(section(name)).toHaveAttribute("aria-expanded", "false");
  }
  // The screen you are on stays in sight; the rest of its sub-group folds away.
  await expect(nav.getByRole("link", { name: "Waste" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Downtime" })).toBeHidden();
  await expect(nav.getByRole("link", { name: "Sales orders" })).toBeHidden();
  // Overview never folds.
  await expect(nav.getByRole("link", { name: "Dashboard", exact: true })).toBeVisible();

  // Remembered, like folding one section.
  await page.reload();
  await expect(section("Sales")).toHaveAttribute("aria-expanded", "false");
  const expandAll = page.getByRole("button", { name: "Expand all sections" });
  await expect(async () => {
    if (await expandAll.isVisible()) await expandAll.click();
    await expect(section("Setup")).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
  }).toPass();
  await expect(section("Sales")).toHaveAttribute("aria-expanded", "true");
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByRole("link", { name: "Downtime" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Collapse all sections" })).toBeVisible();
});

test("on the icon strip, a sidebar sub-group's icon lists its screens", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  const sidebar = page.locator('[data-slot="sidebar"][data-state]').first();
  // The sidebar is server-rendered: retry until the shortcut lands after hydration.
  await expect(async () => {
    if ((await sidebar.getAttribute("data-state")) !== "collapsed") {
      await page.keyboard.press("ControlOrMeta+b");
    }
    await expect(sidebar).toHaveAttribute("data-state", "collapsed", { timeout: 1000 });
  }).toPass();
  // Nothing folds on the strip, so neither does the button that folds everything.
  await expect(page.getByRole("button", { name: "Collapse all sections" })).toBeHidden();
  await nav.getByRole("button", { name: "Inventory reports" }).click();
  await page.getByRole("menuitem", { name: "Minimum stock list" }).click();
  await expect(page).toHaveURL(/\/reports\/minimum-stock$/);
});

test("a sidebar group folds, keeps the open screen in view and stays folded", async ({ page }) => {
  await page.goto("/stock/pallets");
  const nav = page.getByRole("navigation", { name: "Main" });
  const stock = nav.getByRole("button", { name: "Inventory", exact: true });
  const stocktakes = nav.getByRole("link", { name: "Stocktakes" });
  await expect(stocktakes).toBeVisible();
  // The sidebar is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    if ((await stock.getAttribute("aria-expanded")) !== "false") await stock.click();
    await expect(stock).toHaveAttribute("aria-expanded", "false", { timeout: 1000 });
  }).toPass();
  await expect(stocktakes).toBeHidden();
  await expect(nav.getByRole("link", { name: "Finished stock", exact: true })).toBeVisible();

  await page.reload();
  await expect(nav.getByRole("link", { name: "Suppliers" })).toBeVisible();
  await expect(stock).toHaveAttribute("aria-expanded", "false");
  await expect(stocktakes).toBeHidden();
});

test("long sidebar names show in full, on one line where they fit", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  const collapseAll = page.getByRole("button", { name: "Collapse all sections" });
  const expandAll = page.getByRole("button", { name: "Expand all sections" });
  // The sidebar is server-rendered: retry until the clicks land after hydration.
  await expect(async () => {
    if (await collapseAll.isVisible()) await collapseAll.click();
    await expandAll.click({ timeout: 1000 });
    await expect(collapseAll).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(
    nav.getByRole("link", { name: "Unmatched receipts and supplier invoices" }),
  ).toBeVisible();

  // No name is cut off with dots or clipped by its row, however long.
  const cutOff = await nav
    .locator('[data-sidebar="menu-button"] > span, [data-sidebar="menu-sub-button"] > span')
    .evaluateAll((labels) =>
      labels
        .filter((label) => {
          const row = label.parentElement;
          return (
            row !== null &&
            (label.scrollWidth > label.clientWidth + 1 ||
              label.getBoundingClientRect().bottom > row.getBoundingClientRect().bottom + 1)
          );
        })
        .map((label) => label.textContent),
    );
  expect(cutOff).toEqual([]);

  // The names that were cut off or squeezed fit on one line, in a row of the usual height.
  const height = async (name: string, role: "link" | "button") =>
    (await nav.getByRole(role, { name, exact: true }).boundingBox())?.height;
  // The usual height: 32px, or 28px in compact view.
  const usual = (await height("Dashboard", "link")) ?? 0;
  expect(usual).toBeGreaterThanOrEqual(28);
  for (const name of ["Expected deliveries", "Supplier quote requests"]) {
    expect(await height(name, "link")).toBeCloseTo(usual, 0);
  }
  expect(await height("Company and access", "button")).toBeCloseTo(usual, 0);
  // A name too long for one line wraps, and its row grows to hold both lines.
  expect(await height("Unmatched receipts and supplier invoices", "link")).toBeGreaterThan(
    usual + 8,
  );
});

test("a sidebar screen pins next to the dashboard and stays pinned", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  const links = nav.getByRole("link");
  const suppliers = nav
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: "Suppliers", exact: true }) });
  /** Presses `from` (shown on hover) until it turns into `to`. */
  const press = async (from: string, to: string) => {
    // Exact: "Pin" is also part of "Unpin".
    const button = suppliers.getByRole("button", { name: from, exact: true });
    // The sidebar is server-rendered: retry until the click lands after hydration.
    await expect(async () => {
      if (await button.isVisible()) {
        await suppliers.hover();
        await button.click();
      }
      await expect(suppliers.getByRole("button", { name: to, exact: true })).toBeVisible({
        timeout: 1000,
      });
    }).toPass();
  };

  await press("Pin", "Unpin");
  // Straight after the dashboard, and out of its own group.
  await expect(links.nth(0)).toHaveAccessibleName("Dashboard");
  await expect(links.nth(1)).toHaveAccessibleName("Suppliers");
  await expect(nav.getByRole("link", { name: "Suppliers" })).toHaveCount(1);

  await page.reload();
  await expect(links.nth(1)).toHaveAccessibleName("Suppliers");
  await press("Unpin", "Pin");
  await expect(links.nth(1)).not.toHaveAccessibleName("Suppliers");
  await expect(nav.getByRole("link", { name: "Suppliers" })).toHaveCount(1);
});

test("navigates immediately to skeletons without waiting on auth or RPCs", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Recent orders" })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  const serverFnRequests: Array<string> = [];
  page.on("request", (req) => {
    if (req.url().includes("/_serverFn/")) serverFnRequests.push(req.url());
  });

  // Hold /rpc responses until we confirm the destination route & skeleton rendered.
  let releaseRpc: (() => void) | undefined;
  const rpcGate = new Promise<void>((resolve) => {
    releaseRpc = resolve;
  });
  let heldRpc = 0;
  await page.route(RPC, async (route) => {
    heldRpc++;
    await rpcGate;
    await route.continue();
  });

  // Suppliers: nothing on the dashboard loads its list, so it has to wait for /rpc.
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Suppliers" }).click();

  // Route, heading and skeleton appear while /rpc is still blocked, with no auth server roundtrip.
  await expect(page).toHaveURL(/\/suppliers$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Suppliers");
  await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
  expect(serverFnRequests).toEqual([]);
  // The gate really held the page's query (else the skeleton above was a race).
  // It is sent just after the skeleton is drawn, so it may take a moment to get here.
  await expect.poll(() => heldRpc).toBeGreaterThan(0);

  // Release /rpc and confirm the data resolves cleanly.
  releaseRpc?.();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(
    page.getByRole("table").or(page.getByText("No suppliers yet")).first(),
  ).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });

  // Customers shows at once: the dashboard already loaded the same customer list.
  await nav.getByRole("link", { name: "Customers" }).click();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  // Navigating back reuses the cached query immediately, whatever /rpc is doing.
  let releaseRevisitRpc: (() => void) | undefined;
  const revisitGate = new Promise<void>((resolve) => {
    releaseRevisitRpc = resolve;
  });
  await page.route(RPC, async (route) => {
    await revisitGate;
    await route.continue();
  });

  await nav.getByRole("link", { name: "Suppliers" }).click();
  await expect(page).toHaveURL(/\/suppliers$/);
  await expect(
    page.getByRole("table").or(page.getByText("No suppliers yet")).first(),
  ).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  expect(serverFnRequests).toEqual([]);

  releaseRevisitRpc?.();
  await page.unrouteAll({ behavior: "wait" });
});
