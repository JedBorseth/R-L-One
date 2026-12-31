import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Purchase order documents and housekeeping: board orders printed in a batch or by selection
 * and the lock printing puts on them (OrderlineBOX PCKp005, PCKp045, PCKs016), the PO chase
 * list (PCKe011), deleting old board orders (PCKs003), supplier quote requests and their kit
 * lists (PCKp023, PCKt001dk), lead times (PCKs014) and calling outwork off against a blanket
 * PO (WIPm007). ZZ data only.
 */

interface Po {
  readonly poNo: number;
  readonly lines: ReadonlyArray<{ readonly id: number; readonly status: string }>;
}

async function newSupplier(request: APIRequestContext) {
  const code = testCode("", 10);
  const name = `ZZ Mill ${code}`;
  await rpc(request, "createSupplier", { code, name, poEmail: "orders@zz.example" });
  return { code, name };
}

/** A ZZ grade the supplier sells at $100/MSF, and a 48" x 96" stock sheet of it. */
async function sheetFor(request: APIRequestContext, supplierCode: string) {
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode("", 8)} B`,
    description: "ZZ e2e board",
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  return rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 768,
    chop16ths: 1536,
    isStockBoard: true,
  });
}

const boardPo = (
  request: APIRequestContext,
  supplierCode: string,
  partId: number,
  extra: Record<string, unknown> = {},
) =>
  rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode,
    lines: [{ partId, quantity: 120, price: 100 }],
    ...extra,
  });

async function openPo(page: Page, poNo: number) {
  await page.goto(`/purchasing/${poNo}`);
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) })).toBeVisible({
    timeout: 30_000,
  });
}

test("prints a supplier's board orders in one run, locks them, and unlocks one", async ({
  page,
  request,
}) => {
  const supplier = await newSupplier(request);
  const sheet = await sheetFor(request, supplier.code);
  const first = await boardPo(request, supplier.code, sheet.id);
  const second = await boardPo(request, supplier.code, sheet.id);

  await page.goto(`/purchasing/print?supplier=${supplier.code}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2 orders to print", {
    timeout: 30_000,
  });
  const tick = (poNo: number) => page.getByRole("checkbox", { name: `Print PO ${poNo}` });
  // One PDF, each order starting a page of its own.
  const both = await downloadPdf(page);
  expect(both.text).toContain(supplier.name);
  expect(both.text).toContain(`Please quote PO ${first.poNo} on`);
  expect(both.text).toContain(`Please quote PO ${second.poNo} on`);
  expect(both.text).toContain("120 sheets");
  expect(both.pages).toHaveLength(2);

  // Selection: untick the second, and only the first is left to print.
  await tick(second.poNo).click();
  await expect(page).toHaveURL(new RegExp(`nos=(%22)?${first.poNo}(%22)?`));
  await expect(tick(second.poNo)).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 order to print");
  const one = await downloadPdf(page);
  expect(one.text).toContain(`Please quote PO ${first.poNo} on`);
  expect(one.text).not.toContain(`Please quote PO ${second.poNo} on`);
  await page.getByRole("button", { name: "Back to the whole batch" }).click();
  await expect(tick(second.poNo)).toBeVisible();

  await page.getByRole("button", { name: "Mark 2 printed" }).click();
  await expect(page.getByText("2 orders marked printed and locked")).toBeVisible();
  // Both stay on screen, now printed.
  await expect(tick(first.poNo)).toBeVisible();
  await expect(tick(second.poNo)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Mark \d printed$/ })).toBeHidden();

  // The PO is locked: no editing until it is unlocked.
  await openPo(page, first.poNo);
  const locked = page.getByRole("status", { name: "Locked" });
  await expect(locked).toContainText("so it is locked");
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${first.poNo}`) })).toContainText(
    "Printed",
  );
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeHidden();
  await locked.getByRole("button", { name: "Unlock" }).click();
  const dialog = page.getByRole("dialog", { name: `Unlock PO ${first.poNo}?` });
  await dialog.getByRole("button", { name: "Unlock PO" }).click();
  await expect(dialog).toBeHidden();
  await expect(locked).toBeHidden();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();

  // Unlocked, it is back in the batch of orders not printed.
  await page.goto(`/purchasing/print?supplier=${supplier.code}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 order to print", {
    timeout: 30_000,
  });
  await expect(tick(first.poNo)).toBeVisible();
});

test("changes a PO's supplier until it is sent, then says it changed since", async ({
  page,
  request,
}) => {
  const first = await newSupplier(request);
  const second = await newSupplier(request);
  const po = await rpc<Po>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode: first.code,
    lines: [{ description: "ZZ tape", quantity: 10, unitCode: "CAS", price: 61.255 }],
  });
  await openPo(page, po.poNo);
  const heading = page.getByRole("heading", { level: 1 });
  const edit = page.getByRole("dialog", { name: `Edit PO ${po.poNo}` });
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await edit.getByRole("combobox", { name: "Supplier" }).click();
  await page.getByPlaceholder("Search supplier name or code…").fill(second.code);
  await page.getByRole("option", { name: second.name }).click();
  await expect(edit).toContainText("The lines keep their prices");
  await expect(edit).toContainText("Printed on the supplier's copy of the PO.");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: second.name }).first()).toBeVisible();

  // The supplier reads units and prices as we do.
  await page.goto(`/purchasing/${po.poNo}/print`);
  const { text } = await downloadPdf(page);
  expect(text).toContain(second.name);
  expect(text).toContain("10 cases");
  expect(text).toContain("$61.255 per case");
  expect(text).toContain("Prices are before tax.");

  // Sent, unlocked and changed: the supplier has the old quantity.
  await rpc(request, "recordPurchaseOrderSent", { poNo: po.poNo, method: "phone" });
  await rpc(request, "unlockPurchaseOrder", { poNo: po.poNo });
  await openPo(page, po.poNo);
  await expect(heading).toContainText("Sent");
  await expect(heading).not.toContainText("Changed since sent");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(edit.getByRole("textbox", { name: "Notes" })).toBeVisible();
  await expect(edit.getByRole("combobox", { name: "Supplier" })).toHaveCount(0);
  await edit.getByRole("button", { name: "Cancel" }).click();
  await rpc(request, "updatePurchaseOrderLine", { id: po.lines[0]!.id, quantity: 15 });
  await openPo(page, po.poNo);
  await expect(heading).toContainText("Changed since sent");
  await expect(page.getByRole("status", { name: "Changed since sent" })).toContainText(
    `${second.name} still has the old one`,
  );
  await page.goto("/purchasing");
  await page.getByPlaceholder("Search PO, supplier, job, grade, size…").fill(String(po.poNo));
  await expect(page.getByRole("row").filter({ hasText: String(po.poNo) })).toContainText(
    "Changed since sent",
  );
});

test("lists PO lines to chase, late ones first", async ({ page, request }) => {
  const supplier = await newSupplier(request);
  const late = await rpc<Po>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode: supplier.code,
    lines: [
      { description: "ZZ late tape", quantity: 5, dueOn: "2026-01-05" },
      { description: "ZZ far-off glue", quantity: 5, dueOn: businessDaysFromToday(40) },
    ],
  });
  await page.goto(`/purchasing/chase?supplier=${supplier.code}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("PO chase list");
  const row = page.getByRole("row").filter({ hasText: "ZZ late tape" });
  await expect(row).toContainText(`${late.poNo}/1`, { timeout: 30_000 });
  await expect(row).toContainText("days late");
  await expect(page.getByRole("row").filter({ hasText: "ZZ far-off glue" })).toHaveCount(0);
  await expect(page.getByTestId("chase-totals")).toHaveText("1 line · 1 overdue");
});

test("deletes old board orders nothing needs, keeping them on record", async ({
  page,
  request,
}) => {
  const supplier = await newSupplier(request);
  const sheet = await sheetFor(request, supplier.code);
  const old = await boardPo(request, supplier.code, sheet.id, { orderDate: "2001-01-10" });

  await page.goto("/purchasing/delete-board-orders?before=2001-01-20");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Delete board orders");
  const row = page.getByRole("row").filter({ hasText: `${old.poNo}/1` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Delete \d+ lines?$/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Delete lines" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("No old board orders in this range")).toBeVisible();
  const after = await rpc<Po>(request, "getPurchaseOrder", { poNo: old.poNo });
  expect(after.lines[0]?.status).toBe("cancelled");
});

test("asks a supplier for a quote, marks it sent and enters the prices back", async ({
  page,
  request,
}) => {
  const supplier = await newSupplier(request);
  await page.goto("/purchasing/supplier-requests");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Supplier quote requests");
  const create = page.getByRole("dialog", { name: "New quote request" });
  // The page is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    if (!(await create.isVisible())) {
      await page.getByRole("button", { name: "New request" }).click();
    }
    await expect(create).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await create.getByRole("combobox", { name: "Supplier" }).click();
  await page.getByRole("option", { name: new RegExp(supplier.code) }).click();
  await create.getByLabel("Description").fill("ZZ printed tray");
  await create.getByLabel("Quantities").fill("1000, 5000");
  await create.getByRole("button", { name: "Make request" }).click();
  await expect(page).toHaveURL(/\/purchasing\/supplier-requests\/\d+$/);

  const doc = page.getByRole("article", { name: /^Quote request \d+$/ });
  await expect(doc).toContainText("ZZ printed tray", { timeout: 30_000 });
  await expect(doc).toContainText("5,000");
  await expect(doc).toContainText(supplier.name);

  await page.getByRole("button", { name: "Mark as sent" }).click();
  const sent = page.getByRole("dialog", { name: /^Mark request \d+ as sent$/ });
  await expect(sent.getByLabel("To")).toHaveValue("orders@zz.example");
  await sent.getByRole("button", { name: "Mark as sent" }).click();
  await expect(sent).toBeHidden();
  await expect(page.getByText(/^Sent .* by email to orders@zz\.example/)).toBeVisible();

  const reply = page.getByRole("form", { name: "Supplier's reply" });
  await reply.getByLabel(/^Price at 1,000, C\$ each/).fill("0.55");
  await reply.getByLabel(/^Price at 5,000, C\$ each/).fill("0.42");
  await reply.getByRole("button", { name: "Save reply" }).click();
  await expect(page.getByText("Reply saved")).toBeVisible();
  await expect(page.getByText("Replied", { exact: true })).toBeVisible();
});

test("asks a supplier to price a kit list of items, each at its own quantities", async ({
  page,
  request,
}) => {
  const supplier = await newSupplier(request);
  await page.goto("/purchasing/supplier-requests");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Supplier quote requests");
  const create = page.getByRole("dialog", { name: "New quote request" });
  await expect(async () => {
    if (!(await create.isVisible())) {
      await page.getByRole("button", { name: "New request" }).click();
    }
    await expect(create).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await create.getByRole("combobox", { name: "Supplier" }).click();
  await page.getByRole("option", { name: new RegExp(supplier.code) }).click();
  await create.getByLabel("Description").fill("ZZ shipper");
  await create.getByLabel("Quantities").fill("1000");
  await create.getByRole("button", { name: "Add item" }).click();
  const second = create.getByRole("group", { name: "Item 2" });
  await second.getByLabel("Description").fill("ZZ foam insert");
  await second.getByLabel("Quantities").fill("500, 2000");
  await create.getByRole("button", { name: "Make request" }).click();
  await expect(page).toHaveURL(/\/purchasing\/supplier-requests\/\d+$/);

  const doc = page.getByRole("article", { name: /^Quote request \d+$/ });
  const first = doc.getByRole("region", { name: "Item 1" });
  await expect(first).toContainText("ZZ shipper", { timeout: 30_000 });
  await expect(first).toContainText("1,000");
  const insert = doc.getByRole("region", { name: "Item 2" });
  await expect(insert).toContainText("ZZ foam insert");
  await expect(insert).toContainText("500");
  await expect(insert).toContainText("2,000");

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
  await reply.getByRole("button", { name: "Save reply" }).click();
  await expect(page.getByText("Reply saved")).toBeVisible();

  // The list shows the first item and how many more.
  await page.goto("/purchasing/supplier-requests?closed=true");
  const row = page.getByRole("row").filter({ hasText: supplier.code });
  await expect(row).toContainText("ZZ shipper and 1 more", { timeout: 30_000 });
  await expect(row).toContainText("2 items");
});

test("finds a supplier's quote requests by an item they price", async ({ page, request }) => {
  const supplier = await newSupplier(request);
  const customer = testCode();
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Kit Buyer ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ kit insert",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 64,
    boughtIn: true,
    boughtInType: "receive_to_stock",
  });
  // The item is second on a kit list, so the list's Item column does not show it.
  await rpc(request, "createSupplierRequest", {
    supplierCode: supplier.code,
    items: [
      { description: "ZZ kit lid", breaks: [{ quantity: 1000 }] },
      { specNo: spec.specNo, breaks: [{ quantity: 1000 }] },
    ],
  });
  await rpc(request, "createSupplierRequest", {
    supplierCode: supplier.code,
    description: "ZZ other tray",
    breaks: [{ quantity: 500 }],
  });

  await page.goto(`/purchasing/supplier-requests?supplier=${supplier.code}`);
  const rows = page.getByRole("row").filter({ hasText: supplier.code });
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  await page.getByLabel("Item no.").fill(spec.specNo.toLowerCase());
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
  await expect(form.getByLabel("Sales lead time (days)")).toHaveValue("0", { timeout: 30_000 });
  await expect(form.getByLabel("Purchase lead time (days)")).toHaveValue("0");
  await expect(form.getByRole("button", { name: "Save lead times" })).toBeDisabled();
});

test("calls a job's outwork off against the supplier's blanket PO", async ({ page, request }) => {
  test.slow();
  const code = testCode();
  const press = `ZP${code.slice(-4)}`;
  const supplierCode = `${code}S`;
  const supplierName = `ZZ Printers ${code}`;
  await rpc(request, "createCustomer", { code, name: `ZZ Blanket ${code}` });
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });
  await rpc(request, "createMachine", { code: press, description: "ZZ press" });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ printed carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    route: [{ seq: 10, machineCode: press }],
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const job = async () => {
    const created = await rpc<{ line: { worksOrderNo: number | null } }>(
      request,
      "createOrderFromSpec",
      { specNo: spec.specNo, quantity: 1000, price: 2, dueOn: businessDaysFromToday(20) },
    );
    return created.line.worksOrderNo!;
  };
  const firstJob = await job();
  const secondJob = await job();
  const firstStep = await rpc<{ operations: ReadonlyArray<{ id: number; seq: number }> }>(
    request,
    "getWorksOrder",
    { woNo: firstJob },
  );
  // The blanket: the first job's printing, on a PO of its own, named on the contract.
  const blanket = await rpc<Po>(request, "raiseOutworkOrder", {
    operationId: firstStep.operations.find((o) => o.seq === 10)!.id,
    outsideProcessCode: "PRINT",
    supplierCode,
    quantity: 1000,
    price: 0.25,
    dueOn: businessDaysFromToday(5),
  });
  await rpc(request, "upsertOutsideProcessContract", {
    processCode: "PRINT",
    supplierCode,
    cost: 0.25,
    blanketPo: String(blanket.poNo),
  });

  await page.goto(`/production/${secondJob}`);
  await page.getByRole("button", { name: `Change step 10 (${press})` }).click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Send to a supplier" }).click();
  // By name: the supplier list, still fading out after a choice, is a dialog too.
  const raise = page.getByRole("dialog", { name: "Purchase order for outwork" });
  await raise.getByRole("combobox", { name: "What they do" }).click();
  await page.getByRole("option", { name: "Printing", exact: true }).click();
  await raise.getByRole("combobox", { name: "Supplier" }).click();
  await page.getByRole("option", { name: supplierName }).click();
  const callOff = raise.getByRole("checkbox", {
    name: `Call off against blanket PO ${blanket.poNo}`,
  });
  await expect(callOff).toBeChecked();
  await raise.getByLabel("Due back").fill(businessDaysFromToday(6));
  await raise.getByRole("button", { name: "Raise purchase order" }).click();
  await expect(raise).toBeHidden();
  await expect(page.getByText(`Called off on PO ${blanket.poNo}`)).toBeVisible();
  const after = await rpc<Po>(request, "getPurchaseOrder", { poNo: blanket.poNo });
  expect(after.lines).toHaveLength(2);
});
