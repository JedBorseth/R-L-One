import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

// Wide enough for every column of the tables: a narrower screen leaves some out to fit.
test.use({ storageState: STAFF_STATE, viewport: { width: 1920, height: 1000 } });

/**
 * Empty pallets (Trello card 110, docs/empty-pallets.md): a pallet size added on Stock, Empty
 * pallets and picked on an item, its count corrected in the row (with who, when, old and new),
 * finished goods booked onto its pallets taking them off, reused pallets added and broken ones
 * taken off, and a suggested order changed, raised as a PO. ZZ data only.
 */

/** Picks an option in a shadcn select found by its label. */
async function choose(page: Page, label: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

/** Opens a dialog with a button, retrying while the page hydrates. */
async function open(page: Page, button: string, dialogName: string) {
  const dialog = page.getByRole("dialog", { name: dialogName });
  await expect(async () => {
    await page.getByRole("button", { name: button, exact: true }).click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  return dialog;
}

test("adds a pallet size, counts it, uses it on a booking and orders more", async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const code = testCode();
  const size = `${code} x 48`;
  const supplierCode = testCode("S");
  const supplierName = `ZZ Pallet supplier ${supplierCode}`;
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });

  // A new stocked size, bought at $12, with a minimum of 100 and a usual order of 50.
  await page.goto("/stock/empty-pallets");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Empty pallets");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  const dialog = await open(page, "New size", "New pallet size");
  await dialog.getByLabel("Size").fill(size);
  await expect(dialog.getByLabel("Code")).toHaveValue(size);
  await expect(dialog.getByLabel("Stocked")).toBeChecked();
  await choose(page, "Supplier", `${supplierName} (${supplierCode})`);
  await dialog.getByLabel("Cost per pallet").fill("12");
  await dialog.getByLabel("Minimum").fill("100");
  await dialog.getByLabel("Usual order").fill("50");
  await dialog.getByRole("button", { name: "Add size" }).click();
  await expect(dialog).toBeHidden();
  // The size's row on the list (Pallets to order below has a row for it too).
  const row = page.getByRole("row").filter({ has: page.getByLabel(`Count of ${size}`) });
  await expect(row).toContainText("Below minimum");

  // Counted at 100, then corrected to 80: saved at once, with the old and new amounts.
  const count = row.getByLabel(`Count of ${size}`);
  await count.fill("100");
  await count.press("Enter");
  await expect(row).toContainText("0 → 100", { timeout: 30_000 });
  await count.fill("80");
  await count.press("Enter");
  await expect(row).toContainText("100 → 80", { timeout: 30_000 });
  await expect(row).toContainText(/\d\d\/\d\d\/\d\d/);
  await expect(count).toHaveValue("80");

  // An item packed on the new size, 200 to a pallet: its job's 1,000 booked on 5 pallets takes
  // 5 off the count.
  const { woNo, specNo } = await newJob(request, { palletTypeCode: size, palletQty: 200 });
  const spec = await rpc<{ palletTypeCode: string | null }>(request, "getSpec", { specNo });
  expect(spec.palletTypeCode).toBe(size);
  await rpc(request, "bookToStock", {
    woNo,
    quantity: 1000,
    pallets: Array.from({ length: 5 }, () => ({ quantity: 200, palletTypeCode: size })),
  });
  await page.reload();
  await expect(row.getByLabel(`Count of ${size}`)).toHaveValue("75", { timeout: 30_000 });

  // 10 reused pallets from a delivery, no PO; 3 broken taken off.
  const reuse = await open(page, "Add reused", "Add reused pallets");
  await choose(page, "Size", size);
  await reuse.getByLabel("Pallets").fill("10");
  await reuse.getByRole("button", { name: "Add reused" }).click();
  await expect(reuse).toBeHidden();
  await expect(row.getByLabel(`Count of ${size}`)).toHaveValue("85", { timeout: 30_000 });
  const takeOff = await open(page, "Take off", "Take pallets off");
  await choose(page, "Size", size);
  // Typed without the mouse: Tab goes past the ready-made reasons, so a space presses none of them.
  await takeOff.getByLabel("Pallets").focus();
  await page.keyboard.type("3", { delay: 120 });
  await page.keyboard.press("Tab");
  await page.keyboard.type("Left in the yard", { delay: 120 });
  await expect(takeOff.getByLabel("Reason")).toHaveValue("Left in the yard");
  await expect(takeOff.getByLabel("Pallets")).toHaveValue("3");
  await takeOff.getByRole("button", { name: "Broken" }).click();
  await takeOff.getByRole("button", { name: "Take off" }).click();
  await expect(takeOff).toBeHidden();
  await expect(row.getByLabel(`Count of ${size}`)).toHaveValue("82", { timeout: 30_000 });

  // The history lists each change with the count before and after.
  const history = page.getByRole("dialog", { name: `History of ${size}` });
  await row.getByRole("button", { name: `History of ${size}` }).click();
  await expect(history.getByRole("row").nth(1)).toContainText("Broken");
  await expect(history).toContainText("Pallets reused");
  await expect(history).toContainText("Pallets used");
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();

  // Pallets to order: 18 short of the minimum, so the usual order of 50 is proposed. The buyer
  // makes it 60 and raises the PO.
  const order = page.getByRole("table", { name: `Pallets to order from ${supplierName}` });
  const line = order.getByRole("row").filter({ hasText: size });
  await expect(line).toContainText("Below minimum", { timeout: 30_000 });
  const quantity = line.getByLabel(`Pallets of ${size} to order`);
  await expect(quantity).toHaveValue("50");
  await quantity.fill("60");
  await page
    .locator("section")
    .filter({ has: order })
    .getByRole("button", { name: "Raise pallet PO" })
    .click();
  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  const poNo = Number(page.url().split("/").pop());
  const po = await rpc<{
    type: string;
    lines: ReadonlyArray<{ quantity: number; price: number; unitCode: string }>;
  }>(request, "getPurchaseOrder", { poNo });
  expect(po.type).toBe("sundry");
  expect(po.lines.map((l) => [l.quantity, l.price, l.unitCode])).toEqual([[60, 12, "EAC"]]);
});
