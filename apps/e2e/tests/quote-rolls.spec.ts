import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newCustomer, newQuote, openQuote, priceOf, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Quoting rolls sold by the roll (docs/quoting.md, "Rolls"): the supplier's price by the inch of
 * width, the shipping shared by the rolls, and an order that is bought in. ZZ data only.
 */
test("quotes a roll at the supplier's price, and orders it as a bought-in item", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const customer = await newCustomer(request);
  const supplier = testCode(10);
  await rpc(request, "createSupplier", { code: supplier, name: `ZZ Rolls ${supplier}` });
  const quote = await newQuote(request, {
    quoteType: "roll",
    customerCode: customer.code,
    title: "ZZ single face rolls",
  });

  await openQuote(page, quote);
  await page.getByRole("textbox", { name: "Material", exact: true }).fill("ZZ single face");
  await page
    .getByRole("combobox", { name: "Supplier", exact: true })
    .selectOption({ label: `ZZ Rolls ${supplier} (${supplier})` });
  // The supplier bills in CA$, so the price is read in CA$.
  await expect(page.getByRole("combobox", { name: "Currency", exact: true })).toHaveValue("CAD");
  // 48 in at $1.50 an inch is $72 a roll, $102.86 at 30%.
  const price = page.getByLabel("Price per inch of width");
  await price.fill("1.5");
  await price.press("Tab");
  await expect(priceOf(page, "1")).toHaveValue("$102.860");
  // $40 of shipping is $10 a roll on four: $82 is $117.14.
  const shipping = page.getByLabel("Shipping it in, per order");
  await shipping.fill("40");
  await shipping.press("Tab");
  await expect(priceOf(page, "4")).toHaveValue("$117.140");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`Quote ${quote.reference} saved`)).toBeVisible();

  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an item` });
  const supply = dialog.getByRole("combobox", { name: "Supply" });
  await expect(supply).toContainText("Buy it in, receive into stock");
  await supply.click();
  await expect(page.getByRole("option")).toHaveText([
    "Buy it in, receive into stock",
    "Buy it in, the supplier ships it",
  ]);
  await page.getByRole("option", { name: "Buy it in, receive into stock" }).click();
  await dialog.getByRole("button", { name: "Create item and order" }).click();
  const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
  await expect(banner).toBeVisible();

  // No job: the order line waits for the buyer, at the supplier's price for a roll.
  const orderNo = Number(/with order (\d+)/.exec((await banner.textContent()) ?? "")?.[1]);
  const lines = await rpc<
    ReadonlyArray<{
      orderNo: number;
      suppliers: ReadonlyArray<{ supplierCode: string; price: number | null }>;
    }>
  >(request, "listBoughtInLinesToOrder", {});
  expect(lines.find((l) => l.orderNo === orderNo)?.suppliers).toMatchObject([
    { supplierCode: supplier, price: 72 },
  ]);
});
