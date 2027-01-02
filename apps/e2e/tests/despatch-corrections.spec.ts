import { expect, type Rpc, test } from "./fixtures.ts";
import { issue } from "./invoice-helpers.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import { newJob, stubPrint } from "./print-helpers.ts";
import { testCode } from "./quotes-helpers.ts";
import { addCode, closeWith } from "./records.ts";
import { choose, contains, fillIn, isRefused, openDialog, press, rowWith, says } from "./screen.ts";
import { linesToShip, readyToShip, shipLine, shippedJob, zeroRate } from "./shipping-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * Putting a shipment and its invoice right: cancelling a despatch, the order's charges,
 * correcting a pending invoice and the gaps between its lines, each invoice line's order and PO, and RL Packaging's own
 * details on the printed documents. Every record is a made-up ZZ one.
 */

/** The lines of an invoice that print with a gap above them (none above the first). */
const gapsAbove = async (rpc: Rpc, invoiceNo: number) => {
  const invoice = await rpc.getInvoice({ invoiceNo });
  return invoice.lines.filter((l, i) => i > 0 && l.spaceBefore).map((l) => l.description);
};

test("cancels a shipment: stock back, line reopened, its pending invoice void", async ({
  page,
  rpc,
}) => {
  const { despatchNo, invoiceNo } = await shippedJob(rpc);

  await page.goto(`/despatches/${despatchNo}`);
  const dialog = await openDialog(page, "Cancel BOL", `Cancel BOL ${despatchNo}?`);
  await expect(dialog).toContainText(`Invoice ${invoiceNo}, not issued yet, is voided with it`);
  await expect(dialog).toContainText("The order lines reopen");
  // A reason is required.
  await isRefused(dialog, "Cancel BOL", "Say why");
  await dialog.getByLabel("Reason").fill("ZZ truck did not come");
  await closeWith(dialog, "Cancel BOL");

  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Cancelled/i);
  await expect(page.getByText("Cancelled: ZZ truck did not come")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel BOL" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Print BOL" })).toHaveCount(0);
});

test("explains that a shipment whose invoice is issued stands, and points to a credit note", async ({
  page,
  rpc,
}) => {
  const { despatchNo, invoiceNo } = await shippedJob(rpc, 200);
  await issue(rpc, invoiceNo);

  await page.goto(`/despatches/${despatchNo}`);
  const dialog = await openDialog(page, "Cancel BOL", `Cancel BOL ${despatchNo}?`);
  await expect(dialog).toContainText("has been issued, so the shipment stands");
  await expect(dialog).toContainText("Raise a credit note on the invoice");
  await expect(dialog.getByRole("link", { name: String(invoiceNo) })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel BOL" })).toHaveCount(0);
  await press(dialog, "Back", { exact: true });
  await expect(dialog).toBeHidden();
});

test("adds and corrects an order's charges without adding a line", async ({ page, rpc }) => {
  const { orderNo } = await newJob(rpc);
  const item = testCode(12);
  await addCode(rpc, "charge_type", item, `ZZ die ${item}`, { price: 85 });
  await page.goto(`/orders/${orderNo}`);
  // A cold dev server compiles the order page on first load.
  const heading = page.getByRole("heading", { name: "Charges", exact: true });
  await expect(heading).toBeVisible();
  const panel = page.locator("section").filter({ has: heading });
  await expect(panel).toContainText("No extra charges.");

  let dialog = await openDialog(panel, "Edit charges", `Charges on order ${orderNo}`);
  await press(dialog, "Add charge");
  await dialog.getByLabel("Charge 1 description").fill("ZZ print plates");
  await isRefused(dialog, "Save charges", 'Enter the value of "ZZ print plates"');
  await dialog.getByLabel("Charge 1 value").fill("120");
  await press(dialog, "Add charge");
  await fillIn(dialog, { "Charge 2 description": "ZZ pallets", "Charge 2 value": "15" });
  await dialog.getByLabel("Charge 2 every shipment").check();
  await closeWith(dialog, "Save charges");
  await says(panel, "ZZ print plates", "$120.00");
  await says(panel.getByRole("listitem").filter({ hasText: "ZZ pallets" }), "Every shipment");

  // Correct the plates and drop the pallets.
  await press(panel, "Edit charges");
  dialog = page.getByRole("dialog", { name: `Charges on order ${orderNo}` });
  await dialog.getByLabel("Charge 1 value").fill("135.5");
  await press(dialog, "Remove charge 2");
  // A charge item fills its name and usual price.
  await press(dialog, "Add charge");
  await choose(dialog, "Charge 2 type", `ZZ die ${item}`);
  await expect(dialog.getByLabel("Charge 2 description")).toHaveValue(`ZZ die ${item}`);
  await expect(dialog.getByLabel("Charge 2 value")).toHaveValue("85");
  await closeWith(dialog, "Save charges");
  await says(panel, "$85.00", "$135.50");
  await expect(panel).not.toContainText("ZZ pallets");
});

test("corrects a pending invoice's price, tax code, PO and notes, until it is issued", async ({
  page,
  rpc,
}) => {
  const { invoiceNo } = await shippedJob(rpc, 200);

  await page.goto(`/invoices/${invoiceNo}`);
  const dialog = await openDialog(page, "Edit", `Edit invoice ${invoiceNo}`, { exact: true });
  await dialog.getByLabel("Price, line 1").fill("1.25");
  await expect(dialog.getByTestId("edit-invoice-total")).toContainText("$250.00");
  await fillIn(dialog, { "PO, line 1": "ZZ-PO-LINE", "Customer PO": "ZZ-PO-HEAD" });
  await dialog.getByLabel("Notes").fill("ZZ price agreed by phone");
  await closeWith(dialog, "Save invoice");

  await expect(page.getByText("ZZ price agreed by phone")).toBeVisible();
  await expect(rowWith(page, "ZZ-PO-LINE")).toContainText("250.00");
  await expect(page.getByText("ZZ-PO-HEAD")).toBeVisible();

  // Issued, it is corrected with a credit note instead.
  await issue(rpc, invoiceNo);
  await page.reload();
  await expect(page.getByRole("button", { name: "Raise credit note" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

test("sets the charges apart from the goods with a gap staff can take out or add", async ({
  page,
  rpc,
}) => {
  const { code, orderNo, lineId } = await readyToShip(rpc);
  await zeroRate(rpc, code);
  await rpc.setOrderCharges({
    orderNo,
    charges: [
      { description: "ZZ die charge", value: 80 },
      { description: "ZZ delivery", value: 20 },
    ],
  });
  const { invoiceNo } = await shipLine(rpc, code, lineId, 200);
  const before = await rpc.getInvoice({ invoiceNo });

  // Staff move it: none above the die charge, one above the delivery.
  await page.goto(`/invoices/${invoiceNo}`);
  const dialog = await openDialog(page, "Edit", `Edit invoice ${invoiceNo}`, { exact: true });
  // Nothing prints above the first line, so it has no gap to set.
  await expect(dialog.getByLabel("Gap above line 1")).toHaveCount(0);
  await expect(dialog.getByLabel("Gap above line 2")).toBeChecked();
  await expect(dialog.getByLabel("Gap above line 3")).not.toBeChecked();
  await dialog.getByLabel("Gap above line 2").uncheck();
  await dialog.getByLabel("Gap above line 3").check();
  await closeWith(dialog, "Save invoice");

  // Goods, die charge, the gap, then the delivery.
  await expect(gapsAbove(rpc, invoiceNo!)).resolves.toEqual(["ZZ delivery"]);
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
  const job = await readyToShip(rpc, 300);
  await rpc.updateCustomer({ code: job.code, paymentTerms: "Net 30" });
  const second = await rpc.createOrderFromSpec({
    specNo: job.specNo,
    quantity: 500,
    price: 1.5,
    dueOn: "2027-01-08",
    customerPo: "ZZ-PO-TWO",
  });
  await rpc.bookToStock({ woNo: second.line.worksOrderNo, quantity: 200 });
  expect(await linesToShip(rpc, job.code)).toHaveLength(2);
  const { despatchNo, invoiceNo } = await rpc.createDespatch({
    customerCode: job.code,
    lines: [
      { salesOrderLineId: job.lineId, quantity: 300 },
      { salesOrderLineId: second.line.id, quantity: 200 },
    ],
  });

  // How to pay, from Setup > Company.
  const instructions = `ZZ cheques payable to RL Packaging, ref ${job.code}`;
  await page.goto("/setup/company");
  await page.getByLabel("How to pay").fill(instructions);
  await press(page, "Save company details");
  await expect(page.getByText("Company details saved")).toBeVisible();
  const company = await page.getByLabel("Company name").inputValue();

  // On screen: each line with its order and PO.
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByText("Several: see the lines")).toBeVisible();
  await expect(rowWith(page, `PO-${job.code}`)).toContainText(String(job.orderNo));
  await expect(rowWith(page, "ZZ-PO-TWO")).toContainText(String(second.order.orderNo));

  await stubPrint(page);
  await page.goto(`/invoices/${invoiceNo}/print`);
  const doc = (await downloadPdf(page)).text;
  // Each line names its own PO and order.
  expect(doc).toContain(`Your PO PO-${job.code} · Our order ${job.orderNo}`);
  contains(doc, `Your PO ZZ-PO-TWO · Our order ${second.order.orderNo}`, "Due");
  const remit = between(doc, "REMIT TO", "Goods");
  contains(remit, company, instructions);
  expect(remit).toMatch(/Payment due by .+, quoting invoice/);

  // The despatch note says where the goods came from.
  await page.goto(`/despatches/${despatchNo}/print`);
  expect(between((await downloadPdf(page)).text, "SHIPPED FROM", "SOLD TO")).toContain(company);
});

test("warns before shipping to an account put on stop after the list loaded", async ({
  page,
  rpc,
}) => {
  const job = await readyToShip(rpc, 100);

  await page.goto("/despatch");
  const search = page.getByPlaceholder("Search lines…");
  await expect(search).toBeVisible();
  await search.fill(job.code);
  await page
    .getByRole("checkbox", { name: /Select line/ })
    .first()
    .check();
  // The list does not let an on-stop line be ticked (queues.spec.ts); the dialog reads the
  // account again when it opens, for one put on stop since the list loaded.
  await rpc.updateCustomer({ code: job.code, creditStatus: "on_stop" });
  const dialog = await openDialog(page, "Create shipment…", "Create BOL");
  await expect(dialog.getByRole("alert").first()).toContainText("is on stop");
  await expect(dialog.getByRole("button", { name: "Ship and invoice" })).toBeDisabled();
  await press(dialog, "Cancel");
});
