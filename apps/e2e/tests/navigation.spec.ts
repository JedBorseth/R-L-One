import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** Every screen in the sidebar (apps/web/src/lib/navigation.ts) with its page heading. */
const screens: ReadonlyArray<readonly [path: string, heading: string]> = [
  ["/", "Dashboard"],
  ["/progress", "Progress vs OrderlineBOX"],
  ["/customers", "Customers"],
  ["/crm", "CRM tasks"],
  ["/specs", "Specifications"],
  ["/specs/by-size", "Search specs by size"],
  ["/samples", "Samples"],
  ["/prices", "Customer prices"],
  ["/orders", "Sales orders"],
  ["/order-lines", "Order lines"],
  ["/jobs", "Works orders"],
  ["/schedule", "Machine schedule"],
  ["/bookings", "Production bookings"],
  ["/suppliers", "Suppliers"],
  ["/purchase-orders", "Purchase orders"],
  ["/po-lines", "PO order book"],
  ["/goods-in", "Goods received"],
  ["/stock", "Parts and stock"],
  ["/stock/pallets", "Pallets"],
  ["/stock/movements", "Stock audit"],
  ["/stock/valuation", "Valuation and minimums"],
  ["/despatch", "Delivery requirements"],
  ["/despatches", "Despatch notes"],
  ["/invoices", "Invoices and credits"],
  ["/setup/codes", "Code tables"],
  ["/setup/sequences", "Document numbers"],
  ["/setup/flutes", "Flutes"],
  ["/setup/styles", "Styles"],
  ["/setup/materials", "Board grades"],
  ["/setup/machines", "Machines"],
  ["/setup/calendar", "Production calendar"],
];

for (const [path, heading] of screens) {
  test(`${path} loads without errors`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    // Queries run in the browser: wait for every placeholder to resolve, then no RPC failed.
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
}

test("the sidebar reaches a screen", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Works orders" })
    .click();
  await expect(page).toHaveURL(/\/jobs$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Works orders");
});
