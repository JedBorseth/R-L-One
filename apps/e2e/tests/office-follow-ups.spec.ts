import type { Page } from "@playwright/test";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { holds } from "./office-helpers.ts";
import { downloadPdf } from "./pdf-text.ts";
import { closeWith } from "./records.ts";
import {
  contains,
  fillIn,
  isRefused,
  openDialog,
  photo,
  press,
  rowWith,
  says,
  shows,
} from "./screen.ts";
import { createShipment, readyToShip, restFollows, shipLine } from "./shipping-helpers.ts";
import { boughtForOrder } from "./transport-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * What the order desk follows up on by hand: a BOL typed wrong, an account let through on
 * credit, a pickup nobody came for, goods a supplier sent straight to the customer, a supplier's
 * new date, a late line with nobody on it, a customer to tell before their goods leave, and the
 * tag of a pallet no job made. Every record is a made-up ZZ one.
 */

/** Another screen's change, or a first load, can take a moment. */
const SEEN = { timeout: 30_000 };

/** Ticks the customer's one line on the Shipping page, whose row says `words`, to ship it. */
async function shipRowSaying(page: Page, code: string, words: string) {
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  const row = rowWith(page, code);
  await expect(row).toContainText(words);
  await row.getByRole("checkbox", { name: /Select line/ }).check();
  return openDialog(page, "Create shipment…", "Create BOL");
}

/** The one BOL made for a customer. */
async function bolOf(rpc: Rpc, customerCode: string) {
  const [bol] = await rpc.listDespatches({ customerCode });
  if (!bol) throw new Error("no shipment was made");
  return rpc.getDespatch({ despatchNo: bol.despatchNo });
}

/** Receives the 250 a PO of `boughtForOrder` is for. */
async function receiveAll(rpc: Rpc, poNo: number, more: { directToCustomer?: boolean } = {}) {
  const po = await rpc.getPurchaseOrder({ poNo });
  const lines = [{ poLineId: po.lines[0]!.id, quantity: 250 }];
  return rpc.receiveGoods({ poNo, ...more, lines });
}

/** A BOL of our own goods: all 250 in stock of a job's order line. */
async function shipped(rpc: Rpc, more: Parameters<typeof shipLine>[4]) {
  const ready = await readyToShip(rpc, 250);
  const { despatchNo } = await shipLine(rpc, ready.code, ready.lineId, 250, more);
  return { ...ready, despatchNo };
}

test("a BOL's pallets, weight and notes are corrected without cancelling it", async ({
  page,
  rpc,
}) => {
  const { despatchNo } = await shipped(rpc, { palletCount: 1, grossWeight: 400 });

  await page.goto(`/despatches/${despatchNo}`);
  const dialog = await openDialog(page, "Correct BOL", `Correct BOL ${despatchNo}`, SEEN);
  await dialog.getByLabel("Pallets", { exact: true }).fill("3");
  await fillIn(dialog, { "Gross weight (lb)": "642", "Notes on the BOL": "ZZ use dock 4" });
  await closeWith(dialog, "Save");
  await shows(page, "642 lb", "ZZ use dock 4");
  // What was not touched stands, and the BOL is still the same one.
  expect(await rpc.getDespatch({ despatchNo })).toMatchObject({
    status: "confirmed",
    palletCount: 3,
    totalQuantity: 250,
  });
});

test("an account on stop ships from the Shipping screen once a credit override lets it", async ({
  page,
  rpc,
}) => {
  const { code } = await readyToShip(rpc, 250);
  await rpc.updateCustomer({ code, creditStatus: "on_stop" });
  await rpc.createCreditOverride({
    customerCode: code,
    kind: "despatch",
    reason: `ZZ paid ${code}`,
  });

  await expect(await shipRowSaying(page, code, "Let through by")).toBeVisible();
});

test("a customer's usual carrier and third-party billing fill in on a new BOL", async ({
  page,
  rpc,
}) => {
  const { code, ref } = await readyToShip(rpc, 250);
  await rpc.updateCustomer({
    code,
    deliveryMethod: "carrier",
    carrierName: "ZZ Freightways",
    freightBillTo: "ZZ Freight Payers, acct 9",
    freightClass: "70",
  });

  const dialog = await createShipment(page, code, ref);
  await holds(dialog, { Carrier: "ZZ Freightways" }, { exact: true });
  await holds(dialog, { "Freight class": "70", "Bill freight to": "ZZ Freight Payers, acct 9" });
  // Typed over, only this BOL changes.
  await dialog.getByLabel("Freight class").fill("85");
  await restFollows(dialog, ref);
  await closeWith(dialog, "Ship and invoice");
  expect(await bolOf(rpc, code)).toMatchObject({
    haulier: "ZZ Freightways",
    freightBillTo: "ZZ Freight Payers, acct 9",
    freightClass: "85",
  });
});

test("a pickup that is ready is listed with its wait until the customer collects", async ({
  page,
  rpc,
}) => {
  const { code, despatchNo } = await shipped(rpc, { deliveryMethod: "pickup" });
  await rpc.setReadyForPickup({ despatchNo, ready: true });

  await page.goto(`/despatches?customer=${code}&pickup=waiting`);
  await expect(page.getByRole("columnheader", { name: "Waiting" })).toBeVisible();
  await expect(rowWith(page, String(despatchNo))).toContainText("Today");
  await rpc.setReadyForPickup({ despatchNo, ready: false });
  await expect(page.getByText("No BOLs match.")).toBeVisible();
});

test("the customer's status page shows the carrier, its PRO number and the signed proof", async ({
  page,
  browser,
  rpc,
}) => {
  const { orderNo, despatchNo } = await shipped(rpc, {
    deliveryMethod: "carrier",
    haulier: "ZZ Freightways",
    proNumber: "ZZ-PRO-88",
  });
  const { token } = await rpc.createStatusLink({ orderNo });

  await page.goto(`/despatches/${despatchNo}`);
  const tick = page.getByRole("checkbox", {
    name: "The customer can open it from their order-status page",
  });
  await expect(tick).toBeChecked();
  await page.getByLabel("Proof of delivery file").setInputFiles(photo("zz-signed-bol.png"));
  await expect(page.getByText("zz-signed-bol.png")).toBeVisible();

  const baseURL = test.info().project.use.baseURL;
  const customer = await browser.newContext(baseURL ? { baseURL } : {});
  try {
    const view = await customer.newPage();
    await view.goto(`/s/${token}`);
    const order = view.getByRole("region", { name: `Order ${orderNo}` });
    await says(order, "ZZ Freightways", "ZZ-PRO-88");
    const proof = order.getByRole("link", { name: /proof of delivery/i });
    await expect(proof).toBeVisible();

    // Unticked, it is ours alone again.
    await tick.click();
    await expect(tick).not.toBeChecked();
    await expect(async () => {
      await view.reload();
      await expect(order).toContainText("ZZ-PRO-88", { timeout: 10_000 });
      await expect(proof).toHaveCount(0, { timeout: 1_000 });
    }).toPass(SEEN);
  } finally {
    await customer.close();
  }
});

test("goods a supplier took to the customer are received from their BOL, with no stock", async ({
  page,
  rpc,
}) => {
  const { code, poNo } = await boughtForOrder(rpc);
  const [line] = await rpc.listDespatchableLines({ customerCode: code });
  const { despatchNo } = await rpc.createDespatch({
    customerCode: code,
    supplierHasOrder: true,
    lines: [{ salesOrderLineId: line!.salesOrderLineId, quantity: 250, dropShip: true }],
  });

  await page.goto(`/despatches/${despatchNo}`);
  const dialog = await openDialog(page, `Receive PO ${poNo}`, "Receive goods", SEEN);
  await expect(
    dialog.getByRole("checkbox", { name: /Delivered straight to the customer/ }),
  ).toBeChecked();
  await press(dialog, "Receive all");
  await closeWith(dialog, "Book receipt");
  // The PO is closed, so the BOL asks for nothing more.
  await expect(page.getByRole("region", { name: "Shipped by the supplier" })).toHaveCount(0);
  expect((await rpc.getPurchaseOrder({ poNo })).status).toBe("complete");
});

test("the order desk cancels a receipt of goods the customer never got, saying why", async ({
  rpc,
  pageAs,
}) => {
  const direct = await boughtForOrder(rpc);
  const directGrn = await receiveAll(rpc, direct.poNo, { directToCustomer: true });
  const dock = await boughtForOrder(rpc, { deliverTo: "company" });
  const dockGrn = await receiveAll(rpc, dock.poNo);
  const page = await pageAs(["orderdesk"]);

  // Goods that came here aren't theirs to cancel: the receipt opens, without the button.
  const cancel = page.getByRole("button", { name: "Cancel receipt" });
  await page.goto(`/goods-in/${dockGrn.grnNo}`);
  await expect(
    page.getByRole("heading", { name: `Goods received note ${dockGrn.grnNo}` }),
  ).toBeVisible();
  await expect(page.getByText("Nothing from this receipt has gone back")).toBeVisible();
  await expect(cancel).toHaveCount(0);

  await page.goto(`/purchasing/${direct.poNo}`);
  await cancel.click(SEEN);
  const dialog = page.getByRole("dialog", { name: `Cancel GRN ${directGrn.grnNo}?` });
  const confirm = dialog.getByRole("button", { name: "Cancel receipt" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Reason").fill("ZZ the truck never came");
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^Cancelled .*: ZZ the truck never came/)).toBeVisible();
});

test("a supplier's new date takes a line off the overdue chase list", async ({ page, rpc }) => {
  const { poNo, supplierCode } = await boughtForOrder(rpc, {
    requiredBy: "2026-01-05",
    deliverTo: "company",
  });
  const later = businessDaysFromToday(15);

  await page.goto(`/purchasing/chase?supplier=${supplierCode}&days=0`);
  const dialog = await openDialog(
    page,
    `New date for PO ${poNo}/1`,
    `Change ETA: PO ${poNo}/1`,
    SEEN,
  );
  await fillIn(dialog, { "Expected on": later, Note: "ZZ mill down" });
  await closeWith(dialog, "Save ETA");
  await expect(page.getByText(/^Nothing to chase/)).toBeVisible();
});

test("a late line with no job gets a next step and an owner on the At risk panel", async ({
  page,
  rpc,
}) => {
  // Promised long ago and still not here, so it heads the list whatever else is late.
  const { orderNo, poNo } = await boughtForOrder(rpc, { dueOn: "2001-02-05" });
  const order = await rpc.getSalesOrder({ orderNo });
  await rpc.amendOrderLine({ lineId: order.lines[0]?.id, dueOn: "2001-02-09", dueReason: "board" });

  await page.goto("/");
  // Past its date, it is among the late jobs too, with the PO it waits for.
  await expect(
    rowWith(page.getByRole("table", { name: "Already late" }), `${orderNo}/1`),
  ).toContainText(`PO ${poNo}`);
  const list = page.getByRole("table", { name: "Later than promised" });
  const row = rowWith(list, `${orderNo}/1`);
  await says(row, "No job", shownDate("2001-02-09"));
  const dialog = await openDialog(row, `Next step for ${orderNo}/1`, "Next step");
  await dialog.getByLabel("Next step").fill("ZZ ask for a firm date");
  await closeWith(dialog, "Save next step");
  await expect(row).toContainText("ZZ ask for a firm date");
});

test("a customer who must be told first stops the BOL, and the driver's note never prints", async ({
  page,
  rpc,
}) => {
  const { code, ref } = await readyToShip(rpc, 250);
  await page.goto(`/customers/${code}`);
  const account = await openDialog(page, "Edit", /^Edit ZZ Print/, { exact: true, ...SEEN });
  await account.getByRole("checkbox", { name: "Notify before shipping" }).check();
  await account.getByLabel("Driver only").fill("ZZ gate code 4417");
  await closeWith(account, /^Save$/);

  const dialog = await shipRowSaying(page, code, "Notify first");
  await expect(dialog.getByLabel("Driver only")).toHaveValue("ZZ gate code 4417");
  // How the line sits on its pallets: two sizes.
  await press(dialog, "Pallet breakdown");
  await fillIn(dialog, { "Pallets in group 1": "2", "Quantity per pallet in group 1": "100" });
  await press(dialog, "Pallet breakdown");
  await fillIn(dialog, { "Pallets in group 2": "1", "Quantity per pallet in group 2": "50" });

  await restFollows(dialog, ref);
  await isRefused(dialog, "Ship and invoice", "Tell the customer before this ships");
  await dialog.getByRole("checkbox", { name: "Customer told" }).check();
  await closeWith(dialog, "Ship and invoice");

  const { despatchNo } = await bolOf(rpc, code);
  await page.goto(`/despatches/${despatchNo}`);
  await shows(page, "Driver only (not printed)", "ZZ gate code 4417", "Customer told");
  await page.goto(`/despatches/${despatchNo}/print`);
  const { text } = await downloadPdf(page);
  expect(text).toContain("Pallets: 2 × 100, 1 × 50");
  expect(text).not.toContain("4417");
});

test("a pallet no job made gets a load tag, and one typed by hand", async ({ page, rpc }) => {
  const { poNo, code } = await boughtForOrder(rpc, { deliverTo: "company" });
  const { lines } = await receiveAll(rpc, poNo);

  await page.goto(`/stock/load-tags?pallets=${lines[0]?.palletIds[0]}`);
  await page.getByRole("checkbox", { name: "Barcode" }).check(SEEN);
  await expect(page.getByRole("button", { name: "Print 1 tag" })).toBeVisible();
  const tag = (await downloadPdf(page)).text;
  contains(tag, `ZZ Direct ${code}`, "250");

  await page.getByRole("link", { name: "Type a tag by hand" }).click();
  await expect(page.getByText("Enter the item or its description.")).toBeVisible();
  await fillIn(page, { Customer: "ZZ Walk In", Item: "ZZ-LOOSE-1" }, { exact: true });
  await page.getByLabel("Quantity on each pallet").fill("320");
  await page.getByLabel("Pallets", { exact: true }).fill("2");
  await expect(page.getByRole("button", { name: "Print 2 tags" })).toBeVisible();
  const typed = await downloadPdf(page);
  expect(typed.pages).toHaveLength(2);
  contains(typed.text, "ZZ Walk In", "ZZ-LOOSE-1");
});
