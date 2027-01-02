import type { Page } from "@playwright/test";
import { openStock, stockBoard } from "./buying-records.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { closeWith, orderedItem } from "./records.ts";
import { choose, fillIn, openDialog, rowWith, shows } from "./screen.ts";
import { testCode } from "./test-codes.ts";

// The stock list loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/** A grade with a stock sheet and a custom sheet of it, both in stock: their part numbers. */
async function board(rpc: Rpc) {
  const grade = testCode("G");
  const { id } = await rpc.createMaterial({ grade, description: "ZZ e2e stock tabs board" });
  const sheet = await stockBoard(rpc, id, { quantity: 50 });
  const custom = await stockBoard(rpc, id, {
    deckle16ths: 800,
    chop16ths: 1200,
    isStockBoard: false,
    quantity: 50,
  });
  return { grade, sheet: sheet.partNo, custom: custom.partNo };
}

/**
 * A finished part with 130 made on its order's job for an order of 100: the job is completed
 * with the 30 over sent to stock, so 100 stay with the order and 30 are overrun.
 */
async function overrun(rpc: Rpc) {
  const { woNo, partId, partNo } = await orderedItem(rpc, "ZZ Overrun", { quantity: 100 });
  await rpc.adjustStock({
    partId,
    quantityDelta: 130,
    worksOrderNo: woNo,
    reasonText: "ZZ e2e made",
  });
  await rpc.completeWorksOrder({ woNo, leftover: "stock", reason: "ZZ e2e made without bookings" });
  return partNo;
}

const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });

/** The list's row of a part, searched for. */
async function findRow(page: Page, partNo: string) {
  await page.getByPlaceholder("Search parts…").fill(partNo);
  return rowWith(page, partNo);
}

/** What the list has on hand in a part's row, found by the column's heading. */
async function onHand(page: Page, partNo: string) {
  const table = page.getByRole("table").filter({ hasText: partNo });
  const headings = await table.getByRole("columnheader").allTextContents();
  const column = headings.findIndex((h) => h.trim() === "On hand");
  expect(column).toBeGreaterThan(-1);
  return rowWith(table, partNo).getByRole("cell").nth(column);
}

test("splits stock into the stock team's tabs, each a link", async ({ page, rpc }) => {
  const { grade, sheet, custom } = await board(rpc);
  const finished = await overrun(rpc);

  await openStock(page);
  await expect(page.getByRole("tablist", { name: "Type of stock" })).toBeVisible();

  // Board is on the list now: stock sheets and custom sheets apart.
  await tab(page, "Stock sheets").click();
  await expect(page).toHaveURL(/type=stockSheets/);
  await expect(await findRow(page, grade)).toHaveCount(1);
  await expect(rowWith(page, sheet)).toContainText("Stock sheets");
  await tab(page, "Custom sheets").click();
  await expect(page).toHaveURL(/type=customSheets/);
  // The search stays as the tab changes.
  await expect(rowWith(page, custom)).toHaveCount(1);
  await expect(rowWith(page, sheet)).toHaveCount(0);

  // A job's leftovers sent to stock are overrun; the order's own 100 stay with the customer's
  // product.
  await tab(page, "Finish customer's product").click();
  await expect(await findRow(page, finished)).toHaveCount(1);
  await expect(await onHand(page, finished)).toHaveText("100");
  await tab(page, "Overrun").click();
  await expect(page).toHaveURL(/type=overrun/);
  const over = rowWith(page, finished);
  await expect(over).toHaveCount(1);
  await expect(await onHand(page, finished)).toHaveText("30");
  await over.click();
  await shows(page.getByRole("dialog", { name: finished }), "30 overrun");
  await page.keyboard.press("Escape");

  // Trim is board offcuts, added like a sheet size and listed under Trim.
  const form = await openDialog(page, "New part", "New part");
  await form.getByRole("radio", { name: "Trim (offcut)" }).click();
  await choose(form, "Grade", new RegExp(`^${grade}`));
  await fillIn(form, { "Width (in)": "24", "Length (in)": "30" });
  await expect(form.getByLabel("Stock sheet")).toHaveCount(0);
  await closeWith(form, "Add part");
  const trimNo = `TRIM ${grade}-24x30`;
  await expect(page.getByText(`Added ${trimNo}`)).toBeVisible();
  // The new part opens in its sheet.
  const trimSheet = page.getByRole("dialog", { name: trimNo });
  await expect(trimSheet.getByText("No pallets on hand")).toBeVisible();
  await closeWith(trimSheet, "Close");
  await tab(page, "Trim").click();
  await expect(await findRow(page, trimNo)).toHaveCount(1);
});
