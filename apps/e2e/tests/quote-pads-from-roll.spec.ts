import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newCustomer, newQuote, openQuote, openQuoteTab, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Pads cut from a roll (docs/quoting.md, "Pads from a roll"): the roll width and trim worked out,
 * sheeted or die cut, and an item on the roll grade. ZZ data only.
 */
test("quotes a pad off a roll, sheeted then die cut, and converts it onto its roll grade", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const customer = await newCustomer(request);
  const supplier = testCode(10);
  await rpc(request, "createSupplier", { code: supplier, name: `ZZ Rolls ${supplier}` });
  const grade = `${testCode(10)} 40PT CHIP`;
  await rpc(request, "upsertRollGrade", {
    code: grade,
    lbPerMsf: 110,
    supplierCode: supplier,
    widths: [{ widthIn: 48, minRolls: 1, rollLbs: 2000 }],
  });
  const quote = await newQuote(request, {
    quoteType: "pad",
    customerCode: customer.code,
    title: "ZZ chipboard pads",
  });

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Roll stock", exact: true }).click();
  const material = page.getByRole("textbox", { name: "Material", exact: true });
  await expect(material).toHaveValue(/\S/);
  await material.fill(grade);
  for (const [label, value] of [
    ["Cost per ton", "1000"],
    ["Weight per MSF", "110"],
    ["Pad length", "11"],
    ["Pad width", "12"],
    ["Roll width", "48"],
  ] as const) {
    const field = page.getByLabel(label, { exact: true });
    await field.fill(value);
    await field.press("Tab");
  }
  // Four 12 in pads fill a 48 in roll.
  await expect(page.getByText(/^4 across a 48" roll, cut every 11" · 0" trim/)).toBeVisible();

  await page.getByRole("button", { name: "Die cut", exact: true }).click();
  const out = page.getByLabel("Number out", { exact: true });
  await out.fill("6");
  await out.press("Tab");
  await expect(page.getByText(/^6 out \(\d × \d\) on 48 × /)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Die cutter" })).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`Quote ${quote.reference} saved`)).toBeVisible();

  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  await dialog.getByRole("button", { name: "Change", exact: true }).click();
  await expect(dialog.getByText(`Roll grade ${grade} is not on the board list yet`)).toBeVisible();
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/)).toBeVisible();

  // The rolls to buy, on the grade the item took.
  await openQuoteTab(page, "Board and costing");
  await expect(page.getByText(`${grade} · 48" wide`)).toBeVisible();
});
