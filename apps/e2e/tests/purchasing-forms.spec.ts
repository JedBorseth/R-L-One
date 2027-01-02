import { openReceipt, receivePo, stockAt, stockedPart, sundryPo } from "./buying-records.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { fillIn, press, rowWith } from "./screen.ts";
import { testCode } from "./test-codes.ts";

test.setTimeout(120_000);

/** Another person's change reaches the page by polling every 10 seconds without a live feed. */
const SEEN = { timeout: 30_000 };

/** A sundry PO of three lines, 100 of each, the last one already complete. */
async function newOrder(rpc: Rpc) {
  const lines = ["ZZ wrap", "ZZ labels", "ZZ tape"].map((description, index) => ({
    description,
    quantity: 100,
    price: 2,
    dueOn: businessDaysFromToday(index + 2),
  }));
  const po = await sundryPo(rpc, lines);
  await receivePo(rpc, po, [0, 0, 100]);
  return po;
}

/** How much of each line of a PO is received. */
const receivedQtys = async (rpc: Rpc, poNo: number) =>
  (await rpc.getPurchaseOrder({ poNo })).lines.map((l) => l.receivedQty);

test("a receipt keeps what is typed when lines are shown, cancelled or left empty", async ({
  page,
  rpc,
}) => {
  const { poNo, lines } = await newOrder(rpc);
  const dialog = await openReceipt(page, poNo);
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
  await rpc.cancelPurchaseOrderLine({ id: lines[1]!.id });
  await expect(dialog.getByText("Cancelled by somebody else")).toBeVisible(SEEN);
  await expect(first).toHaveValue("40");
  await press(dialog, "Book receipt");
  await expect(dialog.getByRole("alert")).toContainText("Line 2 has been cancelled");
  await second.fill("");

  // A line nothing came on can't be closed by a receipt, and says so.
  await first.fill("");
  await dialog.getByLabel("Close line 1").click();
  await press(dialog, "Book receipt");
  await expect(dialog.getByRole("alert")).toContainText("Line 1: nothing is received on it");
  await dialog.getByLabel("Close line 1").click();
  await first.fill("40");
  await press(dialog, "Book receipt");
  await expect(dialog).toBeHidden(SEEN);
  await expect.poll(() => receivedQtys(rpc, poNo)).toEqual([40, 0, 100]);
});

test("receive by supplier keeps a delivery through a date filter and another person's receipt", async ({
  page,
  rpc,
}) => {
  const { code, poNo, lines } = await newOrder(rpc);
  await page.goto(`/goods-in/by-supplier?supplier=${code}`);
  const first = page.getByLabel(`Quantity received for PO ${poNo} line 1`);
  const second = page.getByLabel(`Quantity received for PO ${poNo} line 2`);
  await expect(second).toBeVisible(SEEN);
  await page.getByLabel("Delivery note no.").fill("ZZ-DN-1");
  await first.fill("30");

  // Only line 2 is due then; line 1 stays, because it is typed on.
  await page.getByLabel("Due from").fill(businessDaysFromToday(3));
  await expect(second).toBeVisible();
  await expect(first).toHaveValue("30");
  await expect(page.getByLabel("Delivery note no.")).toHaveValue("ZZ-DN-1");

  await second.fill("70");
  await rpc.completePurchaseOrderLine({ id: lines[1]!.id });
  await expect(page.getByText("Closed by somebody else")).toBeVisible(SEEN);
  const book = page.getByRole("button", { name: "Book delivery" });
  await book.click();
  await expect(page.getByRole("alert")).toContainText(`PO ${poNo}/2 has been closed`);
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
  expect(await receivedQtys(rpc, poNo)).toEqual([30, 0, 100]);
});

test("a supplier invoice reads thousands commas and asks for a missing date", async ({
  page,
  rpc,
}) => {
  const { code } = await newOrder(rpc);
  await page.goto(`/supplier-invoices/new?supplier=${code}`);
  const tick = page.getByRole("checkbox", { name: /Allocate GRN \d+ line 3/ });
  await expect(tick).toBeVisible(SEEN);
  await page.getByLabel("Supplier invoice no.").fill(testCode("INV", 12));
  await tick.click();
  await press(page, "Add charge");
  await fillIn(page, { "Charge description, 1": "ZZ freight", "Charge value, 1": "1,250.50" });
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

test("adjusting one pallet leaves the others as somebody else left them", async ({ page, rpc }) => {
  const { partId, palletId: mine } = await stockedPart(rpc, { quantity: 100 });
  const { id: theirs } = await stockAt(rpc, partId, 50);
  await page.goto(`/stock/${partId}`);
  await page.getByRole("button", { name: "Adjust stock" }).click(SEEN);
  const dialog = page.getByRole("dialog", { name: "Adjust pallet stock" });
  await dialog.getByLabel(`New quantity for pallet ${mine}`).fill("90");
  await rpc.adjustStock({
    partId,
    palletId: theirs,
    quantityDelta: -20,
    reasonText: "ZZ e2e stock",
    confirmSharedStock: true,
  });
  // The dialog shows the other change; the box nobody typed in has to follow it.
  await expect(
    dialog.getByRole("row").filter({
      has: page.getByLabel(`New quantity for pallet ${theirs}`),
    }),
  ).toContainText("30", { timeout: 45_000 });
  await dialog.getByLabel("Reason", { exact: true }).fill("ZZ recount");
  await dialog.getByLabel(/Confirm shared stock/).click();
  await press(dialog, "Save adjustment");
  await expect(dialog).toBeHidden(SEEN);
  expect((await rpc.getPart({ id: partId })).physical).toBe(120);
  await rpc.updatePart({ id: partId, active: false });
});

test("outstanding purchase orders values a line at what is still to come", async ({
  page,
  rpc,
}) => {
  const po = await newOrder(rpc);
  await receivePo(rpc, po, [40]);
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto(`/reports/outstanding-purchase-orders?supplier=${po.code}`);
  // 100 at 2.00 with 40 in: 60 to come. The untouched line is still worth all of its 200.
  const row = (lineNo: number) => rowWith(page, `${po.poNo}/${lineNo}`);
  await expect(row(1)).toContainText("120.00", SEEN);
  await expect(row(2)).toContainText("200.00");
  await expect(page.getByRole("row").last()).toContainText("320.00");
});
