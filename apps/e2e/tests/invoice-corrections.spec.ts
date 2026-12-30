import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** What goes wrong when invoices are corrected in a hurry, or by two people at once. */

interface Invoice {
  readonly invoiceNo: number;
  readonly customerPo: string;
  readonly narrative: string;
  readonly lines: ReadonlyArray<{ readonly id: number; readonly price: number }>;
}

const getInvoice = (request: APIRequestContext, invoiceNo: number) =>
  rpc<Invoice>(request, "getInvoice", { invoiceNo });

/** A pending manual invoice for a new ZZ customer: 100 boxes at `price`, taxed at `ratePct`. */
async function pendingInvoice(request: APIRequestContext, { price = 2, ratePct = 0 } = {}) {
  const code = testCode();
  const tax = await newTaxCode(request, ratePct);
  await rpc(request, "createCustomer", { code, name: `ZZ Correct ${code}`, taxCode: tax.code });
  const invoice = await rpc<Invoice>(request, "createManualInvoice", {
    customerCode: code,
    customerPo: "ZZ-PO-OLD",
    lines: [{ description: "ZZ correction boxes", quantity: 100, price, costPrice: 1 }],
  });
  return { code, taxCode: tax.code, invoiceNo: invoice.invoiceNo, lineId: invoice.lines[0]!.id };
}

test("editing an invoice keeps a colleague's change made meanwhile, and asks before dropping work", async ({
  page,
  request,
}) => {
  // Waits twice for a colleague's change to arrive: up to ten seconds each without the live
  // connection (docs/live-updates.md).
  test.setTimeout(90_000);
  const { invoiceNo, lineId } = await pendingInvoice(request);

  // Pending: Edit.
  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: `Edit invoice ${invoiceNo}` });
  await edit.getByLabel("Customer PO").fill("ZZ-PO-NEW");
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog");
  await expect(discard).toContainText("Discard changes?");
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await rpc(request, "updatePendingInvoice", {
    invoiceNo,
    lines: [{ invoiceLineId: lineId, price: 2.75 }],
  });
  // The page behind the form has the new price; the form must not send the old one back.
  await expect(page.locator("main")).toContainText("2.75", { timeout: 25_000 });
  await edit.getByRole("button", { name: "Save invoice" }).click();
  await expect(edit).toBeHidden();
  const edited = await getInvoice(request, invoiceNo);
  expect(edited.customerPo).toBe("ZZ-PO-NEW");
  expect(edited.lines[0]!.price).toBe(2.75);

  // Issued: Amend, whose notes keep their lines.
  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });
  await page.getByRole("button", { name: "Amend", exact: true }).click();
  const amend = page.getByRole("dialog", { name: `Amend invoice ${invoiceNo}` });
  await amend.getByLabel("Notes").fill("ZZ first line\nZZ second line");
  await amend.getByLabel("Reason for the amendment").fill("ZZ notes asked for");
  await page.keyboard.press("Escape");
  await expect(discard).toContainText("Discard changes?");
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await rpc(request, "amendIssuedInvoice", {
    invoiceNo,
    reason: "ZZ price agreed",
    lines: [{ invoiceLineId: lineId, price: 3.25 }],
  });
  await expect(page.locator("main")).toContainText("3.25", { timeout: 25_000 });
  await amend.getByRole("button", { name: "Save amendment" }).click();
  await expect(amend).toBeHidden();
  const amended = await getInvoice(request, invoiceNo);
  expect(amended.narrative).toBe("ZZ first line\nZZ second line");
  expect(amended.lines[0]!.price).toBe(3.25);
});

test("a forgotten charge goes on a pending invoice, and comes off again", async ({
  page,
  request,
}) => {
  // 100 at 2.00, no tax.
  const { invoiceNo } = await pendingInvoice(request);
  await page.goto(`/invoices/${invoiceNo}`);
  const editButton = page.getByRole("button", { name: "Edit", exact: true });
  await editButton.click();
  const edit = page.getByRole("dialog", { name: `Edit invoice ${invoiceNo}` });
  await edit.getByRole("button", { name: "Add charge" }).click();
  await edit.getByRole("button", { name: "Save invoice" }).click();
  await expect(edit.getByRole("alert")).toContainText("New line 1 needs a description");
  await edit.getByLabel("Description, new line 1").fill("ZZ rush charge");
  await edit.getByLabel("Quantity, new line 1").fill("2");
  await edit.getByLabel("Price, new line 1").fill("45");
  await expect(edit.getByTestId("edit-invoice-total")).toContainText("290.00");
  await edit.getByRole("button", { name: "Save invoice" }).click();
  await expect(edit).toBeHidden();
  await expect(page.locator("main")).toContainText("ZZ rush charge");
  await expect(page.locator("main")).toContainText("290.00");

  await editButton.click();
  await edit.getByRole("button", { name: "Take off line 2" }).click();
  await expect(edit.getByTestId("edit-invoice-total")).toContainText("200.00");
  await edit.getByRole("button", { name: "Save invoice" }).click();
  await expect(edit).toBeHidden();
  await expect(page.locator("main")).not.toContainText("ZZ rush charge");
});

test("an issued invoice keeps its terms when the customer's change, until it is amended", async ({
  page,
  request,
}) => {
  const { code, invoiceNo } = await pendingInvoice(request);
  await rpc(request, "updateCustomer", { code, paymentTerms: "Net 30" });
  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });
  await rpc(request, "updateCustomer", { code, paymentTerms: "Net 60" });

  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.locator("main")).toContainText("Net 30");
  await expect(page.locator("main")).not.toContainText("Net 60");
  await page.getByRole("button", { name: "Amend", exact: true }).click();
  const amend = page.getByRole("dialog", { name: `Amend invoice ${invoiceNo}` });
  await amend.getByLabel("Use the customer's address, terms and tax number").check();
  await amend.getByLabel("Reason for the amendment").fill("ZZ issued on the wrong terms");
  await amend.getByRole("button", { name: "Save amendment" }).click();
  await expect(amend).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("row").filter({ hasText: "Payment terms" })).toContainText("Net 60");
});

test("a credit shows the full unit price, and only the value earlier credits left", async ({
  page,
  request,
}) => {
  // 100 at 0.413 = 41.30, less a price credit of 100 at 0.10 = 10.00.
  const { code, invoiceNo, lineId } = await pendingInvoice(request, { price: 0.413 });
  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });
  const credit = await rpc<Invoice>(request, "createCreditNote", {
    invoiceNo,
    narrative: "ZZ overcharged",
    returnGoods: false,
    lines: [{ invoiceLineId: lineId, quantity: 100, price: 0.1 }],
  });

  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Raise credit note" }).click();
  const dialog = page.getByRole("dialog", { name: "Raise credit note" });
  await expect(dialog).toContainText("0.413");
  await dialog.getByRole("button", { name: "Credit everything left" }).click();
  await expect(dialog.getByTestId("credit-total")).toContainText("31.30");
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await expect(dialog).toBeHidden();

  // In the register a credit note counts below nothing: smallest total first puts it first.
  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByLabel("Search").fill(code);
  const rows = page.getByRole("row").filter({ hasText: code });
  await expect(rows).toHaveCount(2);
  const total = page.getByRole("columnheader", { name: "Total" });
  await total.getByRole("button").click();
  await expect(total).toHaveAttribute("aria-sort", "descending");
  await expect(rows.last()).toContainText(String(credit.invoiceNo));
  await total.getByRole("button").click();
  await expect(rows.first()).toContainText(String(credit.invoiceNo));
});

test("an issued credit note is amended, then voided, with a reason", async ({ page, request }) => {
  const { invoiceNo, lineId } = await pendingInvoice(request);
  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });
  const { invoiceNo: creditNo } = await rpc<Invoice>(request, "createCreditNote", {
    invoiceNo,
    narrative: "ZZ damaged",
    returnGoods: false,
    lines: [{ invoiceLineId: lineId, quantity: 50 }],
  });
  await rpc(request, "issueInvoices", { invoiceNos: [creditNo] });

  await page.goto(`/invoices/${creditNo}`);
  await page.getByRole("button", { name: "Amend", exact: true }).click({ timeout: 30_000 });
  const amend = page.getByRole("dialog", { name: `Amend credit note ${creditNo}` });
  await amend.getByLabel("Reason for the amendment").fill("ZZ miscounted");
  // More than the invoice has left to credit is refused, saying how much there is.
  const quantity = amend.getByLabel("Quantity, line 1");
  await quantity.fill("101");
  await amend.getByRole("button", { name: "Save amendment" }).click();
  await expect(amend.getByRole("alert")).toContainText("100 left to credit");
  await quantity.fill("40");
  await amend.getByRole("button", { name: "Save amendment" }).click();
  await expect(amend).toBeHidden();
  await expect(page.locator("main")).toContainText("80.00");

  await page.getByRole("button", { name: "Void", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: new RegExp(`Void .*${creditNo}`) });
  await dialog.getByLabel("Reason").fill("ZZ wrong invoice");
  await dialog.getByRole("button", { name: /^Void/ }).click();
  await expect(dialog).toBeHidden();
  const amendments = page.getByRole("table").filter({ hasText: "ZZ miscounted" });
  await expect(amendments.getByRole("row").filter({ hasText: "ZZ wrong invoice" })).toContainText(
    "Status",
  );
});

test("a tax rate of three decimals prints in full", async ({ page, request }) => {
  const { invoiceNo } = await pendingInvoice(request, { ratePct: 9.975 });
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.locator("main")).toContainText("(9.975%)");
});
