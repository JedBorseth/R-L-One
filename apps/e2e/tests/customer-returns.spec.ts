import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc, stubPrint } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * Customer returns (docs/quote-to-invoice-gaps.md 5.10): goods sent back against a BOL go
 * back into stock or are scrapped, can reopen the order line, and are credited from the
 * return. Every record is a made-up ZZ one.
 */

interface Despatchable {
  readonly salesOrderLineId: number;
  readonly outstanding: number;
}

const despatchable = (request: APIRequestContext, customerCode: string) =>
  rpc<ReadonlyArray<Despatchable>>(request, "listDespatchableLines", {
    customerCode,
    includeWithoutStock: true,
  });

/** A job's stock booked and 600 of its 1000 shipped, the invoice issued. */
async function shipped(request: APIRequestContext) {
  const job = await newJob(request);
  const tax = await newTaxCode(request, 0);
  await rpc(request, "updateCustomer", { code: job.code, taxCode: tax.code });
  await rpc(request, "bookToStock", { woNo: job.woNo, quantity: 1000 });
  const [line] = await despatchable(request, job.code);
  if (!line) throw new Error("the job's order line is not ready to ship");
  const despatch = await rpc<{ despatchNo: number; invoiceNo: number }>(request, "createDespatch", {
    customerCode: job.code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 600 }],
  });
  await rpc(request, "issueInvoices", { invoiceNos: [despatch.invoiceNo] });
  return { ...job, despatchNo: despatch.despatchNo, invoiceNo: despatch.invoiceNo };
}

test("records a return on a BOL, restocks it, reopens the line and credits it", async ({
  page,
  request,
}) => {
  const { code, orderNo, despatchNo, invoiceNo } = await shipped(request);
  expect((await despatchable(request, code))[0]?.outstanding).toBe(400);

  await page.goto(`/despatches/${despatchNo}`);
  await page.getByRole("button", { name: "Record return" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: `Record a return on BOL ${despatchNo}` });
  await expect(dialog).toContainText("600");
  // Nothing entered: refused.
  await dialog.getByRole("button", { name: "Record return" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter how many came back");
  await dialog.getByRole("spinbutton").first().fill("100");
  await dialog.getByRole("button", { name: "Record return" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Pick why");
  await dialog.getByRole("combobox", { name: "Reason" }).click();
  await page.getByRole("option", { name: "Damaged" }).click();
  await dialog.getByLabel("Notes").fill("ZZ crushed on the truck");
  await dialog.getByLabel("Ship them again").check();
  await dialog.getByRole("button", { name: "Record return" }).click();
  await expect(dialog).toBeHidden();

  // The return's page: restocked on a new pallet, the line reopened.
  await expect(page).toHaveURL(/\/returns\/\d+$/);
  const returnNo = Number(page.url().split("/").pop());
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Return ${returnNo}`);
  await expect(page.getByText("ZZ crushed on the truck")).toBeVisible();
  await expect(page.getByText("Yes: the order lines reopened")).toBeVisible();
  const lines = page.getByRole("table");
  await expect(lines).toContainText("Back to stock");
  await expect(lines).toContainText(/#\d+/);
  expect((await despatchable(request, code))[0]?.outstanding).toBe(500);

  // Nothing is credited yet: accounts' list has it, and the goods ship and are billed again.
  await page.goto(`/returns?customer=${code}&credited=no`);
  await expect(page.getByRole("row").filter({ hasText: String(returnNo) })).toContainText(
    "To credit",
    { timeout: 30_000 },
  );
  const [again] = await despatchable(request, code);
  const second = await rpc<{ invoiceNo: number }>(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: again!.salesOrderLineId, quantity: 100 }],
  });
  await page.goto(`/invoices/${second.invoiceNo}`);
  const billedAgain = page.getByRole("note", { name: "Delivery warning" });
  await expect(billedAgain).toContainText("It bills goods a second time", { timeout: 30_000 });
  await billedAgain.getByRole("link", { name: String(returnNo) }).click();

  // Marked as needing no credit, then put back.
  await page.getByRole("button", { name: "No credit needed…" }).click({ timeout: 30_000 });
  const waive = page.getByRole("dialog", { name: `No credit for return ${returnNo}?` });
  await waive.getByLabel("Why no credit is needed").fill("ZZ settled by phone");
  await waive.getByRole("button", { name: "No credit needed" }).click();
  await expect(page.getByText("Not needed: ZZ settled by phone")).toBeVisible();
  await page.getByRole("button", { name: "Needs a credit after all" }).click();
  await expect(page.getByText("The customer has not been credited")).toBeVisible();

  // Credited from the return, against the BOL's invoice.
  await page.getByRole("button", { name: "Credit the return" }).click();
  const credit = page.getByRole("dialog", { name: `Credit return ${returnNo}` });
  await expect(credit).toContainText(`invoice ${invoiceNo}`);
  await credit.getByRole("button", { name: "Raise credit note" }).click();
  await expect(credit).toBeHidden();
  await expect(page.getByRole("button", { name: "Credit the return" })).toHaveCount(0);
  const found = await rpc<{ creditNoteNo: number | null }>(request, "getCustomerReturn", {
    returnNo,
  });
  expect(found.creditNoteNo).not.toBeNull();
  await expect(page.getByRole("link", { name: String(found.creditNoteNo) })).toBeVisible();

  // Shown on the BOL, the order and the credit note.
  await page.goto(`/despatches/${despatchNo}`);
  await expect(page.getByRole("heading", { name: "Returns", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("link", { name: String(returnNo), exact: true })).toBeVisible();
  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("link", { name: `Return ${returnNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await page.goto(`/invoices/${found.creditNoteNo}`);
  await expect(page.getByRole("heading", { name: "Returns it credits" })).toBeVisible({
    timeout: 30_000,
  });

  // The returns list, and the returns note with a label for the pallet.
  await page.goto(`/returns?customer=${code}`);
  await expect(page.getByRole("link", { name: String(returnNo), exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await stubPrint(page);
  await page.goto(`/returns/${returnNo}/print`);
  await expect(page.getByRole("article", { name: "Returns note" })).toContainText("Damaged");
  await expect(page.getByRole("article", { name: "Pallet label 1" })).toContainText(
    "Returned goods",
  );
});

test("takes what came back off an invoice not issued yet, and puts it back", async ({
  page,
  request,
}) => {
  // Shipped off a pallet added by hand, with no delivery problem recorded.
  const job = await newJob(request);
  const tax = await newTaxCode(request, 0);
  await rpc(request, "updateCustomer", { code: job.code, taxCode: tax.code });
  const order = await rpc<{ lines: ReadonlyArray<{ id: number; partId: number }> }>(
    request,
    "getSalesOrder",
    { orderNo: job.orderNo },
  );
  const [line] = order.lines;
  await rpc(request, "adjustStock", {
    partId: line!.partId,
    quantityDelta: 1000,
    reasonText: "ZZ e2e stock",
  });
  const { despatchNo, invoiceNo, lines } = await rpc<{
    despatchNo: number;
    invoiceNo: number;
    lines: ReadonlyArray<{ id: number; pallets: ReadonlyArray<{ palletId: number }> }>;
  }>(request, "createDespatch", {
    customerCode: job.code,
    lines: [{ salesOrderLineId: line!.id, quantity: 600 }],
  });
  const { returnNo } = await rpc<{ returnNo: number }>(request, "recordCustomerReturn", {
    despatchNo,
    reason: "damaged",
    lines: [{ despatchLineId: lines[0]!.id, quantity: 100, disposition: "restock" }],
  });

  // No job booked the pallet in, so its new load tag is the pallet's own, not one of the job's.
  await page.goto(`/despatches/${despatchNo}`);
  await expect(page.getByRole("link", { name: "Print its new load tag" })).toHaveAttribute(
    "href",
    new RegExp(`^/stock/load-tags\\?pallets=(%22)?${lines[0]!.pallets[0]!.palletId}(%22)?$`),
    { timeout: 30_000 },
  );

  // Down to what the customer kept, no further.
  await page.goto(`/invoices/${invoiceNo}`);
  const edit = page.getByRole("dialog", { name: `Edit invoice ${invoiceNo}` });
  const quantity = edit.getByLabel("Quantity, line 1");
  const save = edit.getByRole("button", { name: "Save invoice" });
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  await expect(edit).toContainText(`Goods came back on return ${returnNo}`);
  await quantity.fill("400");
  await save.click();
  await expect(edit.getByRole("alert")).toContainText("no fewer than 500");
  await edit.getByRole("button", { name: "Take off what came back" }).click();
  await expect(quantity).toHaveValue("500");
  await expect(edit.getByLabel("Why the quantity billed changed")).toHaveValue(
    `Goods came back on return ${returnNo}`,
  );
  await save.click();
  await expect(edit).toBeHidden();
  const billed = async () =>
    (
      await rpc<{ lines: ReadonlyArray<{ quantity: number }> }>(request, "getInvoice", {
        invoiceNo,
      })
    ).lines[0]!.quantity;
  expect(await billed()).toBe(500);

  // That settles the return: nobody is asked to credit it as well.
  const creditIt = page.getByRole("button", { name: "Credit the return" });
  await page.goto(`/returns/${returnNo}`);
  await expect(
    page.getByText(`Not needed: Taken off invoice ${invoiceNo} before issue`),
  ).toBeVisible({ timeout: 30_000 });
  await expect(creditIt).toHaveCount(0);
  await page.goto(`/returns?customer=${job.code}`);
  await expect(page.getByRole("row").filter({ hasText: String(returnNo) })).toContainText(
    "Not needed",
    { timeout: 30_000 },
  );

  // Lowered by mistake: put back up to what shipped, with why.
  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  await expect(quantity).toHaveValue("500");
  await quantity.fill("601");
  await save.click();
  await expect(edit.getByRole("alert")).toContainText("no more than the 600 that shipped");
  await quantity.fill("600");
  await save.click();
  await expect(edit.getByRole("alert")).toContainText("Say why");
  await edit.getByLabel("Why the quantity billed changed").fill("ZZ the customer kept them");
  await save.click();
  await expect(edit).toBeHidden();
  expect(await billed()).toBe(600);

  // Billed again, so the return waits for a credit again.
  await page.goto(`/returns/${returnNo}`);
  await expect(page.getByText("The customer has not been credited")).toBeVisible({
    timeout: 30_000,
  });
  await expect(creditIt).toBeVisible();
});

test("scraps returned goods, and cancels the return recorded by mistake", async ({
  page,
  request,
}) => {
  const { code, despatchNo } = await shipped(request);
  await page.goto(`/despatches/${despatchNo}`);
  await page.getByRole("button", { name: "Record return" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: `Record a return on BOL ${despatchNo}` });
  await dialog.getByRole("spinbutton").first().fill("25");
  await dialog
    .getByRole("combobox", { name: /What happens to/ })
    .first()
    .click();
  await page.getByRole("option", { name: "Scrapped" }).click();
  await dialog.getByRole("combobox", { name: "Reason" }).click();
  await page.getByRole("option", { name: "Quality fault" }).click();
  await dialog.getByRole("button", { name: "Record return" }).click();
  await expect(dialog).toBeHidden();

  await expect(page).toHaveURL(/\/returns\/\d+$/);
  await expect(page.getByText("Nothing restocked")).toBeVisible();
  await expect(page.getByRole("table")).toContainText("Scrapped");
  // The line was not reopened: 400 still to ship.
  expect((await despatchable(request, code))[0]?.outstanding).toBe(400);

  // Cancelled with a reason: it stays, saying so, and all 600 can come back again.
  await page.getByRole("button", { name: "Cancel return" }).click();
  const cancel = page.getByRole("dialog", { name: /^Cancel return \d+\?$/ });
  await cancel.getByRole("button", { name: "Cancel return" }).click();
  await expect(cancel.getByRole("alert")).toContainText("Say why");
  await cancel.getByLabel("Reason").fill("ZZ wrong BOL");
  await cancel.getByRole("button", { name: "Cancel return" }).click();
  await expect(cancel).toBeHidden();
  await expect(
    page.getByText(/^Cancelled .*: ZZ wrong BOL\. It counts for nothing\.$/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Credit the return" })).toHaveCount(0);
  await page.goto(`/despatches/${despatchNo}`);
  await expect(page.getByText("Return cancelled")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Record return" }).click();
  await expect(dialog.getByRole("spinbutton").first()).toHaveAttribute("aria-valuemax", "600");
});

test("raises a job to make scrapped goods again, with the return or after", async ({
  page,
  request,
}) => {
  const { despatchNo } = await shipped(request);
  const dialog = page.getByRole("dialog", { name: `Record a return on BOL ${despatchNo}` });
  const scrap = async (quantity: string) => {
    await page.goto(`/despatches/${despatchNo}`);
    await page.getByRole("button", { name: "Record return" }).click({ timeout: 30_000 });
    await dialog.getByRole("spinbutton").first().fill(quantity);
    await dialog
      .getByRole("combobox", { name: /What happens to/ })
      .first()
      .click();
    await page.getByRole("option", { name: "Scrapped" }).click();
    await dialog.getByRole("combobox", { name: "Reason" }).click();
    await page.getByRole("option", { name: "Quality fault" }).click();
    await dialog.getByLabel("Ship them again").check();
  };
  const record = dialog.getByRole("button", { name: "Record return" });
  const again = page.getByRole("button", { name: "Make them again" });
  const dueOn = businessDaysFromToday(5);

  await scrap("25");
  await record.click();
  await expect(dialog.getByRole("alert")).toContainText("Pick the day the new job is due.");
  await dialog.getByLabel("Job due").fill(dueOn);
  await record.click();
  await expect(page).toHaveURL(/\/returns\/\d+$/);
  await expect(
    page.getByText(/^Job \d+ makes 25 again, as many as the order still needs\.$/),
  ).toBeVisible();
  await expect(again).toHaveCount(0);
  const { lines } = await rpc<{ lines: ReadonlyArray<{ replacementWoNo: number }> }>(
    request,
    "getCustomerReturn",
    { returnNo: Number(page.url().split("/").pop()) },
  );
  const woNo = lines[0]!.replacementWoNo;
  await expect(page.getByRole("link", { name: String(woNo), exact: true })).toBeVisible();
  expect(
    await rpc<{ quantity: number; dueOn: string }>(request, "getWorksOrder", { woNo }),
  ).toMatchObject({ quantity: 25, dueOn });

  await scrap("10");
  await dialog.getByLabel(/Raise a job to make the scrapped goods again/).uncheck();
  await record.click();
  await expect(page.getByText("No job yet")).toBeVisible();
  await again.click();
  const make = page.getByRole("dialog", { name: "Make the scrapped goods again" });
  await make.getByLabel("Job due").fill(dueOn);
  await make.getByRole("button", { name: "Raise job" }).click();
  await expect(make).toBeHidden();
  await expect(page.getByText("No job yet")).toHaveCount(0);
});

test("a load that came back whole is credited with its charges", async ({ page, request }) => {
  const job = await newJob(request);
  const tax = await newTaxCode(request, 0);
  await rpc(request, "updateCustomer", { code: job.code, taxCode: tax.code });
  await rpc(request, "bookToStock", { woNo: job.woNo, quantity: 200 });
  const [line] = await despatchable(request, job.code);
  const bol = await rpc<{
    despatchNo: number;
    invoiceNo: number;
    lines: ReadonlyArray<{ id: number }>;
  }>(request, "createDespatch", {
    customerCode: job.code,
    deliveryMethod: "carrier",
    lines: [{ salesOrderLineId: line!.salesOrderLineId, quantity: 200 }],
  });
  const { despatchNo, invoiceNo } = bol;
  // 200 at 1.50, and two pallets at 10.00.
  await rpc(request, "updatePendingInvoice", {
    invoiceNo,
    addLines: [{ description: "ZZ pallets", quantity: 2, price: 10 }],
  });
  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });

  // Refused at the door: nobody received it, so nobody has to be named.
  await page.goto(`/despatches/${despatchNo}`);
  await page.getByRole("button", { name: "Record delivery" }).click({ timeout: 30_000 });
  const form = page.getByRole("dialog", { name: `Record the delivery of BOL ${despatchNo}` });
  await form.getByRole("radio", { name: "Refused" }).click();
  await expect(form.getByLabel("Refused by (optional)")).toBeVisible();
  await form.getByLabel("What was wrong").fill("ZZ wrong size");
  await form.getByRole("button", { name: "Save delivery" }).click();
  await expect(form).toBeHidden();
  const record = page.getByRole("region", { name: "Delivery", exact: true });
  await expect(record).toContainText("recorded by");
  await expect(record).not.toContainText("Signed");

  const { returnNo } = await rpc<{ returnNo: number }>(request, "recordCustomerReturn", {
    despatchNo,
    reason: "wrong_item",
    lines: [{ despatchLineId: bol.lines[0]!.id, quantity: 200, disposition: "restock" }],
  });
  await page.goto(`/returns/${returnNo}`);
  await page.getByRole("button", { name: "Credit the return" }).click({ timeout: 30_000 });
  const credit = page.getByRole("dialog", { name: `Credit return ${returnNo}` });
  await expect(credit.getByLabel(/^ZZ pallets/)).toHaveValue("2");
  await credit.getByRole("button", { name: "Raise credit note" }).click();
  await expect(credit).toBeHidden();
  const { creditNoteNo } = await rpc<{ creditNoteNo: number }>(request, "getCustomerReturn", {
    returnNo,
  });
  expect(await rpc(request, "getInvoice", { invoiceNo: creditNoteNo })).toMatchObject({
    goodsTotal: 320,
  });
});

test("a credit for goods asks whether they came back, and records them scrapped", async ({
  page,
  request,
}) => {
  const { despatchNo, invoiceNo } = await shipped(request);
  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Raise credit note" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Raise credit note" });
  await dialog.getByLabel("Quantity to credit on line 1").fill("40");
  await dialog.getByLabel("Reason").fill("ZZ crushed corners");
  await dialog.getByRole("button", { name: "Raise credit note" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Say whether the goods came back");
  await dialog.getByRole("radio", { name: "Returned and scrapped" }).click();
  await dialog.getByRole("button", { name: "Raise credit note" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("heading", { name: /^Credit note 9\d{5}/ })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("Returned and scrapped", { exact: true })).toBeVisible();

  // A return on its BOL can take only the rest.
  await page.goto(`/despatches/${despatchNo}`);
  await page.getByRole("button", { name: "Record return" }).click({ timeout: 30_000 });
  await expect(page.getByRole("dialog")).toContainText("40 back on a credit note");
});
