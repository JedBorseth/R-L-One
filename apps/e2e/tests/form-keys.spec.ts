import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { chooseInvoiceCustomer, openManualInvoice } from "./invoice-helpers.ts";
import { postRpc } from "./post-rpc.ts";
import { typeByHand } from "./scanner.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await postRpc(request, tag, payload);
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

async function newItem(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Keys ${code}` });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ keyed carton",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 1000, priceEach: 1.5 }],
  });
  return specNo;
}

/** An open order of one line for a new item. */
async function newOrder(request: APIRequestContext) {
  const specNo = await newItem(request);
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const { order } = await rpc<{ order: { orderNo: number; customerCode: string } }>(
    request,
    "createOrderFromSpec",
    { specNo, quantity: 1000, dueOn: businessDaysFromToday(15) },
  );
  return order;
}

/** Keeps every `tag` sent from the page waiting until what this gives back is called. */
async function holdBack(page: Page, tag: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (route.request().postData()?.includes(`"${tag}"`)) await held;
    await route.continue();
  });
  return () => release();
}

test("nothing typed in a line's windows while they save is lost", async ({ page, request }) => {
  const specNo = await newItem(request);
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(15),
  });
  await page.goto(`/orders/${order.orderNo}`);

  // Neither window does anything about it itself: every form has it.
  for (const { item, tag, box, typed } of [
    { item: /^Amend quantity/, tag: "amendOrderLine", box: "Reason", typed: "ZZ first words" },
    { item: /^Edit PO, ship-to/, tag: "updateOrderLine", box: "Line PO", typed: "ZZ-PO-1" },
  ]) {
    await page.getByRole("button", { name: "Actions for line 1" }).click();
    await page.getByRole("menuitem", { name: item }).click();
    const dialog = page.getByRole("dialog");
    if (tag === "amendOrderLine") {
      await dialog.getByLabel("Quantity", { exact: true }).fill("1200");
    }
    const words = dialog.getByLabel(box, { exact: true });
    await words.fill(typed);
    const release = await holdBack(page, tag);
    // With a new quantity its price is still being looked up: the save waits for it.
    await words.press("Control+Enter");
    await expect(dialog.locator("form")).toHaveAttribute("data-saving", "");
    await words.pressSequentially(" and more");
    await expect(words).toHaveValue(typed);
    release();
    await expect(dialog).toBeHidden();
    await page.unroute(/\/rpc\/?(\?.*)?$/);
  }
});

test("Enter is never a dead key: a short window with no form, a picked list, one row of prices", async ({
  page,
  request,
}) => {
  const specNo = await newItem(request);
  await page.goto("/purchasing");
  // The list renders in the browser only: once it shows, the page is interactive.
  await expect(page.getByPlaceholder("Search PO, supplier, job, grade, size…")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "New PO", exact: true }).click();
  const po = page.getByRole("dialog", { name: "New purchase order" });
  const type = po.getByRole("combobox", { name: "Type" });
  await expect(type).toBeFocused();
  await type.press("Enter");
  await page.getByRole("option", { name: /^Board/ }).press("Enter");
  await expect(type).toContainText("Board");
  await expect(type).toBeFocused();
  // Picked: on to the next box, instead of the same list again.
  await page.keyboard.press("Enter");
  await expect(po.getByRole("combobox", { name: "Supplier" })).toBeFocused();
  await po.getByLabel("Order date").press("Enter");
  await expect(po.getByLabel("Notes")).toBeFocused();
  // As fast as the keys come: the list is still fading out, and neither key goes to it.
  await type.press("Enter");
  await expect(page.getByRole("option", { name: /^Sundries/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(po.getByRole("combobox", { name: "Supplier" })).toBeFocused();
  await expect(page.getByRole("option")).toHaveCount(0);

  // Asked about what was typed, the cursor is back where it was: after Escape, and after the ×.
  const notes = po.getByLabel("Notes");
  await notes.fill("ZZ half a note");
  for (const close of [
    () => page.keyboard.press("Escape"),
    () => po.getByRole("button", { name: "Close", exact: true }).click(),
  ]) {
    await close();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(notes).toBeFocused();
  }

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit price breaks" }).click();
  const breaks = page.getByRole("dialog", { name: "Price breaks" });
  const quantity = breaks.getByLabel("Break 1 quantity");
  await expect(quantity).toBeFocused();
  await quantity.press("Enter");
  await expect(breaks.getByLabel("Break 1 cost per 1,000")).toBeFocused();
  await breaks.getByLabel("Break 1 price").press("Enter");
  await expect(breaks.getByRole("button", { name: "Save breaks" })).toBeFocused();
  await breaks.getByRole("button", { name: "Cancel" }).click();

  // It starts with a "?", which is not where anyone wants to begin.
  await page.getByRole("button", { name: "Edit design" }).click();
  await expect(
    page.getByRole("dialog").getByRole("textbox", { name: "Description", exact: true }),
  ).toBeFocused();
});

test("a page that is a form starts in its first box, and a quote has no dead Enter", async ({
  page,
  request,
}) => {
  for (const [path, box] of [
    ["/orders/new", "Customer"],
    ["/quotes/new", "Customer"],
    ["/supplier-invoices/new", "Supplier"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("combobox", { name: box, exact: true })).toBeFocused();
  }

  const { quoteNo } = await rpc<{ quoteNo: number }>(request, "createQuote", {
    quoteType: "slotted",
    title: "ZZ keyed quote",
  });
  await page.goto(`/quotes/${quoteNo}`);
  const title = page.getByLabel("Title: what is it?");
  await expect(title).toHaveValue("ZZ keyed quote");
  await title.press("Enter");
  await expect(title).not.toBeFocused();
  await expect(page.locator("body")).not.toBeFocused();
  // Ctrl+Enter saves it, as it does any form.
  await title.fill("ZZ keyed twice");
  await title.press("Control+Enter");
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
});

test("a short form goes to what is missing instead of being refused", async ({ page, request }) => {
  const specNo = await newItem(request);
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit ordering" }).click();
  const minimum = page.getByLabel("Minimum order");
  await expect(minimum).toBeFocused();
  await minimum.fill("500");
  await minimum.press("Enter");
  await expect(page.getByLabel("Lead time")).toBeFocused();

  await page.goto("/stock");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Adjust stock" }).first().click();
  const adjust = page.getByRole("dialog", { name: "Adjust stock" });
  await adjust.getByLabel("Quantity", { exact: true }).fill("5");
  const reason = adjust.getByRole("textbox", { name: "Reason", exact: true });
  await reason.fill("ZZ count");
  // The part is what is missing: a list that is searched, which can't be typed in.
  await adjust.getByRole("button", { name: /show me$/ }).click();
  await expect(adjust.getByRole("combobox", { name: "Part" })).toBeFocused();
});

test("a save refused after its page was left says so, and stays until it is closed", async ({
  page,
  request,
}) => {
  const { orderNo } = await newOrder(request);
  await page.goto(`/orders/${orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: /^Edit PO, ship-to/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Line PO", { exact: true }).fill("ZZ-PO-LOST");
  const release = await holdBack(page, "updateOrderLine");
  await page.keyboard.press("Control+Enter");
  await expect(dialog.locator("form")).toHaveAttribute("data-saving", "");

  // Somebody else cancels the order, and whoever pressed Save has gone on by then.
  await rpc(request, "cancelSalesOrder", { orderNo });
  await page
    .locator('a[href="/orders"]')
    .first()
    .evaluate((link: HTMLElement) => link.click());
  await expect(page).toHaveURL(/\/orders$/);
  release();
  const message = page.locator("[data-sonner-toast]").filter({ hasText: "was not saved" });
  await expect(message).toContainText(`Order line (Order ${orderNo}) was not saved`);
  await expect(message).toContainText(/cancelled/i);
  await message.getByRole("button", { name: /close/i }).click();
  await expect(message).toBeHidden();
});

test("cancelling an order that is cancelled already is no error", async ({ page, request }) => {
  const { orderNo } = await newOrder(request);
  await page.goto(`/orders/${orderNo}`);
  await page.getByRole("button", { name: "More order actions" }).click();
  await page.getByRole("menuitem", { name: "Cancel order…" }).click();
  const release = await holdBack(page, "cancelSalesOrder");
  await page.getByRole("button", { name: "Cancel order", exact: true }).click();
  await rpc(request, "cancelSalesOrder", { orderNo });
  release();
  const message = page.locator("[data-sonner-toast]").filter({ hasText: `Order ${orderNo}` });
  await expect(message).toContainText(`Order ${orderNo} is already cancelled`);
  await expect(message).not.toHaveAttribute("data-type", "error");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Enter twice on a pick that can be left out picks nothing", async ({ page, request }) => {
  const { customerCode } = await newOrder(request);
  await page.goto("/invoices");
  await openManualInvoice(page);
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, customerCode);
  const order = dialog.getByRole("combobox", { name: "Our order no." });
  await order.press("Enter");
  await expect(page.getByRole("option", { name: "No order" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // The order is there to pick, and stays so.
  await expect(page.getByRole("option")).toHaveCount(2);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(order).toContainText("Optional: pick an open order");
  await expect(order).toBeFocused();
});

test("Cancel asks when it was pressed with a key, and the focus goes back to what opened a window", async ({
  page,
  request,
}) => {
  await page.goto("/purchasing");
  const open = page.getByRole("button", { name: "New PO", exact: true });
  await expect(page.getByPlaceholder("Search PO, supplier, job, grade, size…")).toBeVisible({
    timeout: 30_000,
  });
  const po = page.getByRole("dialog", { name: "New purchase order" });
  const asks = page.getByRole("alertdialog", { name: "Discard changes?" });
  const cancel = po.getByRole("button", { name: "Cancel" });
  const notes = po.getByLabel("Notes");

  await open.click();
  await notes.fill("ZZ half a note");
  await cancel.press("Enter");
  await asks.getByRole("button", { name: "Keep editing" }).click();
  await expect(notes).toBeFocused();
  await cancel.press("Space");
  await asks.getByRole("button", { name: "Discard" }).click();
  await expect(po).toBeHidden();
  await expect(open).toBeFocused();

  // With the mouse it is meant, and nothing typed is nothing to ask about.
  await open.click();
  await notes.fill("ZZ half a note");
  await cancel.click();
  await expect(po).toBeHidden();
  await expect(asks).toHaveCount(0);
  await expect(open).toBeFocused();
  await open.press("Enter");
  await cancel.press("Enter");
  await expect(po).toBeHidden();
  await expect(asks).toHaveCount(0);

  // From a row of a menu, which is gone by then: to the menu's own button.
  const { orderNo } = await newOrder(request);
  await page.goto(`/orders/${orderNo}`);
  const actions = page.getByRole("button", { name: "Actions for line 1" });
  await actions.click();
  await page.getByRole("menuitem", { name: /^Amend quantity/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(actions).toBeFocused();

  // A row that is deleted takes its button with it: to the same button on the one beside it.
  const flag = testCode();
  for (const n of [1, 2]) {
    await rpc(request, "saveItemFlag", { name: `${flag} ${n}`, colour: "grey" });
  }
  await page.goto("/setup/item-flags");
  await page.getByRole("button", { name: `Delete ${flag} 1` }).click();
  await page.getByRole("button", { name: "Delete flag" }).click();
  await expect(page.getByRole("button", { name: `Delete ${flag} 1` })).toHaveCount(0);
  await expect(page.locator(":focus")).toHaveAccessibleName(/^Delete /);
});

test("a name typed on a closed picker, from its first letter, is what Enter picks", async ({
  page,
  request,
}) => {
  /** Two names of two words; the second word of the first is the first of the other. */
  const names = async (tag: string) => {
    const [first, shared, last] = [testCode(), testCode(), testCode()];
    const wanted = `${first} ${shared}`;
    const other = `${shared} ${last}`;
    for (const name of [wanted, other]) await rpc(request, tag, { code: testCode(), name });
    return { wanted, other };
  };
  const customers = await names("createCustomer");
  const suppliers = await names("createSupplier");

  // New order starts on Customer. Typed at once and fast, before the customers have come.
  const release = await holdBack(page, "pageCustomers");
  await page.goto("/orders/new");
  const customer = page.getByRole("combobox", { name: "Customer", exact: true });
  await expect(customer).toBeFocused();
  await page.keyboard.type(customers.wanted, { delay: 40 });
  const search = page.getByPlaceholder("Search customer name or code…");
  await expect(search).toHaveValue(customers.wanted);
  // Nobody to pick yet, so Enter picks nobody, and what is typed stays.
  await page.keyboard.press("Enter");
  await expect(search).toHaveValue(customers.wanted);
  release();
  await expect(page.getByRole("option", { name: customers.wanted })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");
  await expect(customer).toContainText(customers.wanted);
  await expect(page.getByLabel("Customer PO")).toBeFocused();

  await page.goto("/supplier-invoices/new");
  const supplier = page.getByRole("combobox", { name: "Supplier", exact: true });
  await expect(supplier).toBeFocused();
  // Space opens it with nothing typed.
  await page.keyboard.press("Space");
  await expect(page.getByPlaceholder("Search supplier name or code…")).toHaveValue("");
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(supplier).toBeFocused();
  await typeByHand(page, suppliers.wanted);
  await expect(supplier).toContainText(suppliers.wanted);
  // Over the one picked too, and a shortcut types nothing.
  await supplier.focus();
  await page.keyboard.press("Control+b");
  await expect(page.getByRole("option")).toHaveCount(0);
  await typeByHand(page, suppliers.other);
  await expect(supplier).toContainText(suppliers.other);
});
