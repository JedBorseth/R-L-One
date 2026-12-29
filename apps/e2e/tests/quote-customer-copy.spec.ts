import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newCustomer, newQuote, openMore, openQuote, rpc, sendTick } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

interface QuoteRead {
  readonly breaks: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>;
}

const per = (v: number) =>
  `$${v.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

test("the customer's copy carries bill to, ship to, refs, and the chosen breaks per M", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  await rpc(request, "updateCustomer", {
    code: customer.code,
    addressLines: ["1 ZZ Billing Road"],
    city: "Zedton",
    phone: "555-0100",
    email: "zz.accounts@example.com",
  });
  await rpc(request, "createDeliveryAddress", {
    customerCode: customer.code,
    name: "ZZ Warehouse",
    addressLines: ["9 ZZ Dock Lane"],
    city: "Zedport",
  });
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ copy",
  });
  const priced = await rpc<QuoteRead>(request, "getQuote", { quoteNo: quote.quoteNo });
  const breaks = priced.breaks.filter((b) => b.quantity > 0);
  expect(breaks.length).toBeGreaterThan(1);
  const [hidden, ...shown] = breaks;

  await openQuote(page, quote);
  // What the customer calls the item sits beside the title; it prints as "Your ref".
  await page.getByRole("textbox", { name: "Customer's name for it" }).fill("ZZ-PART-9");
  await page.getByRole("combobox", { name: "Ship to" }).click();
  // Each address shows where it is, so staff can tell which one they want.
  const warehouse = page.getByRole("option", { name: /ZZ Warehouse/ });
  await expect(warehouse).toContainText("9 ZZ Dock Lane, Zedport");
  await warehouse.click();
  // The closed field shows the address too, not only its name.
  await expect(page.getByRole("combobox", { name: "Ship to" })).toContainText("9 ZZ Dock Lane");
  const panel = await openMore(page, "Customer's copy");
  await panel.getByRole("textbox", { name: "Our ref (item #)" }).fill("ZZ200200.001");
  await panel.getByRole("combobox", { name: "Join" }).click();
  await page.getByRole("option", { name: "Stitched", exact: true }).click();
  await panel.getByRole("textbox", { name: "Printed" }).fill("2 colours");
  await panel.getByRole("combobox", { name: "Price per" }).click();
  await page.getByRole("option", { name: "per M (1,000)" }).click();
  await panel.getByRole("textbox", { name: "Attention" }).fill("ZZ Pat Buyer");
  // Customers send a PO: no approval line, so nothing to name on it (quote-pallet-charge.spec.ts).
  await expect(panel.getByRole("textbox", { name: "Approved by" })).toHaveCount(0);
  await sendTick(page, hidden!.quantity.toLocaleString("en-CA")).uncheck();
  await panel
    .getByRole("textbox", { name: "Note to the customer (top of the copy)" })
    .fill("ZZ thanks for the chance to quote");
  await panel.getByRole("textbox", { name: "Special instructions" }).fill("ZZ bundles of 25");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`Quote ${quote.reference} saved`)).toBeVisible();

  await page.getByRole("button", { name: "Print" }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}/print$`));
  const doc = page.getByRole("article", { name: "Customer quotation" });
  const billTo = doc.getByRole("region", { name: "Bill to" });
  await expect(billTo).toContainText("Attn: ZZ Pat Buyer");
  await expect(billTo).toContainText(customer.name);
  await expect(billTo).toContainText("1 ZZ Billing Road");
  const shipTo = doc.getByRole("region", { name: "Ship to" });
  await expect(shipTo).toContainText("ZZ Warehouse");
  await expect(shipTo).toContainText("9 ZZ Dock Lane");
  const account = doc.getByRole("definition");
  await expect(account.filter({ hasText: quote.reference })).toHaveCount(1);
  await expect(account.filter({ hasText: customer.code })).toHaveCount(1);
  await expect(account.filter({ hasText: "555-0100" })).toHaveCount(1);
  await expect(account.filter({ hasText: "zz.accounts@example.com" })).toHaveCount(1);
  await expect(doc).toContainText("ZZ thanks for the chance to quote");

  const table = doc.getByRole("table");
  await expect(table).toContainText("ZZ200200.001");
  await expect(table).toContainText("ZZ-PART-9");
  await expect(table).toContainText("Stitched");
  await expect(table).toContainText("2 colours");
  // The hidden break is left off; the rest print per thousand.
  await expect(
    table.getByRole("cell", { name: hidden!.quantity.toLocaleString("en-CA"), exact: true }),
  ).toHaveCount(0);
  for (const b of shown) {
    const row = table.getByRole("row").filter({
      has: page.getByRole("cell", { name: b.quantity.toLocaleString("en-CA"), exact: true }),
    });
    await expect(row).toContainText(per(b.unitPrice * 1000));
    await expect(row).toContainText("per M");
  }
  await expect(doc).toContainText("ZZ bundles of 25");
  await expect(doc.getByText(/cost|margin/i)).toHaveCount(0);
});

test("the copy's Printed column agrees with the description, and the size prints once", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  // A slotted box as it starts: 12 × 9 × 13 inside, printed one colour at 25% coverage.
  const quote = await newQuote(request, { quoteType: "slotted", customerCode: customer.code });
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const table = page.getByRole("article", { name: "Customer quotation" }).getByRole("table");
  await expect(table).toContainText("Printed 1 colour, 25% coverage", { timeout: 15_000 });
  // The Printed column says so too, not PLAIN.
  await expect(table.getByRole("cell", { name: "1 colour", exact: true })).toHaveCount(1);
  await expect(table).not.toContainText("PLAIN");
  // The size in full ("… 12 × 9 × 13 in ID (outside …)"), not again as "12 × 9 × 13 ID".
  await expect(table).toContainText("12 × 9 × 13 in ID (outside");
  await expect(table).not.toContainText("12 × 9 × 13 ID");
});

test("the copy prints our company details under the logo, and not the sheet we order", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "slotted", customerCode: customer.code });
  // A custom ordered sheet, 2 up: staff see it under Sheets to order; the customer doesn't.
  const saved = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...saved.inputs,
      orderSheets: [{ auto: false, sheetW: 80, sheetL: 100, up: 2, oversPct: null }],
    },
  });
  const company = await rpc<{ name: string; phone: string }>(request, "getCompanySettings", null);
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const doc = page.getByRole("article", { name: "Customer quotation" });
  const from = doc.getByLabel("From", { exact: true });
  await expect(from).toContainText(company.name);
  if (company.phone) await expect(from).toContainText(`Phone ${company.phone}`);
  const table = doc.getByRole("table");
  await expect(table).toContainText("12 × 9 × 13 in ID (outside", { timeout: 15_000 });
  await expect(table).not.toContainText("80 × 100");
});
