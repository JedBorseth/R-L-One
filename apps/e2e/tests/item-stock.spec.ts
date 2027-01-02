import type { Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { addStock, orderedItem } from "./records.ts";
import { openDialog, press } from "./screen.ts";

/**
 * The item page's Stock panel (the old system's stock and previous versions' stock on
 * Maintain Specifications), and bringing an old version's stock to a new one: offered when the
 * new version is approved (its Transfer Stock on saving a new version) and afterwards.
 */

/** An approved, ordered item with 500 free in stock on its first version. */
async function stockedItem(rpc: Rpc) {
  const breaks = [{ quantity: 1000, priceEach: 1.5 }];
  const { specNo, partId } = await orderedItem(rpc, "ZZ Item stock", { breaks });
  await addStock(rpc, partId, 500);
  return { specNo, next: `${specNo}.1` };
}

const panel = (page: Page, name: string) =>
  page.locator('[data-slot="panel"]', { has: page.getByRole("heading", { name, exact: true }) });

test("shows an item's stock and brings it to a new version when that is approved", async ({
  page,
  rpc,
}) => {
  const { specNo, next } = await stockedItem(rpc);

  await page.goto(`/specs/${specNo}`);
  const stock = panel(page, "Stock");
  const onHand = stock.getByTestId("item-stock");
  await expect(onHand).toHaveText("500");
  await expect(stock.getByRole("link", { name: "Pallets and history" })).toBeVisible();
  await expect(panel(page, "Versions")).toContainText("500 in stock");

  // A new version starts with none: the stock stays on the version it was made to.
  const raise = await openDialog(page, "New version", `New version of item ${specNo}`);
  await expect(raise).toContainText(`The 500 in stock stays on ${specNo}`);
  await raise.getByLabel("Reason").fill("ZZ new print");
  await press(raise, "Raise version");
  await expect(page.getByRole("heading", { name: next })).toBeVisible();
  await expect(onHand).toHaveText("0");
  await expect(stock).toContainText(`Stock can move to ${next} once it is approved.`);
  await expect(stock.getByRole("button", { name: /Move the stock/ })).toHaveCount(0);

  // Approving it offers to bring the stock across.
  const approve = await openDialog(page, "Approve", `Approve item ${next}?`, { exact: true });
  await approve
    .getByRole("checkbox", { name: `Move the 500 in stock on ${specNo} to ${next}` })
    .check();
  await press(approve, /^Approve( anyway)?$/);
  await expect(page.getByText(`Item ${next} is Approved`)).toBeVisible();
  await expect(onHand).toHaveText("500");
});

test("moves an older version's stock to the approved version from the Stock panel", async ({
  page,
  rpc,
}) => {
  const { specNo, next } = await stockedItem(rpc);
  await rpc.raiseSpecVersion({ specNo, versionReason: "ZZ new print" });
  await rpc.setSpecStatus({ specNo, versionNo: 2, status: "approved" });

  await page.goto(`/specs/${specNo}`);
  const stock = panel(page, "Stock");
  const onHand = stock.getByTestId("item-stock");
  await expect(onHand).toHaveText("0");
  await press(stock, `Move the stock of ${specNo} to ${next}`);
  const confirm = page.getByRole("alertdialog", { name: `Move 500 from ${specNo} to ${next}?` });
  await press(confirm, "Move stock");
  await expect(page.getByText(`500 moved from ${specNo} to ${next}`)).toBeVisible();
  await expect(onHand).toHaveText("500");
});
