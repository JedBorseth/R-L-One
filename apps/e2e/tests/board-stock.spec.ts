import { openBoard, raisedNote, sheetToReorder, stockBoard } from "./buying-records.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { cellUnder } from "./long-table.ts";
import { orderedItem } from "./records.ts";
import { press, savedFile, says } from "./screen.ts";

/**
 * Board stock (OrderlineBOX `PCKm007` with the minimum stock rule): stock sheet sizes on their
 * own page, each against its minimum, and re-ordering the ones that are short. ZZ data only.
 */

/** A stock sheet to re-order at $90/MSF with 30 in stock: 70 short of its minimum of 100. */
const sheetBelowMinimum = (rpc: Rpc) =>
  sheetToReorder(rpc, [{ fromFt2: 0, toFt2: 999999, pricePerMsf: 90 }], 30);

test("shows a stock sheet below its minimum and raises the board PO for it", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const sheet = await sheetBelowMinimum(rpc);
  const { grade, mill, label } = sheet;
  const row = await openBoard(page, sheet);

  // The size in inches with its grade's test, its figures and the minimum it is short of.
  await says(row, grade, "32 ECT", "48 × 80.5 in", "Below min");
  await expect(await cellUnder(page, "Board inventory", row, "Available")).toHaveText("30");
  await expect(await cellUnder(page, "Board inventory", row, "Min")).toHaveText("100");

  // Tick it: the re-order brings it back to its minimum, from the mill that sells the grade.
  await row.getByRole("checkbox", { name: `Order ${label}` }).check();
  const reorder = page.getByRole("table", { name: "Sizes to order" });
  await expect(reorder.getByLabel(`Sheets of ${label}`)).toHaveValue("70");
  await says(reorder.getByRole("combobox", { name: `Supplier for ${label}` }), mill.name);
  // 70 sheets of 26.833 ft² = 1.878 MSF at $90.
  await expect(reorder).toContainText("$169.05");

  await press(page, "Raise board PO");
  await expect(raisedNote(page)).toContainText(mill.name);
  await expect(raisedNote(page).getByRole("link", { name: /^PO \d+$/ })).toBeVisible();

  // The order counts towards the minimum: on order 70, available 100, no longer short.
  await expect(await cellUnder(page, "Board inventory", row, "On order")).toHaveText("70");
  await expect(row).toContainText("In stock");
});

test("a job that needs more stock sheets than there are is on the list to buy, as on Board to order", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { grade, mill, partId } = await sheetBelowMinimum(rpc);
  // No minimum: only the job's need can put it on the list.
  await rpc.updatePart({ id: partId, minStock: 0 });
  const { woNo } = await orderedItem(rpc, "ZZ Sheets", {
    quantity: 200,
    stockBoardPartId: partId,
  });

  // 30 on hand, 200 needed: what Board to order's own list of board says too.
  const [reported] = await rpc.materialStockList({ kind: "board", search: grade });
  expect(reported).toMatchObject({ required: 200, available: -170 });
  await page.goto("/board-to-order");
  await page.getByRole("link", { name: "Re-order stock sheets" }).click({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/stock\/board\?reorder=true$/);
  const row = page.getByTestId(`board-${partId}`);
  await page.getByLabel("Search", { exact: true }).fill(grade);
  await expect(row).toContainText("Short for jobs");
  await expect(row.getByRole("link", { name: String(woNo) })).toBeVisible();
  await expect(await cellUnder(page, "Board inventory", row, "Required")).toHaveText("200");
  await expect(await cellUnder(page, "Board inventory", row, "Available")).toHaveText("-170");

  await row.getByRole("checkbox").check();
  await expect(page.getByLabel(new RegExp(`^Sheets of ${grade}`))).toHaveValue("170");
  await press(page, "Raise board PO");
  await expect(raisedNote(page)).toContainText(mill.name);
  // Covered by what is on order, it is off the list.
  await expect(row).toHaveCount(0);
});

test("shows only the sizes with sheets on hand", async ({ page, rpc }) => {
  const sheet = await sheetBelowMinimum(rpc);
  const { grade, materialId, partId } = sheet;
  // A second size of the grade with none on hand.
  const { partId: emptyId } = await stockBoard(rpc, materialId, {
    deckle16ths: 640,
    chop16ths: 960,
    minStock: 50,
  });

  const stocked = await openBoard(page, sheet);
  const none = page.getByTestId(`board-${emptyId}`);
  await expect(none).toBeVisible();

  // Sorted by a heading: sheets on hand, lowest first and then highest.
  const lines = page.getByRole("table", { name: "Board inventory" }).locator("tbody tr");
  const onHand = page.getByRole("button", { name: "On hand", exact: true });
  await onHand.click();
  await expect(lines.first()).toHaveAttribute("data-testid", `board-${emptyId}`);
  await onHand.click();
  await expect(lines.first()).toHaveAttribute("data-testid", `board-${partId}`);

  const csv = await savedFile(page, "Download CSV");
  expect(csv.name).toMatch(/^board-inventory-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv.text).toContain(
    "Grade,Flute,Test,Width × Length (in),On hand,Allocated,On order,Required",
  );
  expect(csv.lines[1]).toContain(`${grade},`);

  await page.getByLabel("On hand only").check();
  await expect(page).toHaveURL(/onhand=true/);
  await expect(stocked).toBeVisible();
  await expect(none).toBeHidden();

  await page.getByLabel("On hand only").uncheck();
  await expect(none).toBeVisible();

  // A size finds its sheets with or without the spaces.
  for (const size of ["48x80.5", "48 x 80 1/2"]) {
    await page.getByLabel("Search", { exact: true }).fill(`${size} ${grade}`);
    await expect(none).toBeHidden();
    await expect(stocked).toBeVisible();
  }
});
