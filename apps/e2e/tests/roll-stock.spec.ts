import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { fillIn, openDialog, panelNamed, press, rowWith, says } from "./screen.ts";

// Wide enough for every column: a narrower list leaves out its reference columns.
test.use({ viewport: { width: 1920, height: 900 } });

/**
 * Roll stock (Trello card 72): roll grades and truck rules in setup, a full truck proposed on
 * Roll stock to order and raised as one roll PO, and the rolls in stock by roll and by width in
 * tons, linear feet and square feet. ZZ data only.
 */

/** Picks an option in a shadcn select found by its label. */
async function choose(page: Page, label: string | RegExp, option: string | RegExp) {
  await choose(page, label, option);
}

const section = (page: Page, heading: string) => panelNamed(page, heading, { exact: true });

test("sets up a roll grade, orders a full truck and shows the rolls in stock", async ({
  page,
  rpc,
}) => {
  test.setTimeout(120_000);
  const supplierCode = testCode(8);
  const supplierName = `ZZ Roll mill ${supplierCode}`;
  await rpc.createSupplier({ code: supplierCode, name: supplierName });
  const grade = testCode(8);

  // Setup: the grade, its basis weight and the widths stocked.
  await page.goto("/setup/roll-grades");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Roll grades");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  // The button is server-rendered: a click before React hydrates does nothing, so retry.
  const dialog = page.getByRole("dialog", { name: "New roll grade" });
  await expect(async () => {
    await press(page, "New roll grade");
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await fillIn(dialog, {
    Code: grade,
    "Basis weight (lb per 1,000 sq ft)": "125",
    "Caliper (pt)": "18",
  });
  await choose(page, "Supplier", `${supplierName} (${supplierCode})`);
  await press(dialog, "Add width");
  await fillIn(dialog, {
    "Width 1 (in)": "36",
    "Width 1 min on hand (rolls)": "1",
    "Width 1 full roll (lb)": "2000",
  });
  await press(dialog, "Add width");
  await fillIn(dialog, {
    "Width 2 (in)": "42",
    "Width 2 min on hand (rolls)": "0",
    "Width 2 full roll (lb)": "2400",
  });
  await closeWith(dialog, "Add grade");
  const gradeRow = rowWith(section(page, "Roll grades"), grade);
  await says(gradeRow, '36" (min 1, 2,000 lb a roll)', "Either way");

  // A truck is 22 rolls until the supplier's rule says otherwise.
  const rules = section(page, "Truck rules per supplier");
  const ruleRow = rowWith(rules, supplierName);
  await expect(ruleRow).toContainText("22 (default)");
  await ruleRow.click();
  const ruleDialog = page.getByRole("dialog", { name: `Roll truck: ${supplierName}` });
  await ruleDialog.getByLabel("Full truck (rolls)").fill("4");
  await closeWith(ruleDialog, "Save");
  await expect(ruleRow).not.toContainText("(default)");

  // Roll stock to order: the 36" is a roll short; nothing is used yet, so the truck is shared
  // out evenly to four rolls.
  await page.goto("/stock/rolls-to-order");
  const truck = section(page, supplierName);
  await expect(truck).toContainText("1 width short");
  await expect(page.getByTestId(`truck-rolls-${supplierCode}`)).toHaveText("4 rolls");
  await truck.getByLabel(`Rolls of ${grade} 42"`).fill("3");
  await expect(page.getByTestId(`truck-rolls-${supplierCode}`)).toHaveText("5 rolls");
  await truck.getByLabel("Price per ton").fill("900");
  await press(truck, "Raise roll PO");

  await expect(page).toHaveURL(/\/purchasing\/\d+$/);
  const poNo = Number(page.url().split("/").pop());
  const po = await rpc.getPurchaseOrder({ poNo });
  // Two 36" rolls of 2,000 lb and three 42" rolls of 2,400 lb.
  expect(po.lines.map((l) => [l.partNo, l.quantity])).toEqual([
    [`ROLL ${grade} 36"`, 4000],
    [`ROLL ${grade} 42"`, 7200],
  ]);

  // One 42" roll comes in at its actual weight.
  await rpc.receiveGoods({
    poNo,
    lines: [{ poLineId: po.lines[1]!.id, quantity: 2350, pallets: [{ quantity: 2350 }] }],
  });

  // Roll stock: the roll and its width in tons, linear feet and square feet.
  await page.goto("/stock/rolls");
  const byWidth = section(page, "By grade and width");
  const width42 = rowWith(byWidth, grade).filter({ hasText: '42"' });
  // 2,350 lb at 125 lb/MSF: 18,800 sq ft, ÷ 3.5 ft = 5,371 lin ft.
  await says(width42, "1.175 t", "5,371 lin ft");
  const roll = rowWith(section(page, "Rolls on hand"), grade);
  await expect(roll).toContainText("1.175 t");

  // Using it on a job is booked in linear feet: 100 ft of a 42" roll is 43.75 lb.
  const use = await openDialog(roll, /Use roll \d+ on a job/, "Use roll on a job");
  await use.getByLabel("Linear feet used").fill("100");
  await expect(use.getByTestId("use-roll-weight")).toHaveText(
    "Takes 44 lb (0.022 t) off the roll.",
  );
  await closeWith(use, "Cancel");
});
