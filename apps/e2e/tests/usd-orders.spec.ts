import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { chooseInvoiceCustomer, openManualInvoice } from "./invoice-helpers.ts";
import { newTaxCode, rpc, testCode } from "./quotes-helpers.ts";

/**
 * Customers on US dollars (docs/sales.md, "Orders in US dollars"): their orders are priced in
 * US dollars at the US$ selling divisor of the day, show their currency and rate, and what is
 * invoiced from them stays in US dollars. A US state on the customer form makes the country
 * US. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });
test.setTimeout(90_000);

interface SavedOrder {
  readonly orderNo: number;
  readonly exchangeRate: number | null;
  readonly lines: ReadonlyArray<{ readonly price: number | null }>;
}

test("a US$ customer's order is priced, shown and invoiced in US dollars", async ({
  page,
  request,
}) => {
  const code = testCode();
  const taxCode = await newTaxCode(request);
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Dollars ${code}`,
    addressLines: ["9 ZZ Harbor Way"],
    city: "Zedton",
    region: "WA",
    postcode: "98000",
    country: "US",
    taxCode: taxCode.code,
    currencyCode: "USD",
  });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ export shipper",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });

  // The item page shows the break in both currencies.
  await page.goto(`/specs/${specNo}`);
  const breaks = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Price breaks" }) });
  const priceIn = (currency: string) =>
    breaks.locator(`td[data-col="Price each (${currency})"]`).first();
  await expect(priceIn("CAD")).toHaveText("$1.500", { timeout: 30_000 });
  await expect(breaks.getByTestId("usd-price-note")).toContainText(/C\$[\d.]+ = US\$1/);
  await expect(priceIn("USD")).toHaveText(/^\$\d+\.\d{3}$/);
  const usd = Number(((await priceIn("USD").textContent()) ?? "").replace("$", ""));
  expect(usd).toBeLessThan(1.5);

  const created = await rpc<{ order: SavedOrder }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(15),
    customerPo: `ZZPO-${code}`,
  });
  const order = created.order;
  // The US dollar price shown is the one the order got.
  expect(order.lines.map((line) => line.price)).toEqual([usd]);

  await page.goto(`/orders/${order.orderNo}`);
  await expect(page.getByTestId("order-currency")).toHaveText("In USD", { timeout: 20_000 });
  await expect(page.getByTestId("order-rate")).toContainText("USD at C$");
  await expect(page.getByTestId("order-rate")).toContainText("= US$1");

  // Invoiced ahead from the manual invoice dialog: the order is listed in US dollars.
  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await openManualInvoice(page);
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);
  await dialog.getByRole("combobox", { name: "Our order no." }).click();
  const option = page.getByRole("option", { name: new RegExp(`^${order.orderNo}`) });
  await expect(option).toContainText("USD");
  await option.click();
  await expect(dialog.getByLabel("Quantity, line 1")).toHaveValue("1000");
  await dialog.getByRole("button", { name: /invoice$/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const invoices = await rpc<
    ReadonlyArray<{
      readonly invoiceNo: number;
      readonly currencyCode: string;
      readonly exchangeRate: number | null;
    }>
  >(request, "listInvoices", { customerCode: code, salesOrderNo: order.orderNo });
  expect(invoices).toHaveLength(1);
  expect(invoices[0]).toMatchObject({ currencyCode: "USD", exchangeRate: order.exchangeRate });

  // Crediting it, every amount says it is US dollars.
  const { invoiceNo } = invoices[0]!;
  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });
  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Raise credit note" }).click();
  const credit = page.getByRole("dialog", { name: "Raise credit note" });
  await credit.getByRole("button", { name: "Credit everything left" }).click();
  await expect(credit.getByTestId("credit-total")).toContainText("USD");
});

test("a US$ order's pallet price is seen and set in US dollars, at entry and once saved", async ({
  page,
  request,
}) => {
  const code = testCode();
  const taxCode = await newTaxCode(request);
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Pallets ${code}`,
    addressLines: ["9 ZZ Harbor Way"],
    city: "Zedton",
    region: "WA",
    postcode: "98000",
    country: "US",
    taxCode: taxCode.code,
    currencyCode: "USD",
  });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ palletised shipper",
    palletQty: 300,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecPalletPrice", { specNo, versionNo: 1, palletPrice: 18 });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });

  await page.goto(`/orders/new?customer=${code}`);
  await page.getByLabel("Customer PO").fill(`ZZPO-${code}`);
  await page.getByRole("button", { name: "Add line" }).click();
  await page
    .getByPlaceholder("Item, part number, their reference or description…")
    .fill("ZZ palletised shipper");
  await page.getByRole("option").filter({ hasText: "ZZ palletised shipper" }).first().click();
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  // In US dollars from the start, not only once the line is priced.
  const each = line.getByLabel("Price each (USD)", { exact: true });
  await expect(each).toBeVisible();
  await line.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(15));
  // Typed on while the line's first price comes in: it is the same box all along.
  await each.fill("6.2");
  await line.getByLabel("Quantity", { exact: true }).fill("1000");
  await each.press("End");
  await each.pressSequentially("156", { delay: 300 });
  await expect(each).toBeFocused();
  await expect(each).toHaveValue("6.2156");

  // Left, the price box shows what the order will save, and its C$ price never runs past 3 decimals.
  const eachInCad = line.getByLabel("The same price in C$").first();
  await expect(eachInCad).toHaveValue(/^\d+\.\d{2,3}$/);
  await each.press("Tab");
  await expect(each).toHaveValue("6.216");
  await each.fill("");
  await each.press("Tab");
  await expect(each).not.toHaveValue("");

  // The item's Canadian price, converted, is on the line before anything is saved.
  const pallets = line.getByRole("group", { name: "Pallet charge" });
  await expect(pallets).toContainText("The item's $18.00 CAD is", { timeout: 20_000 });
  const price = pallets.getByLabel("Price per pallet ($ USD)");
  await expect(price).not.toHaveValue("18");
  // The C$ box beside it is the same price: typing in one changes the other.
  const priceInCad = pallets.getByLabel("The same price in C$");
  await priceInCad.fill("0");
  await expect(price).toHaveValue("0.00");
  await price.fill("12");
  await expect(priceInCad).not.toHaveValue("0");
  await expect(priceInCad).toHaveValue(/^\d+\.\d{2}$/);
  await expect(pallets).toContainText("About 4 pallets, $48.00 USD");
  await page.getByRole("button", { name: "Enter order" }).click();
  const heading = page.getByRole("heading", { name: /^Order \d+ entered$/ });
  await expect(heading).toBeVisible({ timeout: 20_000 });
  const orderNo = Number(/\d+/.exec((await heading.textContent()) ?? "")?.[0]);

  // On the saved order it is changed beside the charge, for that order only.
  await page.goto(`/orders/${orderNo}`);
  const row = page.getByRole("listitem").filter({ hasText: "Pallets, line 1 (estimate)" });
  await expect(row).toContainText("4 pallets × $12.00 USD", { timeout: 20_000 });
  await page.getByRole("button", { name: "Edit pallet price" }).click();
  const dialog = page.getByRole("dialog", { name: `Pallet price on order ${orderNo}` });
  await dialog.getByLabel("Line 1, price per pallet ($ USD)").fill("12.50");
  await expect(dialog).toContainText("About 4 pallets, $50.00 USD");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("4 pallets × $12.50 USD");
  await expect(row).toContainText(/\$50\.00 USD \(\$[\d.]+ CAD\)/);
});

test("a US state on a new customer makes the country US", async ({ page }) => {
  const code = testCode();
  await page.goto("/customers");
  await page.getByRole("button", { name: "New customer" }).click();
  const dialog = page.getByRole("dialog", { name: "New customer" });
  await dialog.getByLabel("Code", { exact: true }).fill(code.toLowerCase());
  await dialog.getByLabel("Name", { exact: true }).fill(`ZZ Statesider ${code}`);
  const country = dialog.getByRole("combobox", { name: "Country" });
  await expect(country).toContainText("Canada (CA)");
  await dialog.getByLabel("Province / state", { exact: true }).fill("wa");
  await expect(country).toContainText("United States (US)");
  await dialog.getByLabel("Province / state", { exact: true }).fill("bc");
  await expect(country).toContainText("Canada (CA)");
});
