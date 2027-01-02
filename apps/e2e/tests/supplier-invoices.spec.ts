import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { openCommandMenu } from "./command-menu.ts";
import { addDays, businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { addCode, closeWith, newTaxCode } from "./records.ts";
import { choose, contains, fillIn, openDialog, openPage, press, rowWith, says } from "./screen.ts";

/**
 * Supplier returns (PCKt001err and report PCKp062), supplier invoice matching (PCKt017), the
 * receipts no invoice covers (PCKp066) and the order book's invoice columns (PCKt008).
 * ZZ data only.
 */

interface Received {
  readonly supplierCode: string;
  readonly poNo: number;
  readonly grnNo: number;
}

/** A new supplier, a sundry PO of 10 at 2.50 from it, and a receipt of all 10. */
async function receivedPo(rpc: Rpc): Promise<Received> {
  const supplierCode = testCode(10);
  await rpc.createSupplier({ code: supplierCode, name: `ZZ Supplier ${supplierCode}` });
  const po = await rpc.createPurchaseOrder({
    type: "sundry",
    supplierCode,
    lines: [
      {
        description: "ZZ stretch wrap",
        quantity: 10,
        unitCode: "EAC",
        price: 2.5,
        dueOn: businessDaysFromToday(3),
      },
    ],
  });
  const grn = await rpc.receiveGoods({
    poNo: po.poNo,
    supplierAdviceNo: "ZZADV-9",
    lines: [{ poLineId: po.lines[0]!.id, quantity: 10 }],
  });
  return { supplierCode, poNo: po.poNo, grnNo: grn.grnNo };
}

/**
 * A date for a supplier's invoice. finance.spec.ts closes accounting periods on the same stack,
 * while these run, and an invoice dated in a closed one counts in the open one instead, with a
 * note that says so: so well past the open one.
 */
async function openDate(rpc: Rpc) {
  const { current } = await rpc.getAccountingCalendar();
  const today = businessDaysFromToday(0);
  const from = current && current.startsOn > today ? current.startsOn : today;
  return addDays(from, 400);
}

/** The bills and credits are dated far ahead (`openDate`), which is asked about. */
const sayYes = (page: Page) => page.getByRole("button", { name: "Yes, save it" }).click();

test("returns goods to the supplier from the receipt, and the PO line is expected again", async ({
  page,
  rpc,
}) => {
  const r = await receivedPo(rpc);
  await page.goto(`/goods-in/${r.grnNo}`);
  await expect(page.getByRole("heading", { name: `Goods received note ${r.grnNo}` })).toBeVisible();
  // The returns list loads in the browser: once it shows, the page is interactive.
  await expect(
    page.getByText("Nothing from this receipt has gone back to the supplier."),
  ).toBeVisible();
  const dialog = await openDialog(page, "Return PO line 1 to supplier", "Return to supplier");
  await expect(dialog).toBeVisible();
  await fillIn(dialog, { "Quantity returned": "4", Reason: "ZZ wrong gauge" });
  await dialog.getByRole("checkbox", { name: "The supplier sends them again" }).click();
  await closeWith(dialog, "Return goods");

  const returned = rowWith(page, "ZZ wrong gauge");
  await expect(returned).toBeVisible();
  await expect(returned).toContainText("To be sent again");

  // Its returns note goes back to the supplier with the goods.
  await returned.getByRole("link", { name: /^Returns note \d+$/ }).click();
  const note = page.getByRole("article", { name: /^Returns note \d+$/ });
  await expect(note).toBeVisible();
  await says(
    note,
    `ZZ Supplier ${r.supplierCode}`,
    `${r.poNo} line 1`,
    "ZZADV-9",
    "ZZ wrong gauge",
    "4 pcs",
    "Please send a replacement",
  );
  await expect(page.getByRole("button", { name: /Print/ })).toBeVisible();
  await page.goBack();

  // The Supplier returns report lists it.
  await openPage(page, `/reports/supplier-returns?supplier=${r.supplierCode}`, "Supplier returns");
  const row = rowWith(page, "ZZ wrong gauge");
  await expect(row).toBeVisible();
  await says(row, `${r.poNo}/1`, "$10.00");

  // Recorded by mistake: cancelled on the receipt, and off the report.
  await page.goto(`/goods-in/${r.grnNo}`);
  const cancel = await openDialog(returned, /^Cancel return \d+$/, /^Cancel return \d+\?$/, {
    timeout: 30_000,
  });
  await cancel.getByLabel("Reason").fill("ZZ wrong receipt");
  await closeWith(cancel, "Cancel return");
  await says(rowWith(page, "ZZ wrong receipt"), "Cancelled");
  await page.goto(`/reports/supplier-returns?supplier=${r.supplierCode}`);
  await expect(page.getByText("Nothing was returned to a supplier on these dates.")).toBeVisible();
});

test("allocates a supplier invoice to part of a receipt with a delivery charge, then posts it", async ({
  page,
  rpc,
}) => {
  const r = await receivedPo(rpc);
  const invoiceNo = `ZZINV-${testCode(8)}`;
  const invoiceDate = await openDate(rpc);

  await openPage(
    page,
    `/supplier-invoices/new?supplier=${r.supplierCode}`,
    "Allocate supplier invoice",
  );
  // The receipts render in the browser only: once they show, the page is interactive.
  const tick = page.getByRole("checkbox", { name: `Allocate GRN ${r.grnNo} line 1` });
  await expect(tick).toBeVisible();
  await fillIn(page, {
    "Supplier invoice no.": invoiceNo,
    "Invoice date": invoiceDate,
    "Internal ref": "ZZREF-1",
  });
  await tick.click();
  await expect(tick).toBeChecked();
  await page.getByLabel(`Quantity to allocate, GRN ${r.grnNo} line 1`).fill("4");
  await page.getByLabel(`Invoiced value, GRN ${r.grnNo} line 1`).fill("10.40");
  await press(page, "Add charge");
  await fillIn(page, { "Charge description, 1": "ZZ delivery", "Charge value, 1": "15" });
  await expect(page.getByTestId("allocation-totals")).toContainText("$25.40");
  await page.getByRole("checkbox", { name: "Accept the difference from the PO prices" }).click();
  await press(page, "Allocate invoice");
  await sayYes(page);

  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible();
  await says(page.getByRole("navigation", { name: "breadcrumb" }), `Invoice ${invoiceNo}`);
  // Neither line was given an account: accounting is told before it keys the invoice.
  await expect(page.getByRole("note").filter({ hasText: "no expense account" })).toBeVisible();
  await expect(rowWith(page, "ZZ delivery")).toContainText("$15.00");
  await says(rowWith(page, "ZZ stretch wrap"), "$10.40");

  // Accounting's file: a row for the receipt and one for the charge.
  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}`);
  await expect(rowWith(page, invoiceNo)).toBeVisible();
  const exporting = await openDialog(page, "Export CSV", "Export supplier invoices");
  await expect(exporting.getByLabel("Note these as given to accounting")).toBeChecked();
  const downloading = page.waitForEvent("download");
  await press(exporting, "Download CSV");
  const csv = await readFile(await (await downloading).path(), "utf8");
  const rows = csv.trim().split(/\r?\n/);
  expect(rows).toHaveLength(3);
  expect(rows[0]).toContain("Invoiced Value");
  expect(rows[1]).toContain("ZZ stretch wrap");
  expect(rows[2]).toContain("ZZ delivery");

  // ⌘K finds it by the supplier's number.
  const { menu, input } = await openCommandMenu(page);
  await input.fill(invoiceNo);
  await says(
    menu.getByRole("group", { name: "Supplier invoices" }).getByRole("option"),
    `ZZ Supplier ${r.supplierCode}`,
  );

  // 6 of the receipt are still waiting for an invoice.
  await openPage(
    page,
    `/reports/unallocated-purchase-receipts?supplier=${r.supplierCode}&asOf=${invoiceDate}`,
    "Unmatched receipts and supplier invoices",
  );
  const waiting = rowWith(page, `${r.poNo}/1`);
  await expect(waiting).toBeVisible();
  await expect(waiting).toContainText("$15.00");

  // The 40 cents over the PO price and the delivery charge, with the supplier's total.
  await page.goto(`/reports/supplier-price-differences?supplier=${r.supplierCode}`);
  const over = rowWith(page, `${r.poNo}/1`);
  await expect(over).toContainText("$0.40");
  await expect(rowWith(page, "ZZ delivery")).toContainText("$15.00");
  // The Canadian total stays in view, whatever else is left out to fit.
  await expect(page.getByRole("columnheader", { name: "Difference (CAD)" })).toBeVisible();
  await expect(rowWith(page, /^Total/)).toContainText("$15.40");

  // The order book shows the invoice on the line, not yet complete.
  // Wide enough for the invoice column, which a narrower screen leaves out to fit.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/po-lines?supplier=${r.supplierCode}&all=true`);
  const bookRow = rowWith(page, `${r.poNo}/1`);
  await expect(bookRow).toContainText(invoiceNo);

  // Posted once accounting has keyed it: it no longer changes.
  await bookRow.getByRole("link", { name: invoiceNo }).click();
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible();
  const postDialog = await openDialog(page, "Mark posted", `Mark invoice ${invoiceNo} posted?`);
  await expect(postDialog).toBeVisible();
  await postDialog.getByLabel("Accounting reference").fill("ZZQBO-7");
  await press(postDialog, "Mark posted");
  await expect(page.getByText(/reference ZZQBO-7/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Clear/ })).toHaveCount(0);

  // Posted by mistake: undone with a reason, it can change again.
  const undoDialog = await openDialog(page, "Undo posting", `Undo posting invoice ${invoiceNo}?`);
  await undoDialog.getByLabel("Reason").fill("ZZ not in QuickBooks yet");
  await closeWith(undoDialog, "Undo posting");
  await expect(page.getByText(/ZZ not in QuickBooks yet/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Clear/ }).first()).toBeVisible();

  // Keyed in again, in another case: the page says the invoice is already entered.
  await openPage(
    page,
    `/supplier-invoices/new?supplier=${r.supplierCode}`,
    "Allocate supplier invoice",
  );
  // The receipts load in the browser: once they show, the page reacts to typing.
  await expect(page.getByRole("heading", { name: "Receipts not yet invoiced" })).toBeVisible();
  await page.getByLabel("Supplier invoice no.").fill(` ${invoiceNo.toLowerCase()} `);
  await says(page.getByRole("status").filter({ hasText: "already entered" }), invoiceNo);
});

test("keys a bill to its accounts, corrects it, and posts it with another by due date", async ({
  page,
  rpc,
}) => {
  const r = await receivedPo(rpc);
  await rpc.updateSupplier({
    code: r.supplierCode,
    defaultNominal: "ZZ5000",
    paymentTerms: "Net 30",
  });
  const chargeCode = testCode(12);
  await addCode(rpc, "supplier_charge", chargeCode, `ZZ freight ${chargeCode}`, {
    nominal: "ZZ5400",
  });

  // The supplier is found by name.
  await page.goto("/supplier-invoices/new");
  const picker = page.getByRole("combobox", { name: "Supplier", exact: true });
  const option = page.getByRole("option", { name: new RegExp(r.supplierCode) });
  await expect(async () => {
    if (!(await option.isVisible())) await picker.click({ timeout: 1000 });
    await page
      .getByPlaceholder("Search supplier name or code…")
      .fill(`ZZ Supplier ${r.supplierCode}`, { timeout: 1000 });
    await expect(option).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await option.click();
  await expect(picker).toContainText(`ZZ Supplier ${r.supplierCode}`);

  // Terms fill the due date; the supplier's account and the charge's fill the lines.
  const invoiceNo = `ZZBILL-${testCode(8)}`;
  await page.getByLabel("Supplier invoice no.").fill(invoiceNo);
  const invoiceDate = await openDate(rpc);
  await page.getByLabel("Invoice date").fill(invoiceDate);
  await expect(page.getByLabel("Due date")).toHaveValue(shownDate(addDays(invoiceDate, 30)));
  await page.getByRole("checkbox", { name: `Allocate GRN ${r.grnNo} line 1` }).click();
  await expect(page.getByLabel(`Expense account, GRN ${r.grnNo} line 1`)).toHaveValue("ZZ5000");
  await press(page, "Add charge");
  await choose(page, "Charge type, 1", `ZZ freight ${chargeCode}`);
  await expect(page.getByLabel("Charge description, 1")).toHaveValue(`ZZ freight ${chargeCode}`);
  await expect(page.getByLabel("Expense account, charge 1")).toHaveValue("ZZ5400");
  await page.getByLabel("Charge value, 1").fill("15");
  await press(page, "Allocate invoice");
  await sayYes(page);
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible();

  // A mistyped number and account are corrected, not keyed again.
  const edit = await openDialog(page, "Edit", `Edit supplier invoice ${invoiceNo}`, {
    exact: true,
  });
  await expect(edit).toBeVisible();
  await fillIn(edit, {
    "Supplier invoice no.": `${invoiceNo}A`,
    "Expense account, line 1": "ZZ5100",
  });
  await closeWith(edit, "Save");
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}A` })).toBeVisible();

  // Another bill, due later: only the first is due by the day asked for.
  const later = `ZZLATER-${testCode(8)}`;
  await rpc.allocatePurchaseInvoice({
    supplierCode: r.supplierCode,
    invoiceNo: later,
    invoiceDate: addDays(invoiceDate, 60),
    receipts: [],
    charges: [{ description: "ZZ setup", value: 5 }],
  });
  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}&due=${addDays(invoiceDate, 45)}`);
  const totals = page.getByTestId("supplier-invoice-totals");
  await says(totals, "1 invoice due by", "$40.00");
  await expect(rowWith(page, later)).toHaveCount(0);

  // Both posted together, with one reference and a file of their lines.
  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}`);
  const all = page.getByRole("checkbox", { name: "Select all supplier invoices not posted" });
  await expect(rowWith(page, later)).toBeVisible();
  await all.click();
  const bar = page.getByRole("toolbar", { name: "Selected supplier invoices" });
  await expect(bar).toContainText("2 selected");
  const post = await openDialog(bar, "Mark posted", "Mark 2 supplier invoices posted?");
  await post.getByLabel("Accounting reference").fill("ZZBATCH-1");
  const downloading = page.waitForEvent("download");
  await press(post, "Mark posted");
  const csv = await readFile(await (await downloading).path(), "utf8");
  contains(csv, "ZZ5100", "ZZ5400");
  await expect(post).toBeHidden();
  await expect(bar).toHaveCount(0);
  await expect(rowWith(page, "Posted")).toHaveCount(2);
});

test("bills a PO's charge and its duty with tax, and records the supplier's credit note", async ({
  page,
  rpc,
}) => {
  const r = await receivedPo(rpc);
  const invoiceDate = await openDate(rpc);
  await rpc.setPurchaseOrderCharges({
    poNo: r.poNo,
    charges: [{ description: "ZZ tariff", value: 5 }],
  });
  const { code: taxCode } = await newTaxCode(rpc, 10);

  // The PO's own charge waits on the supplier's next invoice.
  const invoiceNo = `ZZTAX-${testCode(8)}`;
  await page.goto(`/supplier-invoices/new?supplier=${r.supplierCode}`);
  const bill = page.getByRole("button", { name: `Bill ZZ tariff on PO ${r.poNo}` });
  await expect(bill).toBeVisible();
  await fillIn(page, { "Supplier invoice no.": invoiceNo, "Invoice date": invoiceDate });
  await page.getByRole("checkbox", { name: `Allocate GRN ${r.grnNo} line 1` }).click();
  await bill.click();
  await expect(page.getByLabel("Charge value, 1")).toHaveValue("5.00");
  await press(page, "Add tax");
  await choose(page, "Tax code, 1", new RegExp(`^${taxCode}`));
  // 25.00 of goods and the 5.00, and a tenth of both.
  await expect(page.getByTestId("allocation-totals")).toContainText("$33.00");
  await press(page, "Allocate invoice");
  await sayYes(page);
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible();

  // What accounting checks its keying against, with the line on no account to look at.
  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}`);
  await expect(rowWith(page, invoiceNo)).toContainText("$33.00");
  const totals = await openDialog(page, "Control totals", "Control totals");
  await expect(totals.getByTestId("posting-totals")).toContainText("$33.00");
  await expect(rowWith(totals, taxCode)).toContainText("$3.00");
  await expect(totals.getByTestId("posting-exceptions")).toContainText("No account");
  await page.keyboard.press("Escape");

  // The supplier takes 4.00 off: keyed above 0, it counts below.
  await rowWith(page, invoiceNo).getByRole("link").first().click();
  // The list has a Record credit note button too: wait for the invoice's own.
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible();
  const credit = await openDialog(page, "Record credit note", /^Record a supplier's credit note/);
  await expect(credit).toBeVisible();
  const creditNo = `ZZCR-${testCode(8)}`;
  await fillIn(credit, {
    "Credit note no.": creditNo,
    "Credit note date": invoiceDate,
    "Credit description, 1": "ZZ price correction",
    "Credit value, 1": "4",
  });
  await press(credit, "Record credit note");
  await sayYes(page);
  await expect(
    page.getByRole("heading", { name: `Supplier credit note ${creditNo}` }),
  ).toBeVisible();
  await says(rowWith(page, "ZZ price correction"), "-$4.00");
  await expect(page.getByText("Corrects invoice")).toBeVisible();

  // A broker bills duty on the PO: it is on the PO's page, and in what the goods landed at.
  const broker = testCode(10);
  await rpc.createSupplier({ code: broker, name: `ZZ Broker ${broker}` });
  await rpc.allocatePurchaseInvoice({
    supplierCode: broker,
    invoiceNo: "ZZDUTY-1",
    invoiceDate,
    receipts: [],
    charges: [{ description: "ZZ duty", value: 7, poNo: r.poNo }],
  });
  await page.goto(`/purchasing/${r.poNo}`);
  const charges = page.getByTestId("po-charges");
  await says(charges, "ZZ tariff", "ZZ duty");
  await expect(page.getByTestId("po-landed")).toContainText("$37.00");
  await page.goto(`/reports/landed-costs?supplier=${r.supplierCode}`);
  const row = rowWith(page, "ZZ duty");
  await says(row, "$25.00", "$37.00");

  // A US dollar PO with no exchange rate has no landed cost in Canadian dollars.
  const us = testCode(10);
  await rpc.createSupplier({ code: us, name: `ZZ US Supplier ${us}` });
  const { poNo: usPo } = await rpc.createPurchaseOrder({
    type: "sundry",
    supplierCode: us,
    currencyCode: "USD",
    lines: [
      {
        description: "ZZ liner",
        quantity: 10,
        unitCode: "EAC",
        price: 2.5,
        dueOn: businessDaysFromToday(3),
      },
    ],
  });
  await rpc.setPurchaseOrderCharges({
    poNo: usPo,
    charges: [{ description: "ZZ US tariff", value: 5 }],
  });
  await page.goto(`/reports/landed-costs?supplier=${us}`);
  await expect(rowWith(page, "ZZ US tariff")).toContainText("No rate");
  await expect(
    page.getByText(/^1 purchase order, or a charge on it, is in another currency/),
  ).toBeVisible();
});

test("asks for the credit note when goods already billed go back", async ({ page, rpc }) => {
  const r = await receivedPo(rpc);
  const invoiceDate = await openDate(rpc);
  const [receipt] = await rpc.listUnallocatedReceipts({ supplierCode: r.supplierCode });
  const invoiceNo = `ZZSENT-${testCode(8)}`;
  await rpc.allocatePurchaseInvoice({
    supplierCode: r.supplierCode,
    invoiceNo,
    invoiceDate,
    receipts: [{ grnLineId: receipt!.grnLineId, nominal: "ZZ5000" }],
  });

  await page.goto(`/goods-in/${r.grnNo}`);
  await expect(
    page.getByText("Nothing from this receipt has gone back to the supplier."),
  ).toBeVisible();
  const returning = await openDialog(page, "Return PO line 1 to supplier", "Return to supplier");
  await expect(returning).toBeVisible();
  await fillIn(returning, { "Quantity returned": "4", Reason: "ZZ crushed" });
  await press(returning, "Return goods");

  // The credit note is filled in at what the invoice billed; closed, it waits on the return.
  const credit = page.getByRole("dialog", {
    name: `Record a supplier's credit note against invoice ${invoiceNo}`,
  });
  await expect(credit.getByLabel("Credit value, 1")).toHaveValue("10.00");
  await page.keyboard.press("Escape");
  await expect(credit).toBeHidden();
  // The return's own row, not that of the follow-up asking for the credit.
  const returned = page
    .getByRole("row")
    .filter({ hasText: "ZZ crushed", hasNotText: "Ask supplier for credit" });
  await says(returned, invoiceNo, "credit due");

  await press(returned, /^Record the credit note for return \d+$/);
  const creditNo = `ZZCN-${testCode(8)}`;
  await fillIn(credit, { "Credit note no.": creditNo, "Credit note date": invoiceDate });
  await press(credit, "Record credit note");
  await sayYes(page);
  await expect(
    page.getByRole("heading", { name: `Supplier credit note ${creditNo}` }),
  ).toBeVisible();
  await page.goto(`/goods-in/${r.grnNo}`);
  await expect(returned).toContainText("settled");
});

test("lists a supplier invoice changed since accounting had it, until QuickBooks is corrected", async ({
  page,
  rpc,
}) => {
  const r = await receivedPo(rpc);
  const invoiceNo = `ZZGIVEN-${testCode(8)}`;
  const { id } = await rpc.allocatePurchaseInvoice({
    supplierCode: r.supplierCode,
    invoiceNo,
    invoiceDate: await openDate(rpc),
    receipts: [],
    charges: [{ description: "ZZ freight", value: 15 }],
  });
  await rpc.markPurchaseInvoicesExported({ ids: [id] });
  await rpc.updatePurchaseInvoice({ id, invoiceNo: `${invoiceNo}A` });

  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}`);
  const row = rowWith(page, `${invoiceNo}A`);
  await expect(row).toContainText("Changed since export");
  await page.getByRole("checkbox", { name: "Changed since export" }).click();
  await expect(page).toHaveURL(/changed=true/);
  await expect(row).toBeVisible();

  // The file that had it names it on Invoice export.
  await page.goto("/finance/export");
  await says(
    rowWith(page.getByRole("table", { name: "Files given to accounting" }), `${invoiceNo}A`),
    "Supplier invoices",
  );

  await page.goto(`/supplier-invoices/${id}`);
  const corrected = page.getByRole("button", { name: "Corrected in QuickBooks" });
  await expect(corrected).toBeVisible();
  await corrected.click();
  await expect(corrected).toHaveCount(0);
});

test("puts a charge on a purchase order", async ({ page, rpc }) => {
  const r = await receivedPo(rpc);
  const chargeCode = testCode(12);
  await addCode(rpc, "supplier_charge", chargeCode, `ZZ setup ${chargeCode}`, {
    nominal: "ZZ5400",
  });
  await page.goto(`/purchasing/${r.poNo}`);
  const dialog = page.getByRole("dialog", { name: `Charges on PO ${r.poNo}` });
  // The order renders in the browser only: once the button shows, React has hydrated. One click,
  // then wait: a slow dialog covers the button, so another try could never click it.
  await press(page, "Add charges");
  await expect(dialog).toBeVisible();
  await choose(dialog, "Charge type, 1", `ZZ setup ${chargeCode}`);
  await dialog.getByLabel("Charge value, 1").fill("12.50");
  await closeWith(dialog, "Save charges");
  await expect(page.getByTestId("po-charges")).toContainText("$12.50");
  // 25.00 of goods and the charge.
  await expect(page.getByText("$37.50").first()).toBeVisible();
});

test("leaves out a retired tax code the supplier still has, and says so", async ({ page, rpc }) => {
  const r = await receivedPo(rpc);
  const { code: old } = await newTaxCode(rpc, 5);
  await rpc.updateSupplier({ code: r.supplierCode, taxCode: old });
  await rpc.setReferenceCodeActive({ kind: "tax_code", code: old, active: false });
  const { code: taxCode } = await newTaxCode(rpc, 10);
  const invoiceNo = `ZZOLD-${testCode(8)}`;

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/supplier-invoices/new?supplier=${r.supplierCode}`);
  const tick = page.getByRole("checkbox", { name: `Allocate GRN ${r.grnNo} line 1` });
  await expect(tick).toBeVisible();
  // What the bill is matched by stays on a laptop's screen.
  await expect(page.getByRole("columnheader", { name: "Part" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Description" })).toBeVisible();

  await expect(page.getByRole("note").filter({ hasText: `tax code ${old}` })).toBeVisible();
  await fillIn(page, { "Supplier invoice no.": invoiceNo, "Invoice date": await openDate(rpc) });
  await tick.click();
  await press(page, "Allocate invoice");
  await expect(page.getByText("Choose the tax on the supplier's document")).toBeVisible();

  await choose(page, "Tax code, 1", new RegExp(`^${taxCode}`));
  await expect(page.getByTestId("allocation-totals")).toContainText("$27.50");
  await press(page, "Allocate invoice");
  await sayYes(page);
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible();
});
