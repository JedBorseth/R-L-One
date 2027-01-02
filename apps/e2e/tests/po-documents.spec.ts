import type { Locator, Page } from "@playwright/test";
import {
  boardPo,
  newSupplier,
  openPo,
  openPurchaseOrders,
  poHeading,
  sundryPo,
} from "./buying-records.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { createTestMachine } from "./print-helpers.ts";
import { CARTON, closeWith, customerNamed, orderedItem, orderItem } from "./records.ts";
import { choose, contains, fillIn, openDialog, press, rowWith, says } from "./screen.ts";

/**
 * Purchase order documents and housekeeping: board orders printed in a batch or by selection
 * and the lock printing puts on them (OrderlineBOX PCKp005, PCKp045, PCKs016), the PO chase
 * list (PCKe011), deleting old board orders (PCKs003), supplier quote requests and their kit
 * lists (PCKp023, PCKt001dk), lead times (PCKs014) and calling outwork off against a blanket
 * PO (WIPm007). ZZ data only.
 */

const poEmail = "orders@zz.example";

/** Opens "New quote request" on Supplier quote requests, for a supplier. Returns the dialog. */
async function newRequest(page: Page, supplierCode: string) {
  await page.goto("/purchasing/supplier-requests");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Supplier quote requests");
  const create = page.getByRole("dialog", { name: "New quote request" });
  // The page is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    if (!(await create.isVisible())) await press(page, "New request");
    await expect(create).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await choose(create, "Supplier", new RegExp(supplierCode));
  return create;
}

/** Makes the request typed in, which opens. Returns its document. */
async function makeRequest(page: Page, create: Locator) {
  await press(create, "Make request");
  await expect(page).toHaveURL(/\/purchasing\/supplier-requests\/\d+$/);
  return page.getByRole("article", { name: /^Quote request \d+$/ });
}

test("prints a supplier's board orders in one run, locks them, and unlocks one", async ({
  page,
  rpc,
}) => {
  const first = await boardPo(rpc, [120]);
  const second = await rpc.createPurchaseOrder({
    type: "board",
    supplierCode: first.mill,
    lines: [{ partId: first.partId, quantity: 120 }],
  });

  await page.goto(`/purchasing/print?supplier=${first.mill}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2 orders to print");
  const tick = (poNo: number) => page.getByRole("checkbox", { name: `Print PO ${poNo}` });
  // One PDF, each order starting a page of its own.
  const both = await downloadPdf(page);
  contains(
    both.text,
    first.millName,
    `Please quote PO ${first.poNo} on`,
    `Please quote PO ${second.poNo} on`,
    "120 sheets",
  );
  expect(both.pages).toHaveLength(2);

  // Selection: untick the second, and only the first is left to print.
  await tick(second.poNo).click();
  await expect(page).toHaveURL(new RegExp(`nos=(%22)?${first.poNo}(%22)?`));
  await expect(tick(second.poNo)).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 order to print");
  const one = await downloadPdf(page);
  expect(one.text).toContain(`Please quote PO ${first.poNo} on`);
  expect(one.text).not.toContain(`Please quote PO ${second.poNo} on`);
  await press(page, "Back to the whole batch");
  await expect(tick(second.poNo)).toBeVisible();

  await press(page, "Mark 2 printed");
  await expect(page.getByText("2 orders marked printed and locked")).toBeVisible();
  // Both stay on screen, now printed.
  await expect(tick(first.poNo)).toBeVisible();
  await expect(tick(second.poNo)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Mark \d printed$/ })).toBeHidden();

  // The PO is locked: no editing until it is unlocked.
  await openPo(page, first.poNo);
  const locked = page.getByRole("status", { name: "Locked" });
  await expect(locked).toContainText("so it is locked");
  await expect(poHeading(page, first.poNo)).toContainText("Printed");
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeHidden();
  const dialog = await openDialog(locked, "Unlock", `Unlock PO ${first.poNo}?`);
  await closeWith(dialog, "Unlock PO");
  await expect(locked).toBeHidden();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();

  // Unlocked, it is back in the batch of orders not printed.
  await page.goto(`/purchasing/print?supplier=${first.mill}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 order to print");
  await expect(tick(first.poNo)).toBeVisible();
});

test("changes a PO's supplier until it is sent, then says it changed since", async ({
  page,
  rpc,
}) => {
  const second = await newSupplier(rpc);
  const { poNo, lines } = await sundryPo(rpc, [
    { description: "ZZ tape", quantity: 10, unitCode: "CAS", price: 61.255 },
  ]);
  await openPo(page, poNo);
  const heading = page.getByRole("heading", { level: 1 });
  const edit = await openDialog(page, "Edit", `Edit PO ${poNo}`, { exact: true });
  await edit.getByRole("combobox", { name: "Supplier" }).click();
  await page.getByPlaceholder("Search supplier name or code…").fill(second.code);
  await page.getByRole("option", { name: second.name }).click();
  await says(edit, "The lines keep their prices", "Printed on the supplier's copy of the PO.");
  await closeWith(edit, "Save");
  await expect(page.getByRole("link", { name: second.name }).first()).toBeVisible();

  // The supplier reads units and prices as we do.
  await page.goto(`/purchasing/${poNo}/print`);
  contains(
    (await downloadPdf(page)).text,
    second.name,
    "10 cases",
    "$61.255 per case",
    "Prices are before tax.",
  );

  // Sent, unlocked and changed: the supplier has the old quantity.
  await rpc.recordPurchaseOrderSent({ poNo, method: "phone" });
  await rpc.unlockPurchaseOrder({ poNo });
  await openPo(page, poNo);
  await expect(heading).toContainText("Sent");
  await expect(heading).not.toContainText("Changed since sent");
  await press(page, "Edit", { exact: true });
  await expect(edit.getByRole("textbox", { name: "Notes" })).toBeVisible();
  await expect(edit.getByRole("combobox", { name: "Supplier" })).toHaveCount(0);
  await press(edit, "Cancel");
  await rpc.updatePurchaseOrderLine({ id: lines[0]!.id, quantity: 15 });
  await openPo(page, poNo);
  await expect(heading).toContainText("Changed since sent");
  await says(
    page.getByRole("status", { name: "Changed since sent" }),
    `${second.name} still has the old one`,
  );
  await (await openPurchaseOrders(page)).fill(String(poNo));
  await says(rowWith(page, String(poNo)), "Changed since sent");
});

test("lists PO lines to chase, late ones first", async ({ page, rpc }) => {
  const { code, poNo } = await sundryPo(rpc, [
    { description: "ZZ late tape", quantity: 5, dueOn: "2026-01-05" },
    { description: "ZZ far-off glue", quantity: 5, dueOn: businessDaysFromToday(40) },
  ]);
  await page.goto(`/purchasing/chase?supplier=${code}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("PO chase list");
  await says(rowWith(page, "ZZ late tape"), `${poNo}/1`, "days late");
  await expect(rowWith(page, "ZZ far-off glue")).toHaveCount(0);
  await expect(page.getByTestId("chase-totals")).toHaveText("1 line · 1 overdue");
});

test("deletes old board orders nothing needs, keeping them on record", async ({ page, rpc }) => {
  const { poNo } = await boardPo(rpc, [120], { orderDate: "2001-01-10" });

  await page.goto("/purchasing/delete-board-orders?before=2001-01-20");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Delete board orders");
  await expect(rowWith(page, `${poNo}/1`)).toBeVisible();
  const dialog = await openDialog(page, /^Delete \d+ lines?$/);
  await closeWith(dialog, "Delete lines");
  await expect(page.getByText("No old board orders in this range")).toBeVisible();
  expect((await rpc.getPurchaseOrder({ poNo })).lines[0]?.status).toBe("cancelled");
});

test("asks a supplier for a quote, marks it sent and enters the prices back", async ({
  page,
  rpc,
}) => {
  const supplier = await newSupplier(rpc, "ZZ Mill", { poEmail });
  const create = await newRequest(page, supplier.code);
  await fillIn(create, { Description: "ZZ printed tray", Quantities: "1000, 5000" });
  const doc = await makeRequest(page, create);
  await says(doc, "ZZ printed tray", "5,000", supplier.name);

  const sent = await openDialog(page, "Mark as sent", /^Mark request \d+ as sent$/);
  await expect(sent.getByLabel("To")).toHaveValue(poEmail);
  await closeWith(sent, "Mark as sent");
  await expect(page.getByText(/^Sent .* by email to orders@zz\.example/)).toBeVisible();

  const reply = page.getByRole("form", { name: "Supplier's reply" });
  await reply.getByLabel(/^Price at 1,000, C\$ each/).fill("0.55");
  await reply.getByLabel(/^Price at 5,000, C\$ each/).fill("0.42");
  await press(reply, "Save reply");
  await expect(page.getByText("Reply saved")).toBeVisible();
  await expect(page.getByText("Replied", { exact: true })).toBeVisible();
});

test("asks a supplier to price a kit list of items, each at its own quantities", async ({
  page,
  rpc,
}) => {
  const supplier = await newSupplier(rpc);
  const create = await newRequest(page, supplier.code);
  await fillIn(create, { Description: "ZZ shipper", Quantities: "1000" });
  await press(create, "Add item");
  const second = create.getByRole("group", { name: "Item 2" });
  await fillIn(second, { Description: "ZZ foam insert", Quantities: "500, 2000" });
  const doc = await makeRequest(page, create);
  await says(doc.getByRole("region", { name: "Item 1" }), "ZZ shipper", "1,000");
  await says(doc.getByRole("region", { name: "Item 2" }), "ZZ foam insert", "500", "2,000");

  // The supplier's prices are entered item by item.
  const reply = page.getByRole("form", { name: "Supplier's reply" });
  await reply
    .getByRole("group", { name: "1. ZZ shipper" })
    .getByLabel(/^Price at 1,000, C\$ each/)
    .fill("0.80");
  await reply
    .getByRole("group", { name: "2. ZZ foam insert" })
    .getByLabel(/^Price at 2,000, C\$ each/)
    .fill("0.12");
  await press(reply, "Save reply");
  await expect(page.getByText("Reply saved")).toBeVisible();

  // The list shows the first item and how many more.
  await page.goto("/purchasing/supplier-requests?closed=true");
  await says(rowWith(page, supplier.code), "ZZ shipper and 1 more", "2 items");
});

test("finds a supplier's quote requests by an item they price", async ({ page, rpc }) => {
  const supplier = await newSupplier(rpc);
  const customer = await customerNamed(rpc, "ZZ Kit Buyer");
  const { specNo } = await rpc.createSpec({
    customerCode: customer,
    description: "ZZ kit insert",
    ...CARTON,
    boughtIn: true,
    boughtInType: "receive_to_stock",
  });
  // The item is second on a kit list, so the list's Item column does not show it.
  await rpc.createSupplierRequest({
    supplierCode: supplier.code,
    items: [
      { description: "ZZ kit lid", breaks: [{ quantity: 1000 }] },
      { specNo, breaks: [{ quantity: 1000 }] },
    ],
  });
  await rpc.createSupplierRequest({
    supplierCode: supplier.code,
    description: "ZZ other tray",
    breaks: [{ quantity: 500 }],
  });

  await page.goto(`/purchasing/supplier-requests?supplier=${supplier.code}`);
  const rows = rowWith(page, supplier.code);
  await expect(rows).toHaveCount(2);
  await page.getByLabel("Item no.").fill(specNo.toLowerCase());
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("ZZ kit lid and 1 more");
  // Text that is not an item number finds nothing, rather than every request.
  await page.getByLabel("Item no.").fill("zz 1");
  await expect(page.getByText("Type the whole item number to find its requests.")).toBeVisible();
  await expect(rows).toHaveCount(0);
});

test("keeps the lead times with the document numbers; 0 proposes no dates", async ({ page }) => {
  await page.goto("/setup/sequences");
  // Not ticked here: every order entered on this database would start with it.
  await expect(
    page.getByRole("checkbox", { name: "Send new jobs for a board decision" }),
  ).toBeEnabled();
  const form = page.getByRole("form", { name: "Lead times" });
  await expect(form.getByLabel("Sales lead time (days)")).toHaveValue("0");
  await expect(form.getByLabel("Purchase lead time (days)")).toHaveValue("0");
  await expect(form.getByRole("button", { name: "Save lead times" })).toBeDisabled();
});

test("calls a job's outwork off against the supplier's blanket PO", async ({ page, rpc }) => {
  test.slow();
  const printer = await createTestMachine(rpc, { description: "ZZ press" });
  const { code: supplierCode, name: supplierName } = await newSupplier(rpc, "ZZ Printers");
  const { specNo, woNo: firstJob } = await orderedItem(rpc, "ZZ Blanket", {
    route: [{ seq: 10, machineCode: printer }],
  });
  const { woNo: secondJob } = await orderItem(rpc, specNo, 1000);
  const { operations } = await rpc.getWorksOrder({ woNo: firstJob });
  // The blanket: the first job's printing, on a PO of its own, named on the contract.
  const blanket = await rpc.raiseOutworkOrder({
    operationId: operations.find((o) => o.seq === 10)!.id,
    outsideProcessCode: "PRINT",
    supplierCode,
    quantity: 1000,
    price: 0.25,
    dueOn: businessDaysFromToday(5),
  });
  await rpc.upsertOutsideProcessContract({
    processCode: "PRINT",
    supplierCode,
    cost: 0.25,
    blanketPo: String(blanket.poNo),
  });

  await page.goto(`/production/${secondJob}`);
  await press(page, `Change step 10 (${printer})`, { timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Send to a supplier" }).click();
  // By name: the supplier list, still fading out after a choice, is a dialog too.
  const raise = page.getByRole("dialog", { name: "Purchase order for outwork" });
  await choose(raise, "What they do", "Printing", { exact: true });
  await choose(raise, "Supplier", supplierName);
  const callOff = raise.getByRole("checkbox", {
    name: `Call off against blanket PO ${blanket.poNo}`,
  });
  await expect(callOff).toBeChecked();
  await raise.getByLabel("Due back").fill(businessDaysFromToday(6));
  await closeWith(raise, "Raise purchase order");
  await expect(page.getByText(`Called off on PO ${blanket.poNo}`)).toBeVisible();
  expect((await rpc.getPurchaseOrder({ poNo: blanket.poNo })).lines).toHaveLength(2);
});
