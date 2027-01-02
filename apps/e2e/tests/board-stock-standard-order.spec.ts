import { openBoard, raisedNote, reorderOf, sheetToReorder } from "./buying-records.ts";
import { expect, test } from "./fixtures.ts";
import { closeWith } from "./records.ts";
import { openDialog, press, says } from "./screen.ts";

/**
 * Board stock's stock sheet re-order (Trello card 66): the quantity typed as sheets or MSF, the
 * price per MSF and per sheet with the line total, "No price on file" without one, and each
 * size's standard order, set through its settings (gear) and used when it is re-ordered.
 * ZZ data only.
 */

test("orders a stock sheet by MSF or sheets, with its price and a standard order", async ({
  page,
  rpc,
}) => {
  test.setTimeout(120_000);
  // $100/MSF under 5,000 ft², $90/MSF from there.
  const sheet = await sheetToReorder(rpc, [
    { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
    { fromFt2: 5000, toFt2: 999999, pricePerMsf: 90 },
  ]);
  const { mill, partId, label } = sheet;

  const row = await openBoard(page, sheet);
  const standard = page.getByTestId(`standard-${partId}`);
  await expect(standard).toHaveText("—");

  // The standard order, through the size's gear: 5 MSF is 186.3 sheets, so 187.
  const dialog = await openDialog(row, `Settings for ${label}`, "Re-order settings", {
    exact: true,
  });
  await dialog.getByLabel("Standard order MSF").fill("5");
  await expect(dialog.getByLabel("Sheets", { exact: true })).toHaveValue("187");
  // 187 sheets = 5.018 MSF, in the mill's $90 break.
  await says(dialog.getByTestId("standard-order-price"), "$90.00 / MSF", "$451.60");
  await dialog.getByLabel("Supplier", { exact: true }).click();
  await page.getByRole("option", { name: mill.name, exact: true }).click();
  await closeWith(dialog, "Save");
  await expect(standard).toContainText("187 sh · 5.02 MSF");
  // Its value and supplier have a column each on a wide screen, and the tooltip on any.
  await expect(standard).toHaveAttribute("title", `$451.60 · ${mill.name}`);
  await page.setViewportSize({ width: 2200, height: 1000 });
  await expect(row.getByRole("cell", { name: "$451.60", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: mill.name, exact: true })).toBeVisible();

  // Re-ordering the size starts from its standard order.
  await row.getByRole("checkbox", { name: `Order ${label}` }).check();
  const { size, details } = reorderOf(page, partId);
  const sheets = size.getByLabel(`Sheets of ${label}`);
  const msf = size.getByLabel(`MSF of ${label}`);
  await expect(sheets).toHaveValue("187");
  await expect(msf).toHaveValue("5.018");
  await says(size.getByRole("combobox", { name: `Supplier for ${label}` }), mill.name);
  const price = details.getByTestId("sheet-price");
  await expect(price).toContainText("$90.00 / MSF");

  // Typed as MSF: 2 MSF is 74.5 sheets, so 75, at $100/MSF ($2.68 a sheet) = $201.25.
  await msf.fill("2");
  await expect(sheets).toHaveValue("75");
  await says(price, "$100.00 / MSF · $2.68 / sheet", "$201.25");
  // Typed as sheets: the MSF follows.
  await sheets.fill("100");
  await expect(msf).toHaveValue("2.683");
  await expect(price).toContainText("$268.33");
});

test("says when a supplier has no price on file for a stock sheet", async ({ page, rpc }) => {
  test.setTimeout(120_000);
  const sheet = await sheetToReorder(rpc, null);
  const { partId, label } = sheet;

  const row = await openBoard(page, sheet);
  await row.getByRole("checkbox", { name: `Order ${label}` }).check();
  const { size, details } = reorderOf(page, partId);
  const price = details.getByTestId("sheet-price");
  await expect(price).toHaveText("No price on file");
  await says(
    details.getByRole("list", { name: `Notes on ${label}` }),
    "has no price on file for this grade",
  );
  // A price typed over it prices the line.
  const typed = size.getByLabel(`Price per MSF for ${label}`);
  await typed.fill("120");
  await expect(price).toContainText("$120.00 / MSF");

  // Once a PO has been raised at it, the next order starts from the last price paid.
  await size.getByLabel(`Sheets of ${label}`).fill("40");
  await press(page, "Raise board PO");
  await expect(raisedNote(page)).toBeVisible();
  await row.getByRole("checkbox", { name: `Order ${label}` }).check();
  await says(price, "$120.00 / MSF", "Last price paid");
  await typed.fill("125");
  await expect(price).toContainText("$125.00 / MSF");
  await expect(price).not.toContainText("Last price paid");
});
