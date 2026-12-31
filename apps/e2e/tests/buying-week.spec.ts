import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

/**
 * What a buyer's week has to add up to: goods credited are not asked for again, a supplier's bill
 * for more than came is kept and listed, and prices asked of several suppliers become the PO and
 * the price on file. ZZ data only.
 */

/** A sundry PO of 10 at $2.50 from a new supplier. */
async function openPo(request: APIRequestContext) {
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
  return { supplierCode, poNo: po.poNo, poLineId: po.lines[0]!.id };
}

test("sends back goods already credited without asking for the credit twice", async ({
  page,
  request,
}) => {
  const today = businessDaysFromToday(0);
  const { supplierCode, poNo, poLineId } = await openPo(request);
  const grn = await rpc<{ grnNo: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "receiveGoods",
    { poNo, lines: [{ poLineId, quantity: 10, damagedQty: 4, damageNote: "ZZ wet" }] },
  );
  await rpc(request, "allocatePurchaseInvoice", {
    supplierCode,
    invoiceNo: `ZZINV-${testCode(8)}`,
    invoiceDate: today,
    receipts: [{ grnLineId: grn.lines[0]!.id }],
  });
  const [damaged] = await rpc<ReadonlyArray<{ id: number }>>(request, "listPurchaseFollowUps", {
    poNo,
    openOnly: true,
  });
  await rpc(request, "recordSupplierCredit", {
    supplierCode,
    creditNo: `ZZCN-${testCode(8)}`,
    creditDate: today,
    lines: [{ description: "ZZ wet", value: 10, followUpId: damaged!.id }],
  });

  await page.goto(`/goods-in/${grn.grnNo}`);
  await expect(
    page.getByText("Nothing from this receipt has gone back to the supplier."),
  ).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Return PO line 1 to supplier" }).click();
  const dialog = page.getByRole("dialog", { name: "Return to supplier" });
  await dialog.getByLabel("Quantity returned").fill("4");
  await dialog.getByLabel("Reason").fill("ZZ wet, credited");
  await dialog.getByRole("button", { name: "Return goods" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  const returned = page.getByRole("row").filter({ hasText: "ZZ wet, credited" });
  await expect(returned).toBeVisible({ timeout: 30_000 });
  await expect(returned.getByRole("button", { name: /^Record the credit note/ })).toHaveCount(0);

  // Nothing is left to chase, and the order book says what was billed and given back.
  expect(await rpc(request, "listPurchaseFollowUps", { poNo, openOnly: true })).toEqual([]);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/po-lines?supplier=${supplierCode}&all=true`);
  const line = page.getByRole("row").filter({ hasText: `${poNo}/1` });
  await expect(line).toContainText("$25.00", { timeout: 30_000 });
  await expect(line).toContainText("$10.00");
});

test("keeps a bill for more than came, and lists it until the rest comes", async ({
  page,
  request,
}) => {
  const { supplierCode, poNo, poLineId } = await openPo(request);
  const grn = await rpc<{ grnNo: number }>(request, "receiveGoods", {
    poNo,
    lines: [{ poLineId, quantity: 6 }],
  });
  const invoiceNo = `ZZOVER-${testCode(8)}`;

  await page.goto(`/supplier-invoices/new?supplier=${supplierCode}`);
  const tick = page.getByRole("checkbox", { name: `Allocate GRN ${grn.grnNo} line 1` });
  await expect(tick).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Supplier invoice no.").fill(invoiceNo);
  await tick.click();
  await page.getByLabel(`Quantity to allocate, GRN ${grn.grnNo} line 1`).fill("10");
  await expect(page.getByText("4 more than came")).toBeVisible();
  const warning = page.getByRole("status", { name: "Billed and not received" });
  await expect(warning).toContainText("$10.00");

  // Said before it is saved, never kept without a yes.
  await page.getByRole("button", { name: "Allocate invoice" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /not come|not received/i })).toBeVisible();
  await warning
    .getByRole("checkbox", { name: "Yes, the supplier billed goods that have not come" })
    .click();
  await page.getByRole("button", { name: "Allocate invoice" }).click();
  await expect(page.getByRole("heading", { name: `Supplier invoice ${invoiceNo}` })).toBeVisible({
    timeout: 30_000,
  });

  // One list has what is billed and not here, and what is here and not billed.
  const other = await rpc<{ poNo: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createPurchaseOrder",
    {
      type: "sundry",
      supplierCode,
      lines: [{ description: "ZZ tape", quantity: 2, unitCode: "EAC", price: 7 }],
    },
  );
  await rpc(request, "receiveGoods", {
    poNo: other.poNo,
    lines: [{ poLineId: other.lines[0]!.id, quantity: 2 }],
  });
  const report = `/reports/unallocated-purchase-receipts?supplier=${supplierCode}`;
  await page.goto(report);
  await expect(
    page.getByRole("heading", { name: "Unmatched receipts and supplier invoices", level: 1 }),
  ).toBeVisible();
  const ahead = page.getByRole("row").filter({ hasText: `${poNo}/1` });
  await expect(ahead).toContainText(invoiceNo, { timeout: 30_000 });
  await expect(ahead).toContainText("$10.00");
  await expect(page.getByRole("row").filter({ hasText: `${other.poNo}/1` })).toContainText(
    "$14.00",
  );

  // The rest comes: it is on the invoice already, so nothing waits on either side.
  await rpc(request, "receiveGoods", { poNo, lines: [{ poLineId, quantity: 4 }] });
  await page.goto(report);
  await expect(page.getByRole("row").filter({ hasText: `${other.poNo}/1` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(ahead).toHaveCount(0);
  expect(await rpc(request, "listPurchaseFollowUps", { poNo, openOnly: true })).toEqual([]);
});

test("asks two mills for a board price, compares them, and buys from the one picked", async ({
  page,
  request,
}) => {
  const tag = testCode(8);
  const mills = ["A", "B"].map((x) => ({ code: `${tag}${x}`, name: `ZZ Mill ${tag} ${x}` }));
  for (const mill of mills) await rpc(request, "createSupplier", mill);
  const grade = `ZZ ${tag} C`;
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e priced board",
    ect: 32,
  });

  await page.goto("/purchasing/supplier-requests");
  const ask = page.getByRole("dialog", { name: "New quote request" });
  await expect(async () => {
    if (!(await ask.isVisible())) await page.getByRole("button", { name: "New request" }).click();
    await expect(ask).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  const pickMill = async (field: string, mill: { code: string; name: string }) => {
    await ask.getByRole("combobox", { name: field }).click();
    await page.getByPlaceholder("Search supplier name or code…").fill(mill.name);
    await page.getByRole("option", { name: mill.name }).click();
  };
  await pickMill("Supplier", mills[0]!);
  await pickMill("Ask others too", mills[1]!);
  await ask.getByRole("checkbox", { name: "Board sheets" }).click();
  await ask.getByRole("combobox", { name: "Grade" }).click();
  await page.getByPlaceholder("Search grade, e.g. 32 C…").fill(tag);
  await page.getByRole("option", { name: new RegExp(grade) }).click();
  await ask.getByLabel("Width (in)").fill("48");
  await ask.getByLabel("Length (in)").fill("96");
  await ask.getByLabel("Quantities (sheets)").fill("500");
  await ask.getByRole("button", { name: "Make 2 requests" }).click();
  await expect(page).toHaveURL(/\/supplier-requests\/\d+$/, { timeout: 30_000 });

  // The other mill's answer, then this one's typed on its page.
  const requestTo = async (mill: { code: string }) => {
    const [made] = await rpc<ReadonlyArray<{ requestNo: number }>>(
      request,
      "listSupplierRequests",
      { supplierCode: mill.code },
    );
    return made!.requestNo;
  };
  const first = await requestTo(mills[0]!);
  const second = await requestTo(mills[1]!);
  await rpc(request, "recordSupplierRequestReply", {
    requestNo: second,
    prices: [{ seq: 1, price: 88.5 }],
  });
  await page.goto(`/purchasing/supplier-requests/${first}`);
  await page.getByLabel(/^Price at 500/).fill("95");
  await page.getByRole("button", { name: "Save reply" }).click();
  const compared = page.getByRole("table", { name: "Suppliers side by side" });
  await expect(compared).toContainText("$95.00", { timeout: 30_000 });
  await expect(compared.getByRole("cell").filter({ hasText: "Lowest" })).toContainText("$88.50");

  await compared.getByRole("button", { name: `Raise PO to ${mills[1]!.name}` }).click();
  const order = page.getByRole("dialog", { name: `Raise a PO to ${mills[1]!.name}` });
  // 500 sheets of 32 ft² are 16 MSF.
  await expect(order).toContainText("$1,416.00", { timeout: 30_000 });
  await order.getByRole("button", { name: "Raise PO" }).click();
  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  const poNo = Number(page.url().split("/").pop());
  expect(await rpc<Record<string, unknown>>(request, "getPurchaseOrder", { poNo })).toMatchObject({
    supplierCode: mills[1]!.code,
    supplierRequestNo: second,
    lines: [{ quantity: 500, price: 88.5 }],
  });

  // The supplier's own number is noted, and finds the order.
  await page.getByLabel("Supplier's order no.").fill(`ZZACK-${tag}`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await page.goto("/purchasing");
  await page.getByPlaceholder(/^Search PO/).fill(`ZZACK-${tag}`);
  await expect(page.getByRole("row").filter({ hasText: String(poNo) })).toBeVisible({
    timeout: 30_000,
  });

  // The price is the mill's from now on.
  const prices = await rpc<
    ReadonlyArray<{ supplierCode: string; bands: ReadonlyArray<{ pricePerMsf: number }> }>
  >(request, "listSupplierMaterials", { materialId: material.id });
  expect(prices.find((p) => p.supplierCode === mills[1]!.code)?.bands).toContainEqual(
    expect.objectContaining({ pricePerMsf: 88.5 }),
  );
});
