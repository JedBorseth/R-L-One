import { expect, type Rpc, test } from "./fixtures.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import { newJob, stubPrint } from "./print-helpers.ts";
import { newTaxCode, testCode } from "./quotes-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * Putting a shipment and its invoice right: cancelling a despatch, the order's charges,
 * correcting a pending invoice and the gaps between its lines, each invoice line's order and PO, and RL Packaging's own
 * details on the printed documents. Every record is a made-up ZZ one.
 */

interface Despatchable {
  readonly salesOrderLineId: number;
  readonly orderNo: number;
  readonly outstanding: number;
}

/** The lines of an invoice that print with a gap above them (none above the first). */
const gapsAbove = async (rpc: Rpc, invoiceNo: number) => {
  const invoice = await rpc.getInvoice({ invoiceNo });
  return invoice.lines.filter((l, i) => i > 0 && l.spaceBefore).map((l) => l.description);
};

const despatchable = (rpc: Rpc, customerCode: string) =>
  rpc.listDespatchableLines({
    customerCode,
    includeWithoutStock: true,
  });

/** A job's stock booked and part of it shipped; returns the despatch and the order line. */
async function shipped(rpc: Rpc, quantity: number) {
  const job = await newJob(rpc);
  // Zero-rated: an invoice is not issued without a tax code, and these totals carry no tax.
  const tax = await newTaxCode(rpc, 0);
  await rpc.updateCustomer({ code: job.code, taxCode: tax.code });
  await rpc.bookToStock({ woNo: job.woNo, quantity: 1000 });
  const [line] = await despatchable(rpc, job.code);
  if (!line) throw new Error("the job's order line is not ready to ship");
  const despatch = await rpc.createDespatch({
    customerCode: job.code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity }],
  });
  return { ...job, line, despatchNo: despatch.despatchNo, invoiceNo: despatch.invoiceNo };
}

test("cancels a shipment: stock back, line reopened, its pending invoice void", async ({
  page,
  rpc,
}) => {
  const { despatchNo, invoiceNo } = await shipped(rpc, 600);

  await page.goto(`/despatches/${despatchNo}`);
  await page.getByRole("button", { name: "Cancel BOL" }).click();
  const dialog = page.getByRole("dialog", { name: `Cancel BOL ${despatchNo}?` });
  await expect(dialog).toContainText(`Invoice ${invoiceNo}, not issued yet, is voided with it`);
  await expect(dialog).toContainText("The order lines reopen");
  // A reason is required.
  await dialog.getByRole("button", { name: "Cancel BOL" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Say why");
  await dialog.getByLabel("Reason").fill("ZZ truck did not come");
  await dialog.getByRole("button", { name: "Cancel BOL" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Cancelled/i);
  await expect(page.getByText("Cancelled: ZZ truck did not come")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel BOL" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Print BOL" })).toHaveCount(0);
});

test("explains that a shipment whose invoice is issued stands, and points to a credit note", async ({
  page,
  rpc,
}) => {
  const { despatchNo, invoiceNo } = await shipped(rpc, 200);
  await rpc.issueInvoices({ invoiceNos: [invoiceNo] });

  await page.goto(`/despatches/${despatchNo}`);
  await page.getByRole("button", { name: "Cancel BOL" }).click();
  const dialog = page.getByRole("dialog", { name: `Cancel BOL ${despatchNo}?` });
  await expect(dialog).toContainText("has been issued, so the shipment stands");
  await expect(dialog).toContainText("Raise a credit note on the invoice");
  await expect(dialog.getByRole("link", { name: String(invoiceNo) })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel BOL" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("adds and corrects an order's charges without adding a line", async ({ page, rpc }) => {
  const { orderNo } = await newJob(rpc);
  const item = testCode(12);
  await rpc.upsertReferenceCode({
    kind: "charge_type",
    code: item,
    description: `ZZ die ${item}`,
    attributes: { price: 85 },
  });
  await page.goto(`/orders/${orderNo}`);
  // A cold dev server compiles the order page on first load.
  await expect(page.getByRole("heading", { name: "Charges", exact: true })).toBeVisible();
  const panel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Charges", exact: true }),
  });
  await expect(panel).toContainText("No extra charges.");

  await panel.getByRole("button", { name: "Edit charges" }).click();
  let dialog = page.getByRole("dialog", { name: `Charges on order ${orderNo}` });
  await dialog.getByRole("button", { name: "Add charge" }).click();
  await dialog.getByLabel("Charge 1 description").fill("ZZ print plates");
  await dialog.getByRole("button", { name: "Save charges" }).click();
  await expect(dialog.getByRole("alert")).toContainText('Enter the value of "ZZ print plates"');
  await dialog.getByLabel("Charge 1 value").fill("120");
  await dialog.getByRole("button", { name: "Add charge" }).click();
  await dialog.getByLabel("Charge 2 description").fill("ZZ pallets");
  await dialog.getByLabel("Charge 2 value").fill("15");
  await dialog.getByLabel("Charge 2 every shipment").check();
  await dialog.getByRole("button", { name: "Save charges" }).click();
  await expect(dialog).toBeHidden();
  await expect(panel).toContainText("ZZ print plates");
  await expect(panel).toContainText("$120.00");
  await expect(panel.getByRole("listitem").filter({ hasText: "ZZ pallets" })).toContainText(
    "Every shipment",
  );

  // Correct the plates and drop the pallets.
  await panel.getByRole("button", { name: "Edit charges" }).click();
  dialog = page.getByRole("dialog", { name: `Charges on order ${orderNo}` });
  await dialog.getByLabel("Charge 1 value").fill("135.5");
  await dialog.getByRole("button", { name: "Remove charge 2" }).click();
  // A charge item fills its name and usual price.
  await dialog.getByRole("button", { name: "Add charge" }).click();
  await dialog.getByRole("combobox", { name: "Charge 2 type" }).click();
  await page.getByRole("option", { name: `ZZ die ${item}` }).click();
  await expect(dialog.getByLabel("Charge 2 description")).toHaveValue(`ZZ die ${item}`);
  await expect(dialog.getByLabel("Charge 2 value")).toHaveValue("85");
  await dialog.getByRole("button", { name: "Save charges" }).click();
  await expect(dialog).toBeHidden();
  await expect(panel).toContainText("$85.00");
  await expect(panel).toContainText("$135.50");
  await expect(panel).not.toContainText("ZZ pallets");
});

test("corrects a pending invoice's price, tax code, PO and notes, until it is issued", async ({
  page,
  rpc,
}) => {
  const { invoiceNo } = await shipped(rpc, 200);

  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Edit invoice ${invoiceNo}` });
  await dialog.getByLabel("Price, line 1").fill("1.25");
  await expect(dialog.getByTestId("edit-invoice-total")).toContainText("$250.00");
  await dialog.getByLabel("PO, line 1").fill("ZZ-PO-LINE");
  await dialog.getByLabel("Customer PO").fill("ZZ-PO-HEAD");
  await dialog.getByLabel("Notes").fill("ZZ price agreed by phone");
  await dialog.getByRole("button", { name: "Save invoice" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByText("ZZ price agreed by phone")).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "ZZ-PO-LINE" });
  await expect(row).toContainText("250.00");
  await expect(page.getByText("ZZ-PO-HEAD")).toBeVisible();

  // Issued, it is corrected with a credit note instead.
  await rpc.issueInvoices({ invoiceNos: [invoiceNo] });
  await page.reload();
  await expect(page.getByRole("button", { name: "Raise credit note" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

test("sets the charges apart from the goods with a gap staff can take out or add", async ({
  page,
  rpc,
}) => {
  const job = await newJob(rpc);
  const tax = await newTaxCode(rpc, 0);
  await rpc.updateCustomer({ code: job.code, taxCode: tax.code });
  await rpc.setOrderCharges({
    orderNo: job.orderNo,
    charges: [
      { description: "ZZ die charge", value: 80 },
      { description: "ZZ delivery", value: 20 },
    ],
  });
  await rpc.bookToStock({ woNo: job.woNo, quantity: 1000 });
  const [line] = await despatchable(rpc, job.code);
  if (!line) throw new Error("the job's order line is not ready to ship");
  const { invoiceNo } = await rpc.createDespatch({
    customerCode: job.code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 200 }],
  });
  const before = await rpc.getInvoice({ invoiceNo });

  // Staff move it: none above the die charge, one above the delivery.
  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Edit invoice ${invoiceNo}` });
  // Nothing prints above the first line, so it has no gap to set.
  await expect(dialog.getByLabel("Gap above line 1")).toHaveCount(0);
  await expect(dialog.getByLabel("Gap above line 2")).toBeChecked();
  await expect(dialog.getByLabel("Gap above line 3")).not.toBeChecked();
  await dialog.getByLabel("Gap above line 2").uncheck();
  await dialog.getByLabel("Gap above line 3").check();
  await dialog.getByRole("button", { name: "Save invoice" }).click();
  await expect(dialog).toBeHidden();

  // Goods, die charge, the gap, then the delivery.
  await expect(gapsAbove(rpc, invoiceNo)).resolves.toEqual(["ZZ delivery"]);
  await page.goto(`/invoices/${invoiceNo}/print`);
  const lines = (await downloadPdf(page)).text;
  expect(lines.indexOf("ZZ die charge")).toBeLessThan(lines.indexOf("ZZ delivery"));
  // Layout only: the total is what it was.
  const after = await rpc.getInvoice({ invoiceNo });
  expect(after.total).toBe(before.total);
});

test("prints each line's order and PO on a shipment of two orders, the due date and where to pay", async ({
  page,
  rpc,
}) => {
  const job = await newJob(rpc);
  await rpc.updateCustomer({ code: job.code, paymentTerms: "Net 30" });
  const second = await rpc.createOrderFromSpec({
    specNo: job.specNo,
    quantity: 500,
    price: 1.5,
    dueOn: "2027-01-08",
    customerPo: "ZZ-PO-TWO",
  });
  await rpc.bookToStock({ woNo: job.woNo, quantity: 300 });
  await rpc.bookToStock({ woNo: second.line.worksOrderNo, quantity: 200 });
  const lines = await despatchable(rpc, job.code);
  expect(lines).toHaveLength(2);
  const { despatchNo, invoiceNo } = await rpc.createDespatch({
    customerCode: job.code,
    lines: lines.map((l) => ({
      salesOrderLineId: l.salesOrderLineId,
      quantity: l.orderNo === second.order.orderNo ? 200 : 300,
    })),
  });

  // How to pay, from Setup > Company.
  const instructions = `ZZ cheques payable to RL Packaging, ref ${job.code}`;
  await page.goto("/setup/company");
  await page.getByLabel("How to pay").fill(instructions);
  await page.getByRole("button", { name: "Save company details" }).click();
  await expect(page.getByText("Company details saved")).toBeVisible();
  const company = { name: await page.getByLabel("Company name").inputValue() };

  // On screen: each line with its order and PO.
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByText("Several: see the lines")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: `PO-${job.code}` })).toContainText(
    String(job.orderNo),
  );
  await expect(page.getByRole("row").filter({ hasText: "ZZ-PO-TWO" })).toContainText(
    String(second.order.orderNo),
  );

  await stubPrint(page);
  await page.goto(`/invoices/${invoiceNo}/print`);
  const doc = (await downloadPdf(page)).text;
  // Each line names its own PO and order.
  expect(doc).toContain(`Your PO PO-${job.code} · Our order ${job.orderNo}`);
  expect(doc).toContain(`Your PO ZZ-PO-TWO · Our order ${second.order.orderNo}`);
  expect(doc).toContain("Due");
  const remit = between(doc, "REMIT TO", "Goods");
  expect(remit).toContain(company.name);
  expect(remit).toContain(instructions);
  expect(remit).toMatch(/Payment due by .+, quoting invoice/);

  // The despatch note says where the goods came from.
  await page.goto(`/despatches/${despatchNo}/print`);
  expect(between((await downloadPdf(page)).text, "SHIPPED FROM", "SOLD TO")).toContain(
    company.name,
  );
});

test("warns before shipping to an account put on stop after the list loaded", async ({
  page,
  rpc,
}) => {
  const job = await newJob(rpc);
  await rpc.bookToStock({ woNo: job.woNo, quantity: 100 });

  await page.goto("/despatch");
  const search = page.getByPlaceholder("Search lines…");
  await expect(search).toBeVisible();
  await search.fill(job.code);
  const box = page.getByRole("checkbox", { name: /Select line/ }).first();
  await box.check();
  // The list does not let an on-stop line be ticked (queues.spec.ts); the dialog reads the
  // account again when it opens, for one put on stop since the list loaded.
  await rpc.updateCustomer({ code: job.code, creditStatus: "on_stop" });
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(dialog.getByRole("alert").first()).toContainText("is on stop");
  await expect(dialog.getByRole("button", { name: "Ship and invoice" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
});
