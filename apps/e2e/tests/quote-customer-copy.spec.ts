import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { between, downloadPdf as customerCopy } from "./pdf-text.ts";
import { newCustomer, newQuote, openMore, openQuote, rpc, sendTick } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

interface QuoteRead {
  readonly breaks: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>;
}

/** A price row of the copy's table: the quantity, then its price. */
const priceRow = (quantity: number) => new RegExp(`(^| )${quantity.toLocaleString("en-CA")} \\$`);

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
  const { text } = await customerCopy(page);
  const billTo = between(text, "BILL TO", "SHIP TO");
  expect(billTo).toContain("Attn: ZZ Pat Buyer");
  expect(billTo).toContain(customer.name);
  expect(billTo).toContain("1 ZZ Billing Road");
  const shipTo = between(text, "SHIP TO", "Date");
  expect(shipTo).toContain("ZZ Warehouse");
  expect(shipTo).toContain("9 ZZ Dock Lane");
  expect(text).toContain(`Quote # ${quote.reference}`);
  expect(text).toContain(`Account number ${customer.code}`);
  expect(text).toContain("Phone 555-0100");
  expect(text).toContain("Email zz.accounts@example.com");
  expect(text).toContain("ZZ thanks for the chance to quote");

  expect(text).toContain("ZZ200200.001");
  expect(text).toContain("ZZ-PART-9");
  expect(text).toContain("Stitched");
  expect(text).toContain("2 colours");
  // The hidden break is left off; the rest print per thousand.
  expect(text).not.toMatch(priceRow(hidden!.quantity));
  for (const b of shown) {
    expect(text).toContain(
      `${b.quantity.toLocaleString("en-CA")} ${per(b.unitPrice * 1000)} per M`,
    );
  }
  expect(text).toContain("ZZ bundles of 25");
  expect(text).not.toMatch(/cost|margin/i);
});

test("downloading a draft asks if it went to the customer, and marks it sent", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const link = page.getByRole("link", { name: "Download PDF" });
  await expect(link).toBeVisible({ timeout: 30_000 });
  await link.click();
  const ask = page.getByRole("dialog", {
    name: `Did quote ${quote.reference} go to the customer?`,
  });
  // Handed over: a name will do, no email address.
  await ask.getByRole("combobox", { name: "How" }).click();
  await page.getByRole("option", { name: "In person" }).click();
  await ask.getByRole("textbox", { name: /^Sent to/ }).fill("ZZ Pat Buyer");
  await ask.getByRole("button", { name: "Mark sent" }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mark sent" })).toHaveCount(0);

  await page.goto(`/quotes/${quote.quoteNo}?tab=history`);
  const log = page.getByRole("list", { name: "Sent log" });
  await expect(log).toContainText("ZZ Pat Buyer");
  await expect(log).toContainText("In person");
});

test("the copy's Printed column agrees with the description, and the size prints once", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  // A slotted box as it starts: 12 × 9 × 13 inside, printed one colour at 25% coverage.
  const quote = await newQuote(request, { quoteType: "slotted", customerCode: customer.code });
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const { text } = await customerCopy(page);
  expect(text).toContain("Printed 1 colour, 25% coverage");
  // The Printed column says so too, not PLAIN.
  expect(text).toMatch(/1 colour(?!, 25%)/);
  expect(text).not.toContain("PLAIN");
  // The size in full ("… 12 × 9 × 13 in ID (outside …)"), not again as "12 × 9 × 13 ID".
  expect(text).toContain("12 × 9 × 13 in ID (outside");
  expect(text).not.toContain("12 × 9 × 13 ID");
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
  const { text } = await customerCopy(page);
  // Under the logo, before the title.
  const from = between(text, "", "QUOTATION");
  expect(from).toContain(company.name);
  if (company.phone) expect(from).toContain(`Phone ${company.phone}`);
  expect(text).toContain("12 × 9 × 13 in ID (outside");
  expect(text).not.toContain("80 × 100");
});
