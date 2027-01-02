import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./test-codes.ts";

// The stock list loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/** A ZZ board grade with a stock sheet and a custom sheet of it, both in stock. */
async function board(rpc: Rpc) {
  const grade = testCode("G");
  const { id: materialId } = await rpc.createMaterial({
    grade,
    description: "ZZ e2e stock tabs board",
  });
  const sheet = await rpc.createPart({
    kind: "board",
    materialId,
    deckle16ths: 768,
    chop16ths: 1536,
  });
  const custom = await rpc.createPart({
    kind: "board",
    materialId,
    deckle16ths: 800,
    chop16ths: 1200,
    isStockBoard: false,
  });
  for (const part of [sheet, custom]) {
    await rpc.adjustStock({
      confirmSharedStock: true,
      partId: part.id,
      quantityDelta: 50,
      reasonText: "ZZ e2e stock tabs",
    });
  }
  return { grade, sheet: sheet.partNo, custom: custom.partNo };
}

/**
 * A finished part with 130 made on its order's job for an order of 100: the job is completed
 * with the 30 over sent to stock, so 100 stay with the order and 30 are overrun.
 */
async function overrun(rpc: Rpc) {
  const code = testCode("C");
  await rpc.createCustomer({ code, name: `ZZ Overrun ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ overrun carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 100,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  const [part] = await rpc.listParts({
    customerCode: code,
    kind: "finished",
  });
  await rpc.adjustStock({
    partId: part!.id,
    quantityDelta: 130,
    worksOrderNo: woNo,
    reasonText: "ZZ e2e made",
  });
  await rpc.completeWorksOrder({
    woNo,
    leftover: "stock",
    reason: "ZZ e2e made without bookings",
  });
  return part!.partNo;
}

async function openStock(page: Page, query = "") {
  await page.goto(`/stock${query}`);
  await expect(page.getByRole("heading", { name: "Inventory", level: 1 })).toBeVisible();
  await expect(page.getByPlaceholder("Search parts…")).toBeVisible();
}

const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });

/** The list's row of a part, searched for. */
async function findRow(page: Page, partNo: string) {
  await page.getByPlaceholder("Search parts…").fill(partNo);
  return page.getByRole("row").filter({ hasText: partNo });
}

/** What the list has on hand in a part's row, found by the column's heading. */
async function onHand(page: Page, partNo: string) {
  const table = page.getByRole("table").filter({ hasText: partNo });
  const headings = await table.getByRole("columnheader").allTextContents();
  const column = headings.findIndex((h) => h.trim() === "On hand");
  expect(column).toBeGreaterThan(-1);
  return table.getByRole("row").filter({ hasText: partNo }).getByRole("cell").nth(column);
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
  await expect(page.getByRole("row").filter({ hasText: sheet })).toContainText("Stock sheets");
  await tab(page, "Custom sheets").click();
  await expect(page).toHaveURL(/type=customSheets/);
  // The search stays as the tab changes.
  await expect(page.getByRole("row").filter({ hasText: custom })).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: sheet })).toHaveCount(0);

  // A job's leftovers sent to stock are overrun; the order's own 100 stay with the customer's
  // product.
  await tab(page, "Finish customer's product").click();
  const own = await findRow(page, finished);
  await expect(own).toHaveCount(1);
  await expect(await onHand(page, finished)).toHaveText("100");
  await tab(page, "Overrun").click();
  await expect(page).toHaveURL(/type=overrun/);
  const over = page.getByRole("row").filter({ hasText: finished });
  await expect(over).toHaveCount(1);
  await expect(await onHand(page, finished)).toHaveText("30");
  await over.click();
  const partSheet = page.getByRole("dialog", { name: finished });
  await expect(partSheet.getByText("30 overrun")).toBeVisible();
  await page.keyboard.press("Escape");

  // Trim is board offcuts, added like a sheet size and listed under Trim.
  await page.getByRole("button", { name: "New part" }).click();
  const form = page.getByRole("dialog", { name: "New part" });
  await form.getByRole("radio", { name: "Trim (offcut)" }).click();
  await form.getByRole("combobox", { name: "Grade" }).click();
  await page.getByRole("option", { name: new RegExp(`^${grade}`) }).click();
  await form.getByLabel("Width (in)").fill("24");
  await form.getByLabel("Length (in)").fill("30");
  await expect(form.getByLabel("Stock sheet")).toHaveCount(0);
  await form.getByRole("button", { name: "Add part" }).click();
  await expect(form).toBeHidden();
  const trimNo = `TRIM ${grade}-24x30`;
  await expect(page.getByText(`Added ${trimNo}`)).toBeVisible();
  // The new part opens in its sheet.
  const trimSheet = page.getByRole("dialog", { name: trimNo });
  await expect(trimSheet.getByText("No pallets on hand")).toBeVisible();
  await trimSheet.getByRole("button", { name: "Close" }).click();
  await expect(trimSheet).toBeHidden();
  await tab(page, "Trim").click();
  await expect(await findRow(page, trimNo)).toHaveCount(1);
});
