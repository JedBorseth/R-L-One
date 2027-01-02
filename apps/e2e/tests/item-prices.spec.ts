import type { Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { newCustomer } from "./quotes-helpers.ts";
import { CARTON, closeWith, priceAndApprove } from "./records.ts";
import { fillIn, openDialog, panelNamed, press, rowWith, says, shows } from "./screen.ts";

/** A customer with one item sold per 1,000, pending, with `price` per 1,000 from 5,000 up. */
async function newItemPerThousand(rpc: Rpc, price?: number) {
  const { code } = await newCustomer(rpc, "ZZ Prices");
  const { specNo } = await rpc.createSpec({
    customerCode: code,
    description: `ZZ item ${code}`,
    ...CARTON,
    priceUnitCode: "THO",
  });
  if (price !== undefined) {
    await priceAndApprove(rpc, specNo, [{ quantity: 5000, priceEach: price / 1000 }]);
  }
  return { code, specNo };
}

/** Opens an item and its price breaks, with one more added to fill in. */
async function addBreak(page: Page, specNo: string) {
  await page.goto(`/specs/${specNo}`);
  const panel = panelNamed(page, "Price breaks");
  const dialog = await openDialog(panel, "Edit", "Price breaks");
  await press(dialog, "Add break");
  return { panel, dialog };
}

test("a price per 1,000 is kept to the cent", async ({ page, rpc }) => {
  const { specNo } = await newItemPerThousand(rpc);
  const { panel, dialog } = await addBreak(page, specNo);
  await fillIn(dialog, { "Break 1 quantity": "10000", "Break 1 price": "45.67" });
  await closeWith(dialog, "Save breaks");
  await expect(rowWith(panel, "10,000+")).toContainText("$45.67");

  // Opened again, it is the price that was typed.
  await press(panel, "Edit");
  await expect(dialog.getByLabel("Break 1 price")).toHaveValue("45.67");
  await press(dialog, "Cancel");
});

test("a price below cost is asked about before it is saved and before approval", async ({
  page,
  rpc,
}) => {
  const { specNo } = await newItemPerThousand(rpc);
  const { dialog } = await addBreak(page, specNo);
  await fillIn(dialog, {
    "Break 1 quantity": "500",
    "Break 1 cost per 1,000": "3100",
    "Break 1 price": "2250",
  });
  const save = dialog.getByRole("button", { name: "Save breaks" });
  await save.click();
  const ask = page.getByRole("alertdialog", { name: "Sell below cost?" });
  await expect(ask).toContainText("500 sells at $2.250 each and costs $3.100.");
  await press(ask, "Change the price");
  await expect(dialog.getByLabel("Break 1 price")).toHaveValue("2250");
  await save.click();
  await press(ask, "Save below cost");
  await expect(dialog).toBeHidden();

  const approve = await openDialog(page, "Approve", /^Approve item/, { exact: true });
  await says(approve, "A price below its cost", "500 sells at $2.250 each and costs $3.100.");
  await closeWith(approve, "Approve anyway");
});

test("a draft increase someone else changed is not saved over, and leaving one asks", async ({
  page,
  rpc,
}) => {
  const { code } = await newItemPerThousand(rpc, 10.4);
  /** A draft that raises the customer's prices by `pct`. */
  const draft = (pct: number, id?: number) =>
    rpc.savePriceIncrease({
      id,
      kind: "customer",
      name: `ZZ increase ${code}`,
      effectiveDate: "2034-02-01",
      defaultPct: pct,
      customers: [{ customerCode: code, pct, reason: "" }],
    });
  const { id } = await draft(5);
  const defaultPct = page.getByRole("textbox", { name: "Default increase" });
  const save = page.getByRole("button", { name: "Save draft" });

  await page.goto(`/price-increases/${id}`);
  await expect(defaultPct).toHaveValue("5");
  const notes = page.getByLabel("Notes");
  await notes.fill("ZZ tell Ann");
  await expect(save).toBeEnabled();

  // A colleague saves 8% while this one is being typed in.
  await draft(8, id);
  await save.click();
  await shows(page, "Someone else changed this draft since you opened it");

  // Leaving with the note unsaved asks.
  await page
    .getByRole("link", { name: /Price increases/ })
    .first()
    .click();
  await press(page.getByRole("dialog", { name: "Leave without saving?" }), "Stay");
  await expect(notes).toHaveValue("ZZ tell Ann");

  // Discard shows theirs, and the note goes on top of it.
  await press(page, "Discard");
  await expect(defaultPct).toHaveValue("8");
  await notes.fill("ZZ tell Ann");
  await save.click();
  await expect(page.getByText("Draft saved")).toBeVisible();
  await expect(defaultPct).toHaveValue("8");
});
