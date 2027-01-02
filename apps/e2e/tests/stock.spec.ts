import { openPartSheet, openStock, pickPart, stockedPart } from "./buying-records.ts";
import { expect, test } from "./fixtures.ts";
import { sees } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { openDialog, press, says } from "./screen.ts";

// The lists load several RPCs; a busy dev server can take a while.
test.describe.configure({ timeout: 120_000 });

test("shows the stock overview", async ({ page }) => {
  await openStock(page);
  for (const label of ["Stock value", "Pallets on hand", "Free stock"]) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
  }
  await sees(page, "heading", "Below minimum", "Top parts by value");
  await expect(page.getByRole("button", { name: "Filter by Type" })).toBeVisible();
});

test("adjusts stock and explains a shortfall", async ({ page, rpc }) => {
  const { partId, partNo } = await stockedPart(rpc);

  const sheet = await openPartSheet(page, partNo);
  await expect(sheet.getByText("No pallets on hand")).toBeVisible();

  // Add 12 onto a new pallet.
  const form = await openDialog(sheet, "Adjust stock", "Adjust stock");
  await form.getByLabel("Quantity").fill("12");
  await form.getByLabel("Reason", { exact: true }).fill("ZZ e2e stock count");
  // An "other" part is shared stock: saving without the confirmation is refused.
  await press(form, "Save adjustment");
  await expect(form.getByRole("alert")).toContainText("confirm adjusting shared stock");
  await form.getByLabel("Confirm shared stock adjustment").check();
  await closeWith(form, "Save adjustment");
  await expect(page.getByText(`Added 12 × ${partNo}`)).toBeVisible();
  await expect(sheet.getByRole("cell", { name: "12", exact: true })).toBeVisible();

  // Taking off more than the pallet holds is refused with the figures.
  await press(sheet, "Adjust stock");
  await form.getByRole("radio", { name: "Remove stock" }).click();
  await form.getByLabel("Quantity").fill("50");
  await form.getByLabel("Reason", { exact: true }).fill("ZZ e2e damaged");
  await form.getByLabel("Confirm shared stock adjustment").check();
  await press(form, "Save adjustment");
  await says(form.getByRole("alert"), "Not enough stock", "50 asked for, 12 available");

  // Remove stock pressed before the part is picked stays pressed, for another part too, and each
  // part offers its own pallets.
  const other = await stockedPart(rpc, { quantity: 30 });
  const held = async (partId: number) =>
    (await rpc.listPallets({ partId })).map((p) => ({ id: p.id, quantity: p.quantity }));
  const [own] = await held(partId);
  await openStock(page);
  await press(page, "Adjust stock");
  const remove = form.getByRole("radio", { name: "Remove stock" });
  const pallet = form.getByRole("combobox", { name: "Pallet", exact: true });
  await remove.click();
  for (const [no, id] of [
    [other.partNo, other.palletId],
    [partNo, own!.id],
  ] as const) {
    await pickPart(form, "Part", no);
    await expect(remove).toBeChecked();
    await expect(pallet).toContainText(`#${id} ·`);
  }
  await pallet.click();
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: `#${own!.id} ·` }).click();
  await form.getByLabel("Quantity").fill("5");
  await form.getByLabel("Reason", { exact: true }).fill("ZZ e2e damaged");
  await form.getByLabel("Confirm shared stock adjustment").check();
  await closeWith(form, "Save adjustment");
  await expect(page.getByText(`Removed 5 × ${partNo}`)).toBeVisible();
  expect(await held(partId)).toEqual([{ id: own!.id, quantity: 7 }]);
  expect(await held(other.partId)).toEqual([{ id: other.palletId, quantity: 30 }]);
});
