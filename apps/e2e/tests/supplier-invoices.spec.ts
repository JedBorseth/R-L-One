import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { openCommandMenu } from "./command-menu.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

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
  await expect(async () => {
    await page
      .getByRole("button", { name: "Return PO line 1 to supplier" })
      .click({ timeout: 1000 });
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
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
  await expect(note).toContainText("4 EAC");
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

  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("row").filter({ hasText: "ZZ delivery" })).toContainText("$15.00");
  await expect(page.getByRole("row").filter({ hasText: "ZZ stretch wrap" })).toContainText(
    "$10.40",
  );

  // Accounting's file: a row for the receipt and one for the charge.
  await page.goto(`/supplier-invoices?supplier=${r.supplierCode}`);
  await expect(page.getByRole("row").filter({ hasText: invoiceNo })).toBeVisible({
    timeout: 30_000,
  });
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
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
  await page.goto(`/reports/unallocated-purchase-receipts?supplier=${r.supplierCode}`);
  await expect(
    page.getByRole("heading", { name: "Unallocated purchase receipts", level: 1 }),
  ).toBeVisible();
  const waiting = page.getByRole("row").filter({ hasText: `${r.poNo}/1` });
  await expect(waiting).toBeVisible({ timeout: 30_000 });
  await expect(waiting).toContainText("$15.00");

  // The 40 cents over the PO price and the delivery charge, with the supplier's total.
  await page.goto(`/reports/supplier-price-differences?supplier=${r.supplierCode}`);
  const over = page.getByRole("row").filter({ hasText: `${r.poNo}/1` });
  await expect(over).toContainText("$0.40", { timeout: 30_000 });
  await expect(page.getByRole("row").filter({ hasText: "ZZ delivery" })).toContainText("$15.00");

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
  await expect(async () => {
    await page.getByRole("button", { name: "Mark posted" }).first().click({ timeout: 1000 });
    await expect(postDialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await postDialog.getByLabel("Accounting reference").fill("ZZQBO-7");
  await postDialog.getByRole("button", { name: "Mark posted" }).click();
  await expect(page.getByText(/reference ZZQBO-7/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Clear/ })).toHaveCount(0);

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
