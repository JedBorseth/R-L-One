import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc } from "./quotes-helpers.ts";
import { testCode } from "./test-codes.ts";

/**
 * Purchasing and stock forms keep what is typed when somebody else changes the same record, and
 * refuse what they can't read instead of leaving it out. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });
test.setTimeout(120_000);

interface Po {
  readonly poNo: number;
  readonly lines: ReadonlyArray<{ readonly id: number; readonly lineNo: number }>;
}

/** Another person's change reaches the page by polling every 10 seconds without a live feed. */
const SEEN = { timeout: 30_000 };

/** A sundry PO of three lines, 100 of each, the last one already complete. */
async function newOrder(request: APIRequestContext) {
  const supplierCode = testCode("P");
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Forms ${supplierCode}` });
  const po = await rpc<Po>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
    lines: ["ZZ wrap", "ZZ labels", "ZZ tape"].map((description, index) => ({
      description,
      quantity: 100,
      price: 2,
      dueOn: businessDaysFromToday(index + 2),
    })),
  });
  await rpc(request, "receiveGoods", {
    poNo: po.poNo,
    lines: [{ poLineId: po.lines[2]!.id, quantity: 100 }],
  });
  return { supplierCode, po };
}

test("a receipt keeps what is typed when lines are shown, cancelled or left empty", async ({
  page,
  request,
}) => {
  const { po } = await newOrder(request);
  await page.goto(`/purchasing/${po.poNo}`);
  await page.getByRole("button", { name: "Receive goods" }).click(SEEN);
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  const first = dialog.getByLabel("Quantity received for line 1");
  const second = dialog.getByLabel("Quantity received for line 2");
  await dialog.getByLabel("Supplier advice note").fill("ZZ-ADV-1");
  await first.fill("40");

  // Showing the complete lines adds them, and keeps the note and the quantity.
  await dialog.getByLabel(/Show complete lines/).click();
  await expect(dialog.getByLabel("Quantity received for line 3")).toHaveValue("");
  await expect(first).toHaveValue("40");
  await expect(dialog.getByLabel("Supplier advice note")).toHaveValue("ZZ-ADV-1");

  // Every line starts blank; line 2's delivery is typed too.
  await expect(second).toHaveValue("");
  await second.fill("5");

  // Somebody else cancels line 2 meanwhile: it stays, marked, until its quantity is cleared.
  await rpc(request, "cancelPurchaseOrderLine", { id: po.lines[1]!.id });
  await expect(dialog.getByText("Cancelled by somebody else")).toBeVisible(SEEN);
  await expect(first).toHaveValue("40");
  await dialog.getByRole("button", { name: "Book receipt" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Line 2 has been cancelled");
  await second.fill("");

  // A line nothing came on can't be closed by a receipt, and says so.
  await first.fill("");
  await dialog.getByLabel("Close line 1").click();
  await dialog.getByRole("button", { name: "Book receipt" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Line 1: nothing is received on it");
  await dialog.getByLabel("Close line 1").click();
  await first.fill("40");
  await dialog.getByRole("button", { name: "Book receipt" }).click();
  await expect(dialog).toBeHidden(SEEN);
  await expect
    .poll(async () => {
      const order = await rpc<{ lines: ReadonlyArray<{ receivedQty: number }> }>(
        request,
        "getPurchaseOrder",
        { poNo: po.poNo },
      );
      return order.lines.map((l) => l.receivedQty);
    })
    .toEqual([40, 0, 100]);
});

test("receive by supplier keeps a delivery through a date filter and another person's receipt", async ({
  page,
  request,
}) => {
  const { supplierCode, po } = await newOrder(request);
  await page.goto(`/goods-in/by-supplier?supplier=${supplierCode}`);
  const first = page.getByLabel(`Quantity received for PO ${po.poNo} line 1`);
  const second = page.getByLabel(`Quantity received for PO ${po.poNo} line 2`);
  await expect(second).toBeVisible(SEEN);
  await page.getByLabel("Delivery note no.").fill("ZZ-DN-1");
  await first.fill("30");

  // Only line 2 is due then; line 1 stays, because it is typed on.
  await page.getByLabel("Due from").fill(businessDaysFromToday(3));
  await expect(second).toBeVisible();
  await expect(first).toHaveValue("30");
  await expect(page.getByLabel("Delivery note no.")).toHaveValue("ZZ-DN-1");

  await second.fill("70");
  await rpc(request, "completePurchaseOrderLine", { id: po.lines[1]!.id });
  await expect(page.getByText("Closed by somebody else")).toBeVisible(SEEN);
  const book = page.getByRole("button", { name: "Book delivery" });
  await book.click();
  await expect(page.getByRole("alert")).toContainText(`PO ${po.poNo}/2 has been closed`);
  await second.fill("");

  // No date is asked for, and the page can still be used.
  const receivedOn = page.getByLabel("Received on");
  const today = await receivedOn.inputValue();
  await receivedOn.fill("");
  await book.click();
  await expect(page.getByRole("alert")).toContainText("Pick the date it arrived");
  await receivedOn.fill(today);
  await book.click();
  // Booked, line 1 is an ordinary line again: not due by the date asked for.
  await expect(first).toHaveCount(0, SEEN);
  const order = await rpc<{ lines: ReadonlyArray<{ receivedQty: number }> }>(
    request,
    "getPurchaseOrder",
    { poNo: po.poNo },
  );
  expect(order.lines.map((l) => l.receivedQty)).toEqual([30, 0, 100]);
});

test("a supplier invoice reads thousands commas and asks for a missing date", async ({
  page,
  request,
}) => {
  const { supplierCode } = await newOrder(request);
  await page.goto(`/supplier-invoices/new?supplier=${supplierCode}`);
  const tick = page.getByRole("checkbox", { name: /Allocate GRN \d+ line 3/ });
  await expect(tick).toBeVisible(SEEN);
  await page.getByLabel("Supplier invoice no.").fill(testCode("INV", 12));
  await tick.click();
  await page.getByRole("button", { name: "Add charge" }).click();
  await page.getByLabel("Charge description, 1").fill("ZZ freight");
  await page.getByLabel("Charge value, 1").fill("1,250.50");
  await expect(page.getByTestId("allocation-totals")).toContainText("$1,450.50");

  const date = page.getByLabel("Invoice date");
  const today = await date.inputValue();
  await date.fill("");
  const allocate = page.getByRole("button", { name: "Allocate invoice" });
  await allocate.click();
  await expect(page.getByText("Enter the invoice date.")).toBeVisible();
  await date.fill(today);
  await page.getByLabel("Due date").fill("2020-01-01");
  await allocate.click();
  await expect(page.getByText(/due date is before the invoice date/)).toBeVisible();
  await page.getByLabel("Due date").fill("");
  await allocate.click();
  await expect(page.getByRole("heading", { name: /^Supplier invoice ZZINV/ })).toBeVisible(SEEN);
});

test("adjusting one pallet leaves the others as somebody else left them", async ({
  page,
  request,
}) => {
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo: testCode("ADJ", 14),
    description: "ZZ e2e pallets",
  });
  const pallet = (quantityDelta: number, palletId?: number) =>
    rpc<{ id: number }>(request, "adjustStock", {
      partId: part.id,
      quantityDelta,
      reasonText: "ZZ e2e stock",
      confirmSharedStock: true,
      ...(palletId === undefined ? {} : { palletId }),
    });
  const mine = await pallet(100);
  const theirs = await pallet(50);
  await page.goto(`/stock/${part.id}`);
  await page.getByRole("button", { name: "Adjust stock" }).click(SEEN);
  const dialog = page.getByRole("dialog", { name: "Adjust pallet stock" });
  await dialog.getByLabel(`New quantity for pallet ${mine.id}`).fill("90");
  await pallet(-20, theirs.id);
  // The dialog shows the other change; the box nobody typed in has to follow it.
  await expect(
    dialog.getByRole("row").filter({
      has: page.getByLabel(`New quantity for pallet ${theirs.id}`),
    }),
  ).toContainText("30", { timeout: 45_000 });
  await dialog.getByLabel("Reason", { exact: true }).fill("ZZ recount");
  await dialog.getByLabel(/Confirm shared stock/).click();
  await dialog.getByRole("button", { name: "Save adjustment" }).click();
  await expect(dialog).toBeHidden(SEEN);
  const after = await rpc<{ physical: number }>(request, "getPart", { id: part.id });
  expect(after.physical).toBe(120);
  await rpc(request, "updatePart", { id: part.id, active: false });
});

test("outstanding purchase orders values a line at what is still to come", async ({
  page,
  request,
}) => {
  const { supplierCode, po } = await newOrder(request);
  await rpc(request, "receiveGoods", {
    poNo: po.poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: 40 }],
  });
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto(`/reports/outstanding-purchase-orders?supplier=${supplierCode}`);
  // 100 at 2.00 with 40 in: 60 to come. The untouched line is still worth all of its 200.
  const row = (lineNo: number) => page.getByRole("row").filter({ hasText: `${po.poNo}/${lineNo}` });
  await expect(row(1)).toContainText("120.00", SEEN);
  await expect(row(2)).toContainText("200.00");
  await expect(page.getByRole("row").last()).toContainText("320.00");
});
