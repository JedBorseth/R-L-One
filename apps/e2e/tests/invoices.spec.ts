import type { Page } from "@playwright/test";
import { canSeedSql, sql } from "./db.ts";
import { expect, type Rpc, rpcOf, test } from "./fixtures.ts";
import { chooseInvoiceCustomer, openManualInvoice } from "./invoice-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";
import { testCode } from "./test-codes.ts";

// Each test loads a year of invoices on a shared dev stack; allow for a busy server.
test.setTimeout(60_000);

/** A fresh ZZ customer with two manual invoices to issue. */
async function makeInvoices(rpc: Rpc) {
  const code = testCode();
  // Zero-rated: an invoice cannot be issued without a tax code, and these totals carry no tax.
  const tax = await newTaxCode(rpc, 0);
  await rpc.createCustomer({
    code,
    name: `ZZ Invoice Test ${code}`,
    taxCode: tax.code,
    addressLines: ["1 Test Lane", "Testville"],
    postcode: "Z0Z 0Z0",
  });
  const invoiceNos: Array<number> = [];
  for (const [i, price] of [0.55, 0.62].entries()) {
    const invoice = await rpc.createManualInvoice({
      customerCode: code,
      customerPo: `ZZPO-${code}-${i}`,
      lines: [
        { description: "ZZ test carton", quantity: 1000, price },
        { description: "ZZ test tooling", quantity: 1, price: 50 },
      ],
    });
    invoiceNos.push(invoice.invoiceNo);
  }
  return { code, invoiceNos };
}

/** Opens the register and narrows it to one customer through the search box. */
async function openRegister(page: Page, search: string, path = "/invoices") {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Invoices", level: 1 })).toBeVisible();
  // The list renders in the browser only: once the table shows, React has hydrated.
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByLabel("Search").fill(search);
}

/** The register row of one document (a credit note's row also shows the invoice it credits). */
const rowOf = (page: Page, invoiceNo: number) =>
  page
    .getByRole("row")
    .filter({ has: page.getByLabel(`Select invoice ${invoiceNo}`, { exact: true }) });

test("shows headline figures, the monthly chart and the register", async ({ page }) => {
  await page.goto("/invoices");
  await expect(page.getByText("To issue").first()).toBeVisible();
  await expect(page.getByText("Awaiting QuickBooks posting")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Invoiced by month" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /All/ })).toHaveAttribute("data-state", "active");
  await expect(page.getByRole("table")).toBeVisible();
});

test("opens an invoice in a side sheet, with no way to send it to the customer", async ({
  page,
  rpc,
}) => {
  const { code, invoiceNos } = await makeInvoices(rpc);
  const [first] = invoiceNos as [number, number];
  await openRegister(page, code);
  await expect(page.getByRole("row").filter({ hasText: code })).toHaveCount(2);

  await rowOf(page, first).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: `Manual invoice ${first}` })).toBeVisible();
  await expect(sheet.getByText("Bill to")).toBeVisible();
  await expect(sheet.getByText("1 Test Lane")).toBeVisible();
  await expect(sheet.getByText("ZZ test carton")).toBeVisible();
  await expect(sheet.getByText("Waiting on accounting")).toBeVisible();
  await expect(sheet.getByRole("button", { name: /email|send/i })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`invoice=${first}`));

  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page).not.toHaveURL(/invoice=/);
});

test("links from the invoice sheet to the invoice's own page", async ({ page, rpc }) => {
  const { code, invoiceNos } = await makeInvoices(rpc);
  const [first] = invoiceNos as [number, number];
  await openRegister(page, code);
  await rowOf(page, first).click();
  await page.getByRole("dialog").getByRole("link", { name: "Open full page" }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${first}$`));
});

test("issues a batch, then marks it posted to QuickBooks", async ({ page, rpc }) => {
  const { code, invoiceNos } = await makeInvoices(rpc);
  await openRegister(page, code);

  for (const no of invoiceNos) await page.getByLabel(`Select invoice ${no}`).check();
  const bar = page.getByRole("toolbar", { name: "Selected invoices" });
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: /Issue/ }).click();

  const confirm = page.getByRole("dialog");
  await expect(confirm.getByRole("heading", { name: "Issue 2 documents?" })).toBeVisible();
  await confirm.getByRole("button", { name: "Issue" }).click();
  await expect(confirm).toBeHidden();
  for (const no of invoiceNos) await expect(rowOf(page, no)).toContainText("Issued");
  await expect(bar).toBeHidden();

  for (const no of invoiceNos) await page.getByLabel(`Select invoice ${no}`).check();
  await bar.getByRole("button", { name: /Mark posted/ }).click();
  await confirm.getByLabel("QuickBooks reference").fill(`ZZ-${code}`);
  await confirm.getByRole("button", { name: "Mark posted" }).click();
  await expect(confirm).toBeHidden();
  for (const no of invoiceNos) await expect(rowOf(page, no)).toContainText("Posted");

  // Posted, but not yet sent to the customers: they can be picked once more, to mark them sent.
  for (const no of invoiceNos) await page.getByLabel(`Select invoice ${no}`).check();
  await bar.getByRole("button", { name: /Mark sent/ }).click();
  await confirm.getByRole("button", { name: "Mark sent" }).click();
  await expect(confirm).toBeHidden();

  // Posted documents have no next step: they can only be printed or emailed again.
  await page.getByLabel(`Select invoice ${invoiceNos[0]}`).check();
  await expect(bar.getByRole("button", { name: /Issue/ })).toBeDisabled();
  await expect(bar.getByRole("button", { name: /Mark posted/ })).toBeDisabled();
  await expect(bar.getByRole("button", { name: "Email" })).toBeEnabled();
});

test("the status tabs filter the register", async ({ page, rpc }) => {
  const { code, invoiceNos } = await makeInvoices(rpc);
  await openRegister(page, code, "/invoices?view=post");
  await expect(page.getByRole("tab", { name: /Awaiting posting/ })).toHaveAttribute(
    "data-state",
    "active",
  );
  await expect(page.getByText("No invoices match")).toBeVisible();

  await page.getByRole("tab", { name: /To issue/ }).click();
  await expect(page).toHaveURL(/view=issue/);
  for (const no of invoiceNos) await expect(rowOf(page, no)).toBeVisible();
});

test("creates a manual invoice from the register", async ({ page, rpc }) => {
  const code = testCode();
  await rpc.createCustomer({
    code,
    name: `ZZ Manual Invoice ${code}`,
    addressLines: ["1 Test Lane"],
    postcode: "Z0Z 0Z0",
  });
  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible();

  await openManualInvoice(page);
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);

  await dialog.getByLabel("Description, line 1").fill("ZZ cutting die");
  await dialog.getByLabel("Quantity, line 1").fill("1");
  await dialog.getByLabel("Price, line 1").fill("125");
  await dialog.getByRole("button", { name: "Add line" }).click();
  await dialog.getByLabel("Description, line 2").fill("ZZ printing plates");
  await dialog.getByLabel("Quantity, line 2").fill("2000");
  await dialog.getByLabel("Price, line 2").fill("40");
  await dialog.getByRole("combobox", { name: "Price per, line 2" }).click();
  await page.getByRole("option", { name: "Per 1,000", exact: true }).click();
  await dialog.getByLabel("Customer PO").fill(`ZZPO-${code}`);
  // 125 + 2000 / 1000 x 40; the made-up account has no tax code.
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("205.00");

  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog).toBeHidden();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: /^Manual invoice \d+/ })).toBeVisible();
  await expect(sheet.getByText("ZZ cutting die")).toBeVisible();
  await expect(sheet.getByText("ZZ printing plates")).toBeVisible();
  await expect(sheet.getByText(`ZZPO-${code}`)).toBeVisible();
  await expect(page).toHaveURL(/invoice=7\d{5}/);
});

test("reaches an invoice older than the register's 12 months by its date", async ({
  page,
  rpc,
}) => {
  const { code, invoiceNos } = await makeInvoices(rpc);
  const old = invoiceNos[0]!;
  await rpc.issueInvoices({ invoiceNos: [old], invoiceDate: "2020-03-02" });
  await rpc.markInvoicesPosted({ invoiceNos: [old], postingRef: "ZZ-OLD" });

  // The other one is dated today: the register has it and not the old one.
  await openRegister(page, code);
  await expect(rowOf(page, invoiceNos[1]!)).toBeVisible();
  await expect(rowOf(page, old)).toHaveCount(0);

  await page.getByLabel("Dated from").fill("2020-03-01");
  await page.getByLabel("Dated to").fill("2020-03-31");
  await expect(page).toHaveURL(/from=2020-03-01.*to=2020-03-31/);
  await expect(rowOf(page, old)).toBeVisible();
  await expect(rowOf(page, invoiceNos[1]!)).toHaveCount(0);

  await page.getByRole("link", { name: "Show the last 12 months" }).click();
  await expect(rowOf(page, invoiceNos[1]!)).toBeVisible();
});

test("names each tax code on a manual invoice and warns about one with no rate", async ({
  page,
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const { request } = page;
  const rated = await newTaxCode(rpcOf(request), 5);
  // Like a code imported from OrderlineBOX: no description and no rate. Setup refuses a tax
  // code without a rate, so only the importer (here, SQL) makes one.
  const unrated = testCode("TX", 10);
  await sql(
    `INSERT INTO reference_codes (kind, code, description, attributes)
     VALUES ('tax_code', $1, '', '{}')`,
    [unrated],
  );
  const code = testCode();
  await rpcOf(request).createCustomer({
    code,
    name: `ZZ Tax Label ${code}`,
    taxCode: unrated,
    addressLines: ["1 Test Lane"],
    postcode: "Z0Z 0Z0",
  });

  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible();
  await openManualInvoice(page);
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);

  // The customer's code has no rate: it says so rather than passing for 0%.
  const taxPicker = dialog.getByRole("combobox", { name: "Tax code, line 1" });
  await expect(taxPicker).toHaveText(`${unrated} · no rate set`);
  const warning = dialog.getByTestId("manual-invoice-tax-warning");
  await expect(warning).toContainText(`Tax code ${unrated} has no rate set`);
  await expect(warning).toContainText("Setup > Codes");

  // A code with a rate reads by its description, and the warning goes.
  await taxPicker.click();
  await page.getByRole("option", { name: rated.label, exact: true }).click();
  await expect(taxPicker).toHaveText(rated.label);
  await expect(warning).toBeHidden();

  // The cost column explains itself.
  await dialog.getByRole("button", { name: "Cost", exact: true }).hover();
  await expect(page.getByRole("tooltip")).toContainText("Not printed on the invoice");
});

test("voids a pending manual invoice after asking for a reason", async ({ page, rpc }) => {
  const { code, invoiceNos } = await makeInvoices(rpc);
  const [first] = invoiceNos as [number, number];
  await openRegister(page, code);
  await rowOf(page, first).click();
  const sheet = page.getByRole("dialog", { name: `Manual invoice ${first}` });
  await expect(sheet.getByRole("heading", { name: `Manual invoice ${first}` })).toBeVisible();
  // A pending invoice is voided, not credited.
  await expect(sheet.getByRole("button", { name: "Raise credit note" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Void" }).click();

  const confirm = page.getByRole("dialog", { name: /^Void/ });
  await expect(
    confirm.getByRole("heading", { name: `Void manual invoice ${first}?` }),
  ).toBeVisible();
  await confirm.getByRole("button", { name: "Void manual invoice" }).click();
  await expect(confirm.getByRole("alert")).toContainText("Say why");
  await confirm.getByLabel("Reason").fill("ZZ raised against the wrong account");
  await confirm.getByRole("button", { name: "Void manual invoice" }).click();
  await expect(confirm).toBeHidden();

  await expect(sheet.getByText("Void: ZZ raised against the wrong account")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Void" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(rowOf(page, first)).toContainText("Void");
});

test("raises credit notes against an issued invoice, never more than was invoiced", async ({
  page,
  rpc,
}) => {
  const { code, invoiceNos } = await makeInvoices(rpc);
  const [first] = invoiceNos as [number, number];
  await rpc.issueInvoices({ invoiceNos: [first] });

  // From the invoice page: credit part of the first line.
  await page.goto(`/invoices/${first}`);
  await page.getByRole("button", { name: "Raise credit note" }).click();
  const dialog = page.getByRole("dialog", { name: "Raise credit note" });
  await expect(dialog.getByText("ZZ test carton")).toBeVisible();
  await dialog.getByLabel("Quantity to credit on line 1").fill("400");
  // 400 of 1,000 cartons at 0.55 each.
  await expect(dialog.getByTestId("credit-total")).toContainText("220.00");
  await dialog.getByRole("button", { name: "Raise credit note" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Say why");
  await dialog.getByLabel("Reason").fill("ZZ 400 cartons damaged");
  await dialog.getByRole("button", { name: "Raise credit note" }).click();

  await expect(page).toHaveURL(/\/invoices\/9\d{5}$/);
  await expect(page.getByRole("heading", { name: /Credit note 9\d{5}/ })).toBeVisible();
  await expect(page.getByText("ZZ 400 cartons damaged")).toBeVisible();
  await expect(page.getByRole("link", { name: String(first), exact: true }).first()).toBeVisible();
  // A pending credit note can be voided but not credited.
  await expect(page.getByRole("button", { name: "Raise credit note" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Void" })).toBeVisible();

  // From the side sheet: credit what is left, which is 600 cartons and the tooling.
  await openRegister(page, code);
  await rowOf(page, first).click();
  const sheet = page.getByRole("dialog", { name: `Manual invoice ${first}` });
  await expect(sheet.getByText("Credit notes against this invoice")).toBeVisible();
  await sheet.getByRole("button", { name: "Raise credit note" }).click();
  const second = page.getByRole("dialog", { name: "Raise credit note" });
  await second.getByLabel("Quantity to credit on line 1").fill("601");
  await second.getByLabel("Reason").fill("ZZ rest of the order returned");
  await expect(second.getByTestId("credit-unusable")).toContainText("only 600 left to credit");
  await expect(second.getByRole("button", { name: "Raise credit note" })).toBeDisabled();

  await second.getByRole("button", { name: "Credit everything left" }).click();
  await expect(second.getByLabel("Quantity to credit on line 1")).toHaveValue("600");
  await expect(second.getByLabel("Quantity to credit on line 2")).toHaveValue("1");
  // 600 x 0.55 + 50 tooling.
  await expect(second.getByTestId("credit-total")).toContainText("380.00");
  await second.getByRole("button", { name: "Raise credit note" }).click();
  await expect(second).toBeHidden();
  await expect(page.getByRole("heading", { name: /^Credit note 9\d{5}/ })).toBeVisible();
});
