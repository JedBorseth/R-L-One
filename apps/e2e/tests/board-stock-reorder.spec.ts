import type { Page } from "@playwright/test";
import { openBoard, openPo, raisedNote, reorderOf, sheetToReorder } from "./buying-records.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { cellUnder } from "./long-table.ts";
import { closeWith, orderedItem } from "./records.ts";
import { openDialog, press, rowWith, says } from "./screen.ts";

/**
 * Re-ordering stock sheets with MSF, price breaks and a quantity suggested from usage, on Board
 * stock's Re-order panel and on a board PO's line form. ZZ data only.
 */

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A stock sheet to re-order at $100/MSF under 5,000 ft² and $90/MSF from there (5 MSF minimum, $40
 * under it): 230 put in stock and 200 of them issued to a job, so it has usage and 30 left, 70 short.
 */
async function usedSheet(rpc: Rpc) {
  const bands = [
    { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
    { fromFt2: 5000, toFt2: 999999, pricePerMsf: 90 },
  ];
  const sheet = await sheetToReorder(rpc, bands, 230);
  await rpc.updateSupplier({ code: sheet.mill.code, boardSmallOrderPremium: 40 });
  const { woNo } = await orderedItem(rpc, "ZZ Reorder", {
    quantity: 200,
    stockBoardPartId: sheet.partId,
  });
  await rpc.issueMaterial({ woNo, palletId: sheet.palletId, quantity: 200 });
  return sheet;
}

/** The sheets a quantity button would order, from its accessible name. */
async function sheetsOf(page: Page, name: RegExp) {
  const label = await page.getByRole("button", { name }).getAttribute("aria-label");
  const sheets = Number(/: (\d+) sheets$/.exec(label ?? "")?.[1]);
  expect(sheets).toBeGreaterThan(0);
  return sheets;
}

test("re-orders a stock sheet with its usage, price breaks and the supplier's minimum", async ({
  page,
  rpc,
}) => {
  test.setTimeout(120_000);
  const sheet = await usedSheet(rpc);
  const { grade, mill, partId, label } = sheet;

  const row = await openBoard(page, sheet);
  // Usage and weeks of cover sit beside the minimum.
  await expect(await cellUnder(page, "Board inventory", row, "Use / week")).not.toHaveText("—");
  await expect(await cellUnder(page, "Board inventory", row, "Weeks cover")).not.toHaveText("—");

  await row.getByRole("checkbox", { name: `Order ${label}` }).check();
  const { size, details } = reorderOf(page, partId);
  const sheets = size.getByLabel(`Sheets of ${label}`);
  await expect(sheets).toHaveValue("70");
  // 70 sheets of 26.833 ft² = 1.878 MSF, in the first of the mill's two price tiers.
  await expect(size.getByLabel(`MSF of ${label}`)).toHaveValue("1.878");
  await expect(details.getByTestId("sheet-price")).toContainText("$100.00 / MSF");
  const summary = details.getByLabel(`Summary of ${grade}`);
  await says(summary, "Held for jobs", "Weeks of cover", "1 of 2 · $100.00 / MSF", "Last ordered");
  await expect(details.getByRole("list", { name: `Notes on ${label}` })).toContainText(
    "reaches the next price break: saves $10.00 / MSF ($18.78 on this order)",
  );
  // The PO is under the mill's 5 MSF minimum.
  const pos = page.getByRole("list", { name: "Board POs" });
  await says(
    pos,
    `${mill.name}: 1 line, 1.88 MSF in all`,
    "under",
    "$40.00 set-up / small-order premium",
  );

  // One click orders up to the next break: 5,000 ft² is 186.3 sheets, so 187.
  await press(page, `Order to next break for ${label}: 187 sheets`);
  await expect(sheets).toHaveValue("187");
  await expect(summary).toContainText("2 of 2 · $90.00 / MSF");
  await expect(pos).toContainText("5.02 MSF in all");
  await expect(pos).not.toContainText("under");

  // The quantity suggested from usage, beside the next break.
  const useSuggested = new RegExp(`^Use suggested for ${escapeRegExp(label)}`);
  const suggested = await sheetsOf(page, useSuggested);
  await press(page, useSuggested);
  await expect(sheets).toHaveValue(String(suggested));

  // A bundle of 50: the suggestion rounds up to whole bundles.
  const dialog = await openDialog(page, `Re-order settings for ${label}`, "Re-order settings");
  await expect(dialog).toContainText("From usage: minimum");
  await dialog.getByLabel("Sheets per bundle").fill("50");
  await closeWith(dialog, "Save");
  await expect.poll(async () => (await sheetsOf(page, useSuggested)) % 50).toBe(0);

  // Back to the re-order level (under the break whatever the usage suggested), then up to it.
  await press(page, new RegExp(`^Use re-order level for ${escapeRegExp(label)}`));
  await expect(summary).toContainText("1 of 2 · $100.00 / MSF");
  await press(page, /^Order to next break for/);
  await expect(summary).toContainText("2 of 2 · $90.00 / MSF");
  await press(page, "Raise board PO");
  await expect(raisedNote(page)).toContainText(mill.name);
});

test("reviews a stock sheet line added to a board PO by hand", async ({ page, rpc }) => {
  test.setTimeout(120_000);
  const { grade, mill } = await usedSheet(rpc);
  const po = await rpc.createPurchaseOrder({ type: "board", supplierCode: mill.code });

  await openPo(page, po.poNo);
  const dialog = await openDialog(page, "Add line", "Add line");
  await dialog.getByPlaceholder("Search size, part number or grade").fill(`${grade} 48 x 80.5`);
  // Enter takes the only match, and goes on to the sheets.
  const match = dialog.getByRole("button", { name: `${grade} · 48 × 80.5 in` });
  await expect(match).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(match).toHaveAttribute("aria-pressed", "true");
  const sheets = dialog.getByLabel("Sheets", { exact: true });
  await expect(sheets).toBeFocused();
  await sheets.fill("70");
  // The MSF follows the sheets, and typing MSF sets the sheets (rounded up).
  const msf = dialog.getByLabel("MSF", { exact: true });
  await expect(msf).toHaveValue("1.878");
  await msf.fill("1.9");
  await expect(sheets).toHaveValue("71");
  await sheets.fill("70");

  const review = dialog.getByTestId("stock-sheet-review");
  await says(review, "1.88 MSF at $100.00 / MSF · price tier 1 of 2", "Use / week", "under");
  await press(review, `Order to next break for ${grade}: 187 sheets`);
  await expect(sheets).toHaveValue("187");
  await expect(review).toContainText("price tier 2 of 2");

  await closeWith(dialog, "Add line");
  await expect(rowWith(page, grade)).toContainText("187");
});
