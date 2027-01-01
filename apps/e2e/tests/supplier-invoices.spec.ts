import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { openCommandMenu } from "./command-menu.ts";
import { addDays, businessDaysFromToday, shownDate } from "./dates.ts";
import { newTaxCode, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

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
async function receivedPo(request: APIRequestContext): Promise<Received> {
  const supplierCode = testCode(10);
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Supplier ${supplierCode}` });
  const po = await rpc<{ poNo: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createPurchaseOrder",
    {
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
    },
  );
  const grn = await rpc<{ grnNo: number }>(request, "receiveGoods", {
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
async function openDate(request: APIRequestContext) {
  const { current } = await rpc<{ current: { startsOn: string } | null }>(
    request,
    "getAccountingCalendar",
    null,
  );
  const today = businessDaysFromToday(0);
  const from = current && current.startsOn > today ? current.startsOn : today;
  return addDays(from, 400);
}

/** The bills and credits are dated far ahead (`openDate`), which is asked about. */
const sayYes = (page: Page) => page.getByRole("button", { name: "Yes, save it" }).click();

test("returns goods to the supplier from the receipt, and the PO line is expected again", async ({
  page,
  request,
}) => {
  const r = await receivedPo(request);
  await page.goto(`/goods-in/${r.grnNo}`);
  await expect(page.getByRole("heading", { name: `Goods received note ${r.grnNo}` })).toBeVisible({
    timeout: 30_000,
  });
  // The returns list loads in the browser: once it shows, the page is interactive.
  await expect(
    page.getByText("Nothing from this receipt has gone back to the supplier."),
  ).toBeVisible({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Return to supplier" });
  await page.getByRole("button", { name: "Return PO line 1 to supplier" }).click();
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await dialog.getByLabel("Quantity returned").fill("4");
  await dialog.getByLabel("Reason").fill("ZZ wrong gauge");
  await dialog.getByRole("checkbox", { name: "The supplier sends them again" }).click();
  await dialog.getByRole("button", { name: "Return goods" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  const returned = page.getByRole("row").filter({ hasText: "ZZ wrong gauge" });
  await expect(returned).toBeVisible({ timeout: 30_000 });
  await expect(returned).toContainText("To be sent again");

  // Its returns note goes back to the supplier with the goods.
  await returned.getByRole("link", { name: /^Returns note \d+$/ }).click();
  const note = page.getByRole("article", { name: /^Returns note \d+$/ });
  await expect(note).toBeVisible({ timeout: 30_000 });
  await expect(note).toContainText(`ZZ Supplier ${r.supplierCode}`);
  await expect(note).toContainText(`${r.poNo} line 1`);
  await expect(note).toContainText("ZZADV-9");
  await expect(note).toContainText("ZZ wrong gauge");
  await expect(note).toContainText("4 pcs");
  await expect(note).toContainText("Please send a replacement");
  await expect(page.getByRole("button", { name: /Print/ })).toBeVisible();
  await page.goBack();

  // The Supplier returns report lists it.
  await page.goto(`/reports/supplier-returns?supplier=${r.supplierCode}`);
  await expect(page.getByRole("heading", { name: "Supplier returns", level: 1 })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "ZZ wrong gauge" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText(`${r.poNo}/1`);
  await expect(row).toContainText("$10.00");

  // Recorded by mistake: cancelled on the receipt, and off the report.
  await page.goto(`/goods-in/${r.grnNo}`);
  await returned.getByRole("button", { name: /^Cancel return \d+$/ }).click({ timeout: 30_000 });
  const cancel = page.getByRole("dialog", { name: /^Cancel return \d+\?$/ });
  await cancel.getByLabel("Reason").fill("ZZ wrong receipt");
  await cancel.getByRole("button", { name: "Cancel return" }).click();
  await expect(cancel).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("row").filter({ hasText: "ZZ wrong receipt" })).toContainText(
    "Cancelled",
  );
  await page.goto(`/reports/supplier-returns?supplier=${r.supplierCode}`);
  await expect(page.getByText("Nothing was returned to a supplier on these dates.")).toBeVisible({
    timeout: 30_000,
  });
});

test("allocates a supplier invoice to part of a receipt with a delivery charge, then posts it", async ({
  page,
  request,
}) => {
  const r = await receivedPo(request);
  const invoiceNo = `ZZINV-${testCode(8)}`;
  const invoiceDate = await openDate(request);

  await page.goto(`/supplier-invoices/new?supplier=${r.supplierCode}`);
  await expect(
    page.getByRole("heading", { name: "Allocate supplier invoice", level: 1 }),
  ).toBeVisible({
    timeout: 30_000,
  });
  // The receipts render in the browser only: once they show, the page is interactive.
  const tick = page.getByRole("checkbox", { name: `Allocate GRN ${r.grnNo} line 1` });
  await expect(tick).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Supplier invoice no.").fill(invoiceNo);
  await page.getByLabel("Invoice date").fill(invoiceDate);
  await page.getByLabel("Internal ref").fill("ZZREF-1");
  await tick.click();
  await expect(tick).toBeChecked();
  await page.getByLabel(`Quantity to allocate, GRN ${r.grnNo} line 1`).fill("4");
  await page.getByLabel(`Invoiced value, GRN ${r.grnNo} line 1`).fill("10.40");
  await page.getByRole("button", { name: "Add charge" }).click();
  await page.getByLabel("Charge description, 1").fill("ZZ delivery");
  await page.getByLabel("Charge value, 1").fill("15");
  await expect(page.getByTestId("allocation-totals")).toContainText("$25.40");
  await page.getByRole("checkbox", { name: "Accept the difference from the PO prices" }).click();
  await page.getByRole("button", { name: "Allocate invoice" }).click();
  await sayYes(page);

  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("navigation", { name: "breadcrumb" })).toContainText(
    `Invoice ${invoiceNo}`,
  );
  // Neither line was given an account: accounting is told before it keys the invoice.
  await expect(page.getByRole("note").filter({ hasText: "no expense account" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "ZZ delivery" })).toContainText("$15.00");
  await expect(page.getByRole("row").filter({ hasText: "ZZ stretch wrap" })).toContainText(
    "$10.40",
  );

  // Accounting's file: a row for the receipt and one for the charge.
  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}`);
  await expect(page.getByRole("row").filter({ hasText: invoiceNo })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Export CSV" }).click();
  const exporting = page.getByRole("dialog", { name: "Export supplier invoices" });
  await expect(exporting.getByLabel("Note these as given to accounting")).toBeChecked();
  const downloading = page.waitForEvent("download");
  await exporting.getByRole("button", { name: "Download CSV" }).click();
  const csv = await readFile(await (await downloading).path(), "utf8");
  const rows = csv.trim().split(/\r?\n/);
  expect(rows).toHaveLength(3);
  expect(rows[0]).toContain("Invoiced Value");
  expect(rows[1]).toContain("ZZ stretch wrap");
  expect(rows[2]).toContain("ZZ delivery");

  // ⌘K finds it by the supplier's number.
  const { menu, input } = await openCommandMenu(page);
  await input.fill(invoiceNo);
  await expect(
    menu.getByRole("group", { name: "Supplier invoices" }).getByRole("option"),
  ).toContainText(`ZZ Supplier ${r.supplierCode}`, { timeout: 30_000 });

  // 6 of the receipt are still waiting for an invoice.
  await page.goto(
    `/reports/unallocated-purchase-receipts?supplier=${r.supplierCode}&asOf=${invoiceDate}`,
  );
  await expect(
    page.getByRole("heading", { name: "Unmatched receipts and supplier invoices", level: 1 }),
  ).toBeVisible();
  const waiting = page.getByRole("row").filter({ hasText: `${r.poNo}/1` });
  await expect(waiting).toBeVisible({ timeout: 30_000 });
  await expect(waiting).toContainText("$15.00");

  // The 40 cents over the PO price and the delivery charge, with the supplier's total.
  await page.goto(`/reports/supplier-price-differences?supplier=${r.supplierCode}`);
  const over = page.getByRole("row").filter({ hasText: `${r.poNo}/1` });
  await expect(over).toContainText("$0.40", { timeout: 30_000 });
  await expect(page.getByRole("row").filter({ hasText: "ZZ delivery" })).toContainText("$15.00");
  // The Canadian total stays in view, whatever else is left out to fit.
  await expect(page.getByRole("columnheader", { name: "Difference (CAD)" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: /^Total/ })).toContainText("$15.40");

  // The order book shows the invoice on the line, not yet complete.
  // Wide enough for the invoice column, which a narrower screen leaves out to fit.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/po-lines?supplier=${r.supplierCode}&all=true`);
  const bookRow = page.getByRole("row").filter({ hasText: `${r.poNo}/1` });
  await expect(bookRow).toContainText(invoiceNo, { timeout: 30_000 });

  // Posted once accounting has keyed it: it no longer changes.
  await bookRow.getByRole("link", { name: invoiceNo }).click();
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible({
    timeout: 30_000,
  });
  const postDialog = page.getByRole("dialog", { name: `Mark invoice ${invoiceNo} posted?` });
  await page.getByRole("button", { name: "Mark posted" }).click();
  await expect(postDialog).toBeVisible({ timeout: 30_000 });
  await postDialog.getByLabel("Accounting reference").fill("ZZQBO-7");
  await postDialog.getByRole("button", { name: "Mark posted" }).click();
  await expect(page.getByText(/reference ZZQBO-7/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Clear/ })).toHaveCount(0);

  // Posted by mistake: undone with a reason, it can change again.
  await page.getByRole("button", { name: "Undo posting" }).click();
  const undoDialog = page.getByRole("dialog", { name: `Undo posting invoice ${invoiceNo}?` });
  await undoDialog.getByLabel("Reason").fill("ZZ not in QuickBooks yet");
  await undoDialog.getByRole("button", { name: "Undo posting" }).click();
  await expect(undoDialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText(/ZZ not in QuickBooks yet/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Clear/ }).first()).toBeVisible();

  // Keyed in again, in another case: the page says the invoice is already entered.
  await page.goto(`/supplier-invoices/new?supplier=${r.supplierCode}`);
  await expect(
    page.getByRole("heading", { name: "Allocate supplier invoice", level: 1 }),
  ).toBeVisible({ timeout: 30_000 });
  // The receipts load in the browser: once they show, the page reacts to typing.
  await expect(page.getByRole("heading", { name: "Receipts not yet invoiced" })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByLabel("Supplier invoice no.").fill(` ${invoiceNo.toLowerCase()} `);
  await expect(page.getByRole("status").filter({ hasText: "already entered" })).toContainText(
    invoiceNo,
    { timeout: 30_000 },
  );
});

test("keys a bill to its accounts, corrects it, and posts it with another by due date", async ({
  page,
  request,
}) => {
  const r = await receivedPo(request);
  await rpc(request, "updateSupplier", {
    code: r.supplierCode,
    defaultNominal: "ZZ5000",
    paymentTerms: "Net 30",
  });
  const chargeCode = testCode(12);
  await rpc(request, "upsertReferenceCode", {
    kind: "supplier_charge",
    code: chargeCode,
    description: `ZZ freight ${chargeCode}`,
    attributes: { nominal: "ZZ5400" },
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
  const invoiceDate = await openDate(request);
  await page.getByLabel("Invoice date").fill(invoiceDate);
  await expect(page.getByLabel("Due date")).toHaveValue(shownDate(addDays(invoiceDate, 30)));
  await page.getByRole("checkbox", { name: `Allocate GRN ${r.grnNo} line 1` }).click();
  await expect(page.getByLabel(`Expense account, GRN ${r.grnNo} line 1`)).toHaveValue("ZZ5000");
  await page.getByRole("button", { name: "Add charge" }).click();
  await page.getByRole("combobox", { name: "Charge type, 1" }).click();
  await page.getByRole("option", { name: `ZZ freight ${chargeCode}` }).click();
  await expect(page.getByLabel("Charge description, 1")).toHaveValue(`ZZ freight ${chargeCode}`);
  await expect(page.getByLabel("Expense account, charge 1")).toHaveValue("ZZ5400");
  await page.getByLabel("Charge value, 1").fill("15");
  await page.getByRole("button", { name: "Allocate invoice" }).click();
  await sayYes(page);
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible({
    timeout: 30_000,
  });

  // A mistyped number and account are corrected, not keyed again.
  const edit = page.getByRole("dialog", { name: `Edit supplier invoice ${invoiceNo}` });
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(edit).toBeVisible({ timeout: 30_000 });
  await edit.getByLabel("Supplier invoice no.").fill(`${invoiceNo}A`);
  await edit.getByLabel("Expense account, line 1").fill("ZZ5100");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}A` })).toBeVisible();

  // Another bill, due later: only the first is due by the day asked for.
  const later = `ZZLATER-${testCode(8)}`;
  await rpc(request, "allocatePurchaseInvoice", {
    supplierCode: r.supplierCode,
    invoiceNo: later,
    invoiceDate: addDays(invoiceDate, 60),
    receipts: [],
    charges: [{ description: "ZZ setup", value: 5 }],
  });
  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}&due=${addDays(invoiceDate, 45)}`);
  const totals = page.getByTestId("supplier-invoice-totals");
  await expect(totals).toContainText("1 invoice due by", { timeout: 30_000 });
  await expect(totals).toContainText("$40.00");
  await expect(page.getByRole("row").filter({ hasText: later })).toHaveCount(0);

  // Both posted together, with one reference and a file of their lines.
  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}`);
  const all = page.getByRole("checkbox", { name: "Select all supplier invoices not posted" });
  await expect(page.getByRole("row").filter({ hasText: later })).toBeVisible({ timeout: 30_000 });
  await all.click();
  const bar = page.getByRole("toolbar", { name: "Selected supplier invoices" });
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Mark posted" }).click();
  const post = page.getByRole("dialog", { name: "Mark 2 supplier invoices posted?" });
  await post.getByLabel("Accounting reference").fill("ZZBATCH-1");
  const downloading = page.waitForEvent("download");
  await post.getByRole("button", { name: "Mark posted" }).click();
  const csv = await readFile(await (await downloading).path(), "utf8");
  expect(csv).toContain("ZZ5100");
  expect(csv).toContain("ZZ5400");
  await expect(post).toBeHidden();
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: "Posted" })).toHaveCount(2);
});

test("bills a PO's charge and its duty with tax, and records the supplier's credit note", async ({
  page,
  request,
}) => {
  const r = await receivedPo(request);
  const invoiceDate = await openDate(request);
  await rpc(request, "setPurchaseOrderCharges", {
    poNo: r.poNo,
    charges: [{ description: "ZZ tariff", value: 5 }],
  });
  const { code: taxCode } = await newTaxCode(request, 10);

  // The PO's own charge waits on the supplier's next invoice.
  const invoiceNo = `ZZTAX-${testCode(8)}`;
  await page.goto(`/supplier-invoices/new?supplier=${r.supplierCode}`);
  const bill = page.getByRole("button", { name: `Bill ZZ tariff on PO ${r.poNo}` });
  await expect(bill).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Supplier invoice no.").fill(invoiceNo);
  await page.getByLabel("Invoice date").fill(invoiceDate);
  await page.getByRole("checkbox", { name: `Allocate GRN ${r.grnNo} line 1` }).click();
  await bill.click();
  await expect(page.getByLabel("Charge value, 1")).toHaveValue("5.00");
  await page.getByRole("button", { name: "Add tax" }).click();
  await page.getByRole("combobox", { name: "Tax code, 1" }).click();
  await page.getByRole("option", { name: new RegExp(`^${taxCode}`) }).click();
  // 25.00 of goods and the 5.00, and a tenth of both.
  await expect(page.getByTestId("allocation-totals")).toContainText("$33.00");
  await page.getByRole("button", { name: "Allocate invoice" }).click();
  await sayYes(page);
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible({
    timeout: 30_000,
  });

  // What accounting checks its keying against, with the line on no account to look at.
  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}`);
  await expect(page.getByRole("row").filter({ hasText: invoiceNo })).toContainText("$33.00", {
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Control totals" }).click();
  const totals = page.getByRole("dialog", { name: "Control totals" });
  await expect(totals.getByTestId("posting-totals")).toContainText("$33.00");
  await expect(totals.getByRole("row").filter({ hasText: taxCode })).toContainText("$3.00");
  await expect(totals.getByTestId("posting-exceptions")).toContainText("No account");
  await page.keyboard.press("Escape");

  // The supplier takes 4.00 off: keyed above 0, it counts below.
  await page.getByRole("row").filter({ hasText: invoiceNo }).getByRole("link").first().click();
  // The list has a Record credit note button too: wait for the invoice's own.
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible({
    timeout: 30_000,
  });
  const credit = page.getByRole("dialog", { name: /^Record a supplier's credit note/ });
  await page.getByRole("button", { name: "Record credit note" }).click();
  await expect(credit).toBeVisible({ timeout: 30_000 });
  const creditNo = `ZZCR-${testCode(8)}`;
  await credit.getByLabel("Credit note no.").fill(creditNo);
  await credit.getByLabel("Credit note date").fill(invoiceDate);
  await credit.getByLabel("Credit description, 1").fill("ZZ price correction");
  await credit.getByLabel("Credit value, 1").fill("4");
  await credit.getByRole("button", { name: "Record credit note" }).click();
  await sayYes(page);
  await expect(page.getByRole("heading", { name: `Supplier credit note ${creditNo}` })).toBeVisible(
    {
      timeout: 30_000,
    },
  );
  await expect(page.getByRole("row").filter({ hasText: "ZZ price correction" })).toContainText(
    "-$4.00",
  );
  await expect(page.getByText("Corrects invoice")).toBeVisible();

  // A broker bills duty on the PO: it is on the PO's page, and in what the goods landed at.
  const broker = testCode(10);
  await rpc(request, "createSupplier", { code: broker, name: `ZZ Broker ${broker}` });
  await rpc(request, "allocatePurchaseInvoice", {
    supplierCode: broker,
    invoiceNo: "ZZDUTY-1",
    invoiceDate,
    receipts: [],
    charges: [{ description: "ZZ duty", value: 7, poNo: r.poNo }],
  });
  await page.goto(`/purchasing/${r.poNo}`);
  const charges = page.getByTestId("po-charges");
  await expect(charges).toContainText("ZZ tariff", { timeout: 30_000 });
  await expect(charges).toContainText("ZZ duty");
  await expect(page.getByTestId("po-landed")).toContainText("$37.00");
  await page.goto(`/reports/landed-costs?supplier=${r.supplierCode}`);
  const row = page.getByRole("row").filter({ hasText: "ZZ duty" });
  await expect(row).toContainText("$25.00", { timeout: 30_000 });
  await expect(row).toContainText("$37.00");

  // A US dollar PO with no exchange rate has no landed cost in Canadian dollars.
  const us = testCode(10);
  await rpc(request, "createSupplier", { code: us, name: `ZZ US Supplier ${us}` });
  const { poNo: usPo } = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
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
  await rpc(request, "setPurchaseOrderCharges", {
    poNo: usPo,
    charges: [{ description: "ZZ US tariff", value: 5 }],
  });
  await page.goto(`/reports/landed-costs?supplier=${us}`);
  await expect(page.getByRole("row").filter({ hasText: "ZZ US tariff" })).toContainText("No rate", {
    timeout: 30_000,
  });
  await expect(
    page.getByText(/^1 purchase order, or a charge on it, is in another currency/),
  ).toBeVisible();
});

test("asks for the credit note when goods already billed go back", async ({ page, request }) => {
  const r = await receivedPo(request);
  const invoiceDate = await openDate(request);
  const [receipt] = await rpc<ReadonlyArray<{ grnLineId: number }>>(
    request,
    "listUnallocatedReceipts",
    { supplierCode: r.supplierCode },
  );
  const invoiceNo = `ZZSENT-${testCode(8)}`;
  await rpc(request, "allocatePurchaseInvoice", {
    supplierCode: r.supplierCode,
    invoiceNo,
    invoiceDate,
    receipts: [{ grnLineId: receipt!.grnLineId, nominal: "ZZ5000" }],
  });

  await page.goto(`/goods-in/${r.grnNo}`);
  await expect(
    page.getByText("Nothing from this receipt has gone back to the supplier."),
  ).toBeVisible({ timeout: 30_000 });
  const returning = page.getByRole("dialog", { name: "Return to supplier" });
  await page.getByRole("button", { name: "Return PO line 1 to supplier" }).click();
  await expect(returning).toBeVisible({ timeout: 30_000 });
  await returning.getByLabel("Quantity returned").fill("4");
  await returning.getByLabel("Reason").fill("ZZ crushed");
  await returning.getByRole("button", { name: "Return goods" }).click();

  // The credit note is filled in at what the invoice billed; closed, it waits on the return.
  const credit = page.getByRole("dialog", {
    name: `Record a supplier's credit note against invoice ${invoiceNo}`,
  });
  await expect(credit.getByLabel("Credit value, 1")).toHaveValue("10.00", { timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(credit).toBeHidden();
  // The return's own row, not that of the follow-up asking for the credit.
  const returned = page
    .getByRole("row")
    .filter({ hasText: "ZZ crushed", hasNotText: "Ask supplier for credit" });
  await expect(returned).toContainText(invoiceNo);
  await expect(returned).toContainText("credit due");

  await returned.getByRole("button", { name: /^Record the credit note for return \d+$/ }).click();
  const creditNo = `ZZCN-${testCode(8)}`;
  await credit.getByLabel("Credit note no.").fill(creditNo);
  await credit.getByLabel("Credit note date").fill(invoiceDate);
  await credit.getByRole("button", { name: "Record credit note" }).click();
  await sayYes(page);
  await expect(page.getByRole("heading", { name: `Supplier credit note ${creditNo}` })).toBeVisible(
    { timeout: 30_000 },
  );
  await page.goto(`/goods-in/${r.grnNo}`);
  await expect(returned).toContainText("settled", { timeout: 30_000 });
});

test("lists a supplier invoice changed since accounting had it, until QuickBooks is corrected", async ({
  page,
  request,
}) => {
  const r = await receivedPo(request);
  const invoiceNo = `ZZGIVEN-${testCode(8)}`;
  const { id } = await rpc<{ id: number }>(request, "allocatePurchaseInvoice", {
    supplierCode: r.supplierCode,
    invoiceNo,
    invoiceDate: await openDate(request),
    receipts: [],
    charges: [{ description: "ZZ freight", value: 15 }],
  });
  await rpc(request, "markPurchaseInvoicesExported", { ids: [id] });
  await rpc(request, "updatePurchaseInvoice", { id, invoiceNo: `${invoiceNo}A` });

  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}`);
  const row = page.getByRole("row").filter({ hasText: `${invoiceNo}A` });
  await expect(row).toContainText("Changed since export", { timeout: 30_000 });
  await page.getByRole("checkbox", { name: "Changed since export" }).click();
  await expect(page).toHaveURL(/changed=true/);
  await expect(row).toBeVisible();

  // The file that had it names it on Invoice export.
  await page.goto("/finance/export");
  await expect(
    page
      .getByRole("table", { name: "Files given to accounting" })
      .getByRole("row")
      .filter({ hasText: `${invoiceNo}A` }),
  ).toContainText("Supplier invoices", { timeout: 30_000 });

  await page.goto(`/supplier-invoices/${id}`);
  const corrected = page.getByRole("button", { name: "Corrected in QuickBooks" });
  await expect(corrected).toBeVisible({ timeout: 30_000 });
  await corrected.click();
  await expect(corrected).toHaveCount(0);
});

test("puts a charge on a purchase order", async ({ page, request }) => {
  const r = await receivedPo(request);
  const chargeCode = testCode(12);
  await rpc(request, "upsertReferenceCode", {
    kind: "supplier_charge",
    code: chargeCode,
    description: `ZZ setup ${chargeCode}`,
    attributes: { nominal: "ZZ5400" },
  });
  await page.goto(`/purchasing/${r.poNo}`);
  const dialog = page.getByRole("dialog", { name: `Charges on PO ${r.poNo}` });
  // The order renders in the browser only: once the button shows, React has hydrated. One click,
  // then wait: a slow dialog covers the button, so another try could never click it.
  await page.getByRole("button", { name: "Add charges" }).click();
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("combobox", { name: "Charge type, 1" }).click();
  await page.getByRole("option", { name: `ZZ setup ${chargeCode}` }).click();
  await dialog.getByLabel("Charge value, 1").fill("12.50");
  await dialog.getByRole("button", { name: "Save charges" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByTestId("po-charges")).toContainText("$12.50");
  // 25.00 of goods and the charge.
  await expect(page.getByText("$37.50").first()).toBeVisible();
});

test("leaves out a retired tax code the supplier still has, and says so", async ({
  page,
  request,
}) => {
  const r = await receivedPo(request);
  const { code: old } = await newTaxCode(request, 5);
  await rpc(request, "updateSupplier", { code: r.supplierCode, taxCode: old });
  await rpc(request, "setReferenceCodeActive", { kind: "tax_code", code: old, active: false });
  const { code: taxCode } = await newTaxCode(request, 10);
  const invoiceNo = `ZZOLD-${testCode(8)}`;

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/supplier-invoices/new?supplier=${r.supplierCode}`);
  const tick = page.getByRole("checkbox", { name: `Allocate GRN ${r.grnNo} line 1` });
  await expect(tick).toBeVisible({ timeout: 30_000 });
  // What the bill is matched by stays on a laptop's screen.
  await expect(page.getByRole("columnheader", { name: "Part" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Description" })).toBeVisible();

  await expect(page.getByRole("note").filter({ hasText: `tax code ${old}` })).toBeVisible();
  await page.getByLabel("Supplier invoice no.").fill(invoiceNo);
  await page.getByLabel("Invoice date").fill(await openDate(request));
  await tick.click();
  await page.getByRole("button", { name: "Allocate invoice" }).click();
  await expect(page.getByText("Choose the tax on the supplier's document")).toBeVisible();

  await page.getByRole("combobox", { name: "Tax code, 1" }).click();
  await page.getByRole("option", { name: new RegExp(`^${taxCode}`) }).click();
  await expect(page.getByTestId("allocation-totals")).toContainText("$27.50");
  await page.getByRole("button", { name: "Allocate invoice" }).click();
  await sayYes(page);
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible({
    timeout: 30_000,
  });
});
