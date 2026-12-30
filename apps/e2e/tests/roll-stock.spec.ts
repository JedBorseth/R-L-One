import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

// Wide enough for every column: a narrower list leaves out its reference columns.
test.use({ storageState: STAFF_STATE, viewport: { width: 1920, height: 900 } });

/**
 * Roll stock (Trello card 72): roll grades and truck rules in setup, a full truck proposed on
 * Roll stock to order and raised as one roll PO, and the rolls in stock by roll and by width in
 * tons, linear feet and square feet. ZZ data only.
 */

/** Picks an option in a shadcn select found by its label. */
async function choose(page: Page, label: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

const section = (page: Page, heading: string) =>
  page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: heading, exact: true }) });

test("sets up a roll grade, orders a full truck and shows the rolls in stock", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const supplierCode = testCode(8);
  const supplierName = `ZZ Roll mill ${supplierCode}`;
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });
  const grade = testCode(8);

  // Setup: the grade, its basis weight and the widths stocked.
  await page.goto("/setup/roll-grades");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Roll grades");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  // The button is server-rendered: a click before React hydrates does nothing, so retry.
  const dialog = page.getByRole("dialog", { name: "New roll grade" });
  await expect(async () => {
    await page.getByRole("button", { name: "New roll grade" }).click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByLabel("Code").fill(grade);
  await dialog.getByLabel("Basis weight (lb per 1,000 sq ft)").fill("125");
  await dialog.getByLabel("Caliper (pt)").fill("18");
  await choose(page, "Supplier", `${supplierName} (${supplierCode})`);
  await dialog.getByRole("button", { name: "Add width" }).click();
  await dialog.getByLabel("Width 1 (in)").fill("36");
  await dialog.getByLabel("Width 1 min on hand (rolls)").fill("1");
  await dialog.getByLabel("Width 1 full roll (lb)").fill("2000");
  await dialog.getByRole("button", { name: "Add width" }).click();
  await dialog.getByLabel("Width 2 (in)").fill("42");
  await dialog.getByLabel("Width 2 min on hand (rolls)").fill("0");
  await dialog.getByLabel("Width 2 full roll (lb)").fill("2400");
  await dialog.getByRole("button", { name: "Add grade" }).click();
  await expect(dialog).toBeHidden();
  const gradeRow = section(page, "Roll grades").getByRole("row").filter({ hasText: grade });
  await expect(gradeRow).toContainText('36" (min 1, 2,000 lb a roll)');
  await expect(gradeRow).toContainText("Either way");

  // A truck is 22 rolls until the supplier's rule says otherwise.
  const rules = section(page, "Truck rules per supplier");
  const ruleRow = rules.getByRole("row").filter({ hasText: supplierName });
  await expect(ruleRow).toContainText("22 (default)");
  await ruleRow.click();
  const ruleDialog = page.getByRole("dialog", { name: `Roll truck: ${supplierName}` });
  await ruleDialog.getByLabel("Full truck (rolls)").fill("4");
  await ruleDialog.getByRole("button", { name: "Save" }).click();
  await expect(ruleDialog).toBeHidden();
  await expect(ruleRow).not.toContainText("(default)");

  // Roll stock to order: the 36" is a roll short; nothing is used yet, so the truck is shared
  // out evenly to four rolls.
  await page.goto("/stock/rolls-to-order");
  const truck = section(page, supplierName);
  await expect(truck).toContainText("1 width short", { timeout: 30_000 });
  await expect(page.getByTestId(`truck-rolls-${supplierCode}`)).toHaveText("4 rolls");
  await truck.getByLabel(`Rolls of ${grade} 42"`).fill("3");
  await expect(page.getByTestId(`truck-rolls-${supplierCode}`)).toHaveText("5 rolls");
  await truck.getByLabel("Price per ton").fill("900");
  await truck.getByRole("button", { name: "Raise roll PO" }).click();

  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  const poNo = Number(page.url().split("/").pop());
  const po = await rpc<{
    lines: ReadonlyArray<{ id: number; quantity: number; partNo: string | null }>;
  }>(request, "getPurchaseOrder", { poNo });
  // Two 36" rolls of 2,000 lb and three 42" rolls of 2,400 lb.
  expect(po.lines.map((l) => [l.partNo, l.quantity])).toEqual([
    [`ROLL ${grade} 36"`, 4000],
    [`ROLL ${grade} 42"`, 7200],
  ]);

  // One 42" roll comes in at its actual weight.
  await rpc(request, "receiveGoods", {
    poNo,
    lines: [{ poLineId: po.lines[1]!.id, quantity: 2350, pallets: [{ quantity: 2350 }] }],
  });

  // Roll stock: the roll and its width in tons, linear feet and square feet.
  await page.goto("/stock/rolls");
  const byWidth = section(page, "By grade and width");
  const width42 = byWidth.getByRole("row").filter({ hasText: grade }).filter({ hasText: '42"' });
  // 2,350 lb at 125 lb/MSF: 18,800 sq ft, ÷ 3.5 ft = 5,371 lin ft.
  await expect(width42).toContainText("1.175 t", { timeout: 30_000 });
  await expect(width42).toContainText("5,371 lin ft");
  const roll = section(page, "Rolls on hand").getByRole("row").filter({ hasText: grade });
  await expect(roll).toContainText("1.175 t");

  // Using it on a job is booked in linear feet: 100 ft of a 42" roll is 43.75 lb.
  await roll.getByRole("button", { name: /Use roll \d+ on a job/ }).click();
  const use = page.getByRole("dialog", { name: "Use roll on a job" });
  await use.getByLabel("Linear feet used").fill("100");
  await expect(use.getByTestId("use-roll-weight")).toHaveText(
    "Takes 44 lb (0.022 t) off the roll.",
  );
  await use.getByRole("button", { name: "Cancel" }).click();
  await expect(use).toBeHidden();
});
