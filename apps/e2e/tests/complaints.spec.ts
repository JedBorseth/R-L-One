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
