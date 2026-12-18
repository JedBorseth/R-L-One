import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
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
  readonly currencyCode: string;
  readonly exchangeRate: number | null;
  readonly lines: ReadonlyArray<{ readonly price: number; readonly currencyCode: string }>;
}

/** Rounded as quotes round US$ unit prices: 3 decimals under $10, else 2. */
const roundUnitPrice = (v: number) =>
  v < 10 ? Math.round(v * 1000) / 1000 : Math.round(v * 100) / 100;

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
  const created = await rpc<{ order: SavedOrder }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(15),
    customerPo: `ZZPO-${code}`,
  });
  const order = created.order;
  // The C$1.50 break ÷ the divisor the order was entered at.
  expect(order.currencyCode).toBe("USD");
  expect(order.exchangeRate).toBeGreaterThan(0);
  const usd = roundUnitPrice(1.5 / order.exchangeRate!);
  expect(order.lines[0]!.price).toBeCloseTo(usd, 3);

  await page.goto(`/orders/${order.orderNo}`);
  await expect(page.getByTestId("order-currency")).toHaveText("In USD", { timeout: 20_000 });
  await expect(page.getByTestId("order-rate")).toContainText("USD at C$");
  await expect(page.getByTestId("order-rate")).toContainText("= US$1");

  // Invoiced ahead from the manual invoice dialog: the order is listed in US dollars.
  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "New manual invoice" }).click();
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await dialog.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await page.getByRole("option", { name: new RegExp(code) }).click();
  await dialog.getByRole("combobox", { name: "Our order no." }).click();
  const option = page.getByRole("option", { name: new RegExp(`^${order.orderNo}`) });
  await expect(option).toContainText("USD");
  await option.click();
  await expect(dialog.getByLabel("Quantity, line 1")).toHaveValue("1000");
  await dialog.getByRole("button", { name: /invoice$/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const invoices = await rpc<
    ReadonlyArray<{ readonly currencyCode: string; readonly exchangeRate: number | null }>
  >(request, "listInvoices", { customerCode: code, salesOrderNo: order.orderNo });
  expect(invoices).toHaveLength(1);
  expect(invoices[0]).toMatchObject({ currencyCode: "USD", exchangeRate: order.exchangeRate });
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
