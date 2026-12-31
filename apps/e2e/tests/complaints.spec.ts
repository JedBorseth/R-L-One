import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/** Complaints, with the return and redo that answered them. Every record is a made-up ZZ one. */

/** A job's stock booked and shipped, and part of it sent back. */
async function returned(request: APIRequestContext) {
  const job = await newJob(request);
  const tax = await newTaxCode(request, 0);
  await rpc(request, "updateCustomer", { code: job.code, taxCode: tax.code });
  await rpc(request, "bookToStock", { woNo: job.woNo, quantity: 1000 });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: job.code, includeWithoutStock: true },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const despatch = await rpc<{ despatchNo: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createDespatch",
    {
      customerCode: job.code,
      lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 600 }],
    },
  );
  const { returnNo } = await rpc<{ returnNo: number }>(request, "recordCustomerReturn", {
    despatchNo: despatch.despatchNo,
    reason: "damaged",
    lines: [{ despatchLineId: despatch.lines[0]!.id, quantity: 50, disposition: "scrap" }],
  });
  return { ...job, despatchNo: despatch.despatchNo, returnNo };
}

test("raises a complaint from a BOL, links the return and redo job, and closes it", async ({
  page,
  request,
}) => {
  const r = await returned(request);
  await page.goto(`/despatches/${r.despatchNo}`);
  await page.getByRole("button", { name: "Raise complaint" }).click({ timeout: 30_000 });
  const raise = page.getByRole("dialog", { name: "Raise a complaint" });
  await expect(raise.getByLabel("BOL")).toHaveValue(String(r.despatchNo));
  await raise.getByRole("button", { name: "Raise complaint" }).click();
  await expect(raise.getByRole("alert")).toContainText("Pick what the complaint is about");
  await raise.getByRole("combobox", { name: "Reason" }).click();
  await page.getByRole("option", { name: "Print fault" }).click();
  await raise.getByLabel("Notes").fill("ZZ logo too dark");
  await raise.getByRole("button", { name: "Raise complaint" }).click();
  await expect(raise).toBeHidden();

  await expect(page).toHaveURL(/\/complaints\/\d+$/);
  const complaintNo = page.url().split("/").pop()!;
  await expect(page.getByText("ZZ logo too dark")).toBeVisible();
  const link = page.getByRole("dialog", { name: `Link to complaint ${complaintNo}` });
  const linkOne = async (what: string, no: number) => {
    await page.getByRole("button", { name: "Link", exact: true }).click();
    await link.getByRole("combobox", { name: "What" }).click();
    await page.getByRole("option", { name: what }).click();
    await link.getByLabel("Number").fill(String(no));
    await link.getByRole("button", { name: "Link", exact: true }).click();
  };
  await linkOne("Return", r.returnNo);
  await expect(link).toBeHidden();
  await linkOne("Redo order", r.orderNo + 1_000_000);
  await expect(link.getByRole("alert")).toContainText("not found");
  await link.getByRole("button", { name: "Cancel" }).click();
  await linkOne("Redo job", r.woNo);
  await expect(link).toBeHidden();
  const linked = page.getByRole("table").first();
  await expect(linked.getByRole("row").filter({ hasText: "Return" })).toContainText(
    String(r.returnNo),
  );
  await expect(linked.getByRole("row").filter({ hasText: "Redo job" })).toContainText(
    String(r.woNo),
  );

  // Order entry says so when the item is ordered again, linked to the complaint.
  const order = await rpc<{ lines: ReadonlyArray<{ specNo: string }> }>(request, "getSalesOrder", {
    orderNo: r.orderNo,
  });
  const entry = await page.context().newPage();
  await entry.goto(`/specs/${order.lines[0]!.specNo}`);
  await entry.getByRole("link", { name: "New order" }).click({ timeout: 30_000 });
  const entryLine = entry.getByRole("region", { name: "Line 1", exact: true });
  await entryLine.getByLabel("Quantity", { exact: true }).fill("500");
  const problems = entryLine.getByRole("note", { name: "Past problems" });
  await expect(problems).toContainText("Print fault");
  await expect(problems.getByRole("link", { name: `Complaint ${complaintNo}` })).toBeVisible();
  await entry.close();

  // The linked job is a redo, so it is in the redo cost report.
  await page.goto(`/reports/redo-cost?customer=${r.code}`);
  await expect(page.getByRole("heading", { level: 1, name: "Redo cost" })).toBeVisible();
  const redo = page.getByRole("row").filter({
    has: page.getByRole("link", { name: String(r.woNo), exact: true }),
  });
  await expect(redo).toContainText(`Complaint ${complaintNo}`);
  await expect(redo).toContainText("Print fault");

  // On the order that shipped it, and on the open list.
  await page.goto(`/orders/${r.orderNo}`);
  await expect(page.getByRole("link", { name: complaintNo, exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await page.goto(`/complaints?customer=${r.code}`);
  await page.getByRole("link", { name: complaintNo, exact: true }).click({ timeout: 30_000 });

  await page.getByRole("button", { name: "Close complaint" }).click();
  const close = page.getByRole("dialog", { name: `Close complaint ${complaintNo}?` });
  await close.getByLabel("What was done about it").fill("ZZ remade and shipped");
  await close.getByRole("button", { name: "Close complaint" }).click();
  await expect(close).toBeHidden();
  await expect(page.getByText("ZZ remade and shipped")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open again" })).toBeVisible();
  await page.goto(`/complaints?customer=${r.code}`);
  await expect(page.getByText("No complaints match")).toBeVisible({ timeout: 30_000 });
});

test("finds the order by the customer's PO, then starts its return and its redo from the complaint", async ({
  page,
  request,
}) => {
  const r = await returned(request);
  const customerPo = `PO-${r.code}`;

  await page.goto("/complaints");
  await page.getByRole("button", { name: "Raise complaint" }).click({ timeout: 30_000 });
  const raise = page.getByRole("dialog", { name: "Raise a complaint" });
  await raise.getByRole("combobox", { name: "Order or their PO" }).click();
  await page.getByPlaceholder("Their PO, or our order number…").fill(customerPo);
  await page
    .getByRole("option")
    .filter({ hasText: String(r.orderNo) })
    .click();
  // The order says whose it is.
  await expect(raise.getByRole("combobox", { name: "Customer" })).toContainText(r.code);
  // Typing an order again and pressing Enter picks it: it never clears the one there.
  const order = raise.getByRole("combobox", { name: "Order or their PO" });
  await order.click();
  await expect(page.getByRole("option", { name: "None" })).toBeVisible();
  await page.getByPlaceholder("Their PO, or our order number…").fill(customerPo);
  await expect(page.getByRole("option", { name: "None" })).toHaveCount(0);
  await expect(page.getByRole("option").filter({ hasText: String(r.orderNo) })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(order).toContainText(String(r.orderNo));
  await raise.getByRole("combobox", { name: "Reason" }).click();
  await page.getByRole("option", { name: "Print fault" }).click();
  await raise.getByRole("button", { name: "Raise complaint" }).click();
  await expect(page).toHaveURL(/\/complaints\/\d+$/);
  const complaintNo = page.url().split("/").pop()!;

  // The return already on its BOL is offered.
  await page.getByRole("button", { name: `Link return ${r.returnNo}` }).click();
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Return" })
      .filter({ hasText: String(r.returnNo) }),
  ).toBeVisible();

  // Another one is recorded from here: the order's BOL is picked, and the return linked.
  await page.getByRole("button", { name: "Record return" }).click();
  const start = page.getByRole("dialog", { name: "Record a return", exact: true });
  await start.getByRole("combobox", { name: "BOL" }).click();
  await page
    .getByRole("option")
    .filter({ hasText: String(r.despatchNo) })
    .click();
  const record = page.getByRole("dialog", { name: `Record a return on BOL ${r.despatchNo}` });
  await record.getByRole("spinbutton").first().fill("10");
  await record.getByRole("combobox", { name: "Reason" }).click();
  await page.getByRole("option", { name: "Quality fault" }).click();
  await record.getByRole("button", { name: "Record return" }).click();
  await expect(page).toHaveURL(/\/returns\/\d+$/);
  await expect(page.getByRole("link", { name: complaintNo, exact: true })).toBeVisible({
    timeout: 30_000,
  });

  // The redo starts from the order's lines and is linked once entered.
  await page.goto(`/complaints/${complaintNo}`);
  await page.getByRole("link", { name: "Enter redo order" }).click({ timeout: 30_000 });
  await expect(page.getByText(`The redo for complaint ${complaintNo}`)).toBeVisible();
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await expect(line.getByLabel("Quantity", { exact: true })).not.toHaveValue("", {
    timeout: 30_000,
  });
  await page.getByLabel("Customer PO").fill(`${customerPo}-REDO`);
  await page.getByRole("button", { name: "Enter order" }).click();
  await expect(page.getByText("Linked as the redo for")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: `complaint ${complaintNo}` }).click();
  await expect(page.getByRole("row").filter({ hasText: "Redo order" })).toBeVisible();
});
