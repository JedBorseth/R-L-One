import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { downloadPdf } from "./pdf-text.ts";
import { retirePriceBook, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

const booksToRetire: Array<string> = [];
const increasesToUndo: Array<number> = [];

test.afterEach(async ({ request }) => {
  while (increasesToUndo.length > 0) {
    const id = increasesToUndo.pop();
    if (id !== undefined) {
      await rpc(request, "undoPriceIncrease", { id }).catch(() => {});
    }
  }
  while (booksToRetire.length > 0) {
    const code = booksToRetire.pop();
    if (code) await retirePriceBook(request, code);
  }
});

/** A made-up price book: one tier, one grade at $100/MSF, a $10/MSF adder, a $50 set-up. */
async function newBook(request: APIRequestContext) {
  const code = testCode();
  const name = `ZZ Board ${code}`;
  await rpc(request, "upsertPriceBook", {
    code,
    name,
    currency: "CAD",
    effectiveDate: "2026-01-01",
    body: {
      tiers: [{ key: "t1", label: "All orders", minMsf: 0 }],
      grades: [
        {
          id: "g1",
          key: "ECT32",
          label: "ZZ 32 ECT",
          wall: "SW",
          flutes: null,
          liner: "kraft",
          prices: [100],
        },
      ],
      adders: [{ id: "a1", label: "ZZ coating", on: "extra", perMSF: 10 }],
      surcharges: [],
      sizeAdders: [],
      setup: [{ label: "ZZ set-up", amount: 50 }],
    },
  });
  booksToRetire.push(code);
  return { code, name };
}

/** A customer (or prospect) with one approved spec: 500+ at $2.00, 2,000+ at $1.50. */
async function newCustomerWithSpec(
  request: APIRequestContext,
  accountType: "customer" | "prospect" = "customer",
) {
  const code = testCode();
  const name = `ZZ Increase ${code}`;
  await rpc(request, "createCustomer", { code, name, accountType });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ item ${code}`,
    length16ths: 160,
    width16ths: 160,
    depth16ths: 160,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [
      { quantity: 500, priceEach: 2 },
      { quantity: 2000, priceEach: 1.5 },
    ],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  return { code, name, specNo: spec.specNo };
}

async function openIncreases(page: Page) {
  await page.goto("/price-increases");
  await expect(page.getByRole("heading", { name: "Price increases", level: 1 })).toBeVisible();
  await expect(page.getByPlaceholder("Search increases…")).toBeVisible({ timeout: 30_000 });
}

/** Opens the book on Setup › Board prices and checks the grid and adder prices. */
async function expectBookPrices(page: Page, code: string, grade: string, adder: string) {
  await page.goto(`/setup/board-prices?book=${code}`);
  await expect(page.getByRole("textbox", { name: "ZZ 32 ECT All orders" })).toHaveValue(grade, {
    timeout: 30_000,
  });
  await page.getByRole("tab", { name: /Adders/ }).click();
  await expect(page.getByRole("textbox", { name: "ZZ coating per MSF" })).toHaveValue(adder);
}

test("a supplier increase raises a price book and undo puts it back", async ({ page, request }) => {
  // A long flow over several screens: give a cold dev server time.
  test.slow();
  const book = await newBook(request);
  await openIncreases(page);

  await page.getByRole("button", { name: "Supplier increase" }).click();
  const dialog = page.getByRole("dialog", { name: "New supplier increase" });
  await dialog.getByLabel("Price book").selectOption(book.code);
  await dialog.getByRole("textbox", { name: "Increase", exact: true }).fill("8");
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveAttribute(
    "placeholder",
    `${book.name} 8%`,
  );
  await dialog.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/price-increases\/\d+$/);
  const url = page.url();
  increasesToUndo.push(Number(url.split("/").pop()));
  await expect(page.getByRole("heading", { name: `${book.name} 8%`, level: 1 })).toBeVisible();
  await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Apply increase" }).click();
  const apply = page.getByRole("dialog", { name: `Apply "${book.name} 8%"?` });
  await expect(apply).toContainText("Set-up charges stay as they are.");
  await apply.getByRole("button", { name: "Apply increase" }).click();
  await expect(apply).toBeHidden();
  await expect(page.getByText("Price increase applied")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();

  // The book's prices went up 8%, and its history kept the old version.
  await expectBookPrices(page, book.code, "108", "10.8");
  await page.getByRole("tab", { name: "History", exact: true }).click();
  await expect(page.getByRole("tabpanel", { name: "History", exact: true })).toContainText(
    `Price increase: ${book.name} 8%`,
  );

  await page.goto(url);
  await page.getByRole("button", { name: "Undo" }).click();
  const undo = page.getByRole("dialog", { name: `Undo "${book.name} 8%"?` });
  await undo.getByRole("button", { name: "Undo increase" }).click();
  await expect(undo).toBeHidden();
  await expect(page.getByRole("button", { name: "Apply increase" })).toBeVisible();

  await expectBookPrices(page, book.code, "100", "10");
});

test("board prices shows a supplier increase applied after navigating in the app", async ({
  page,
  request,
}) => {
  // A long flow over several screens: give a cold dev server time.
  test.slow();
  const book = await newBook(request);
  const increase = await rpc<{ id: number }>(request, "savePriceIncrease", {
    kind: "supplier",
    name: `ZZ ${book.code} 5%`,
    effectiveDate: "2026-12-01",
    defaultPct: 5,
    bookCode: book.code,
  });
  increasesToUndo.push(increase.id);
  // Open the book's history, then go to the increase inside the app (no reload).
  await page.goto(`/setup/board-prices?book=${book.code}`);
  await page.getByRole("tab", { name: "History", exact: true }).click({ timeout: 30_000 });
  const history = page.getByRole("tabpanel", { name: "History", exact: true });
  await expect(history.getByText("No earlier versions")).toBeVisible();
  // From the sidebar, where Price increases is in the Pricing sub-group.
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("button", { name: "Pricing", exact: true }).click();
  await nav.getByRole("link", { name: "Price increases" }).click();
  await page.getByPlaceholder("Search increases…").fill(`ZZ ${book.code} 5%`);
  await page
    .getByRole("row")
    .filter({ hasText: `ZZ ${book.code} 5%` })
    .click();
  await expect(page).toHaveURL(new RegExp(`/price-increases/${increase.id}$`));
  await page.getByRole("button", { name: "Apply increase" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Apply increase" }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`book=${book.code}`));
  await expect(page.getByRole("textbox", { name: "ZZ 32 ECT All orders" })).toHaveValue("105");
  await page.getByRole("tab", { name: "History", exact: true }).click();
  await expect(history).toContainText(`Price increase: ZZ ${book.code} 5%`);
});

test("a customer increase raises a customer's item prices, prints letters, and undoes", async ({
  page,
  request,
}) => {
  // A long flow over several screens: give a cold dev server time.
  test.slow();
  const customer = await newCustomerWithSpec(request);
  const name = `ZZ increase ${customer.code}`;
  await openIncreases(page);

  await page.getByRole("button", { name: "Customer increase" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New customer increase" });
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("textbox", { name: "Default increase" }).fill("10");
  await dialog.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/price-increases\/\d+$/);
  const url = page.url();
  increasesToUndo.push(Number(url.split("/").pop()));
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

  // Add the customer, then give them a different % — a reason is required.
  await page.getByRole("button", { name: "Add customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(customer.code);
  await page.getByRole("option", { name: new RegExp(customer.code) }).click();
  await page.keyboard.press("Escape");
  const row = page.getByRole("row").filter({ hasText: customer.code });
  await expect(row).toBeVisible();
  await row.getByRole("textbox", { name: `Increase for ${customer.name}` }).fill("12");
  await expect(page.getByText("1 customer needs a reason")).toBeVisible();
  const saveDraft = page.getByRole("button", { name: "Save draft" });
  await expect(saveDraft).toBeDisabled();
  await row.getByRole("textbox", { name: `Reason for ${customer.name}` }).fill("ZZ volume deal");
  await expect(page.getByText("1 customer needs a reason")).toBeHidden();
  await saveDraft.click();
  await expect(page.getByText("Draft saved")).toBeVisible();

  // The impact check covers the customer and their approved spec.
  const impact = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Impact by customer" }) });
  const impactRow = impact.getByRole("row").filter({ hasText: customer.code });
  await expect(impactRow).toContainText("12%");
  await expect(impactRow.getByRole("cell").last()).toHaveText("1");
  await expect(page.getByText("Board cost increase", { exact: true })).toBeVisible();

  // The customer's letter states their % and the date, and lists their prices before and
  // after (a preview while the increase is a draft).
  await page.getByRole("link", { name: "Letters" }).click();
  await expect(page).toHaveURL(/\/price-increases\/\d+\/letters$/);
  const letter = (await downloadPdf(page)).text;
  expect(letter).toContain(customer.name);
  expect(letter).toContain("prices on your items will increase by 12%");
  expect(letter).toContain("DRAFT: NOT APPROVED YET");
  // The 500 break: its price before and after.
  expect(letter).toMatch(/ 500 \$2\.00\d* (each|lot) \$2\.24\d* (each|lot)/);
  expect(letter).toMatch(/ 2,000 \$1\.50\d* (each|lot) \$1\.68\d* (each|lot)/);
  // A draft's prices can still change, so its letters can't be emailed.
  await expect(page.getByRole("button", { name: "Email letter" })).toHaveCount(0);
  await page.getByRole("link", { name: "Price increase", exact: true }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "Approve increase" }).click();
  const apply = page.getByRole("dialog", { name: `Approve "${name}"?` });
  await expect(apply).toContainText("(1 items)");
  await expect(apply).toContainText("what ships before then bills the old prices");
  await apply.getByRole("button", { name: "Approve increase" }).click();
  await expect(apply).toBeHidden();
  await expect(page.getByText(/Price increase approved; it takes effect/)).toBeVisible();

  await page.goto(`${url}/letters`);
  await page.getByRole("button", { name: "Email letter" }).click({ timeout: 30_000 });
  const email = page.getByRole("dialog", { name: `Email ${customer.name}` });
  await expect(email.getByRole("textbox", { name: "Subject" })).toHaveValue(
    /^Price adjustment effective /,
  );
  await email.getByRole("textbox", { name: "To", exact: true }).fill("zz.letters@example.com");
  await expect(email.locator("iframe")).toBeVisible({ timeout: 30_000 });
  await email.getByRole("button", { name: "Send email" }).click();
  await expect(email.getByRole("alert")).toContainText("Not sent: email isn't set up here");
  await email.getByRole("button", { name: "Cancel" }).click();

  // The item shows today's prices until the increase starts, and the new ones 12% up with it.
  await page.goto(`/specs/${customer.specNo}`);
  const breaks = page.getByRole("table").filter({ hasText: "Price each" });
  await expect(breaks.getByRole("row").filter({ hasText: "500+" })).toContainText(
    /\$2\.00\d*\s*\$2\.24\d* from/,
  );
  await expect(breaks.getByRole("row").filter({ hasText: "2,000+" })).toContainText(
    /\$1\.50\d*\s*\$1\.68\d* from/,
  );

  // An order line due after that says what it will bill.
  await page.goto(`/orders/new?customer=${customer.code}&spec=${customer.specNo}`);
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await line.getByLabel("Quantity", { exact: true }).fill("2000");
  await expect(line.getByLabel("Price each")).toHaveValue("1.5");
  const toCome = line.getByRole("note", { name: "Price increase to come" });
  await expect(toCome).toHaveCount(0);
  await line.getByLabel("Due date").fill("2034-07-15");
  await expect(toCome).toContainText("Bills $1.68");

  // Undo returns it to a draft.
  await page.goto(url);
  await page.getByRole("button", { name: "Undo" }).click();
  const undo = page.getByRole("dialog", { name: `Undo "${name}"?` });
  await undo.getByRole("button", { name: "Undo increase" }).click();
  await expect(undo).toBeHidden();
  await expect(page.getByRole("button", { name: "Approve increase" })).toBeVisible();
});

test("an approved increase prices new orders, and a line can be rolled back to the old price", async ({
  page,
  request,
}) => {
  test.slow();
  const customer = await newCustomerWithSpec(request);
  // In effect from today, so an order entered now takes the new prices.
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Vancouver" });
  const increase = await rpc<{ id: number; name: string }>(request, "savePriceIncrease", {
    kind: "customer",
    name: `ZZ in effect ${customer.code}`,
    effectiveDate: today,
    defaultPct: 10,
    customers: [{ customerCode: customer.code, pct: 10, reason: "" }],
  });
  increasesToUndo.push(increase.id);
  await rpc(request, "applyPriceIncrease", { id: increase.id });
  const { order, line } = await rpc<{
    order: { orderNo: number };
    line: { price: number; lineNo: number };
  }>(request, "createOrderFromSpec", {
    specNo: customer.specNo,
    quantity: 500,
    dueOn: "2034-01-15",
  });
  expect(line.price).toBe(2.2);

  // The increase lists the order at its new price; roll it back as an exception.
  await page.goto(`/price-increases/${increase.id}`);
  await expect(page.getByText("In effect", { exact: true })).toBeVisible({ timeout: 30_000 });
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Orders at the new prices" }) });
  await panel
    .getByRole("checkbox", { name: `Select order ${order.orderNo} line ${line.lineNo}` })
    .click();
  await panel.getByRole("button", { name: "Roll back (1)" }).click();
  const dialog = page.getByRole("dialog", { name: "Roll back to the old price?" });
  await expect(dialog).toContainText("$2.200 ea → $2.000 ea");
  const confirm = dialog.getByRole("button", { name: "Roll back", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Reason").fill("ZZ long-standing order");
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByText(`Line ${line.lineNo} of order ${order.orderNo} is back to its old price`),
  ).toBeVisible();
  await expect(panel.getByRole("button", { name: "Rolled back" })).toBeVisible();

  // The order shows the line at the old price, marked rolled back.
  await page.goto(`/orders/${order.orderNo}`);
  const row = page.getByRole("row").filter({ hasText: customer.specNo });
  await expect(row).toContainText("$2.00");
  await row.getByRole("button", { name: "Rolled back" }).hover();
  await expect(page.getByRole("tooltip")).toContainText("ZZ long-standing order");
});

test("Customer prices keeps today's price until an approved increase starts", async ({
  page,
  request,
}) => {
  test.slow();
  const customer = await newCustomerWithSpec(request);
  // The first order starts the customer's price list, at what it paid.
  await rpc(request, "createOrderFromSpec", {
    specNo: customer.specNo,
    quantity: 500,
    dueOn: "2034-01-15",
  });
  const increase = await rpc<{ id: number }>(request, "savePriceIncrease", {
    kind: "customer",
    name: `ZZ to come ${customer.code}`,
    effectiveDate: "2098-06-01",
    defaultPct: 10,
    customers: [{ customerCode: customer.code, pct: 10, reason: "" }],
  });
  increasesToUndo.push(increase.id);
  await rpc(request, "applyPriceIncrease", { id: increase.id });

  await page.goto(`/prices?customer=${customer.code}`);
  const row = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: `Edit prices for ${customer.specNo}` }) });
  await expect(row).toContainText("$2.000 ($2.200 from 06/01/98) on the first order", {
    timeout: 30_000,
  });
});

test("open orders entered before an increase are raised from its list, or kept as an exception", async ({
  page,
  request,
}) => {
  test.slow();
  const customer = await newCustomerWithSpec(request);
  const enter = (price?: number) =>
    rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
      specNo: customer.specNo,
      quantity: 500,
      dueOn: "2034-01-15",
      orderDate: "2026-01-05",
      ...(price === undefined ? {} : { price }),
    }).then((r) => r.order.orderNo);
  const [raised, kept, typed] = [await enter(), await enter(), await enter(1.8)];
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Vancouver" });
  const increase = await rpc<{ id: number; name: string }>(request, "savePriceIncrease", {
    kind: "customer",
    name: `ZZ open orders ${customer.code}`,
    effectiveDate: today,
    defaultPct: 10,
    customers: [{ customerCode: customer.code, pct: 10, reason: "" }],
  });
  increasesToUndo.push(increase.id);
  await rpc(request, "applyPriceIncrease", { id: increase.id });

  // The list of increases says which one has orders to go through.
  await openIncreases(page);
  const notice = page.getByRole("note", { name: "Open orders to raise" });
  await expect(notice).toContainText(`${increase.name} is in effect, and 3 lines on open orders`);
  await notice.getByRole("link", { name: increase.name }).click();

  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Open orders to raise" }) });
  const tick = (orderNo: number) =>
    panel.getByRole("checkbox", { name: `Select order ${orderNo} line 1` });
  await expect(tick(raised)).toBeChecked({ timeout: 30_000 });
  // A price typed on the order is nobody's to raise but whoever goes through the list.
  await expect(tick(typed)).not.toBeChecked();

  await tick(raised).click();
  await panel.getByRole("button", { name: "Keep the old price (1)" }).click();
  const keep = page.getByRole("dialog", { name: "Keep the old price?" });
  const confirm = keep.getByRole("button", { name: "Keep the old price" });
  await expect(confirm).toBeDisabled();
  await keep.getByLabel("Reason").fill("ZZ agreed blanket price");
  await confirm.click();
  await expect(keep).toBeHidden();
  await expect(tick(kept)).toHaveCount(0);

  await panel.getByRole("button", { name: "Raise prices (1)" }).click();
  await page
    .getByRole("alertdialog", { name: "Raise 1 line?" })
    .getByRole("button", { name: "Raise prices" })
    .click();
  await expect(tick(raised)).toHaveCount(0);
  await expect(tick(typed)).toBeVisible();

  await page.goto(`/orders/${raised}`);
  const line = page.getByRole("row").filter({ hasText: customer.specNo });
  await expect(line).toContainText("$2.20", { timeout: 30_000 });
  await page.goto(`/orders/${kept}`);
  await expect(line).toContainText("$2.00", { timeout: 30_000 });
});

test("a past increase recorded only shows on a reorder with the last order's price", async ({
  page,
  request,
}) => {
  test.slow();
  const customer = await newCustomerWithSpec(request);
  // Last ordered years ago, at the 500 break's $2.00.
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: customer.specNo,
    quantity: 500,
    dueOn: "2022-03-15",
    orderDate: "2022-03-01",
  });
  const name = `ZZ past ${customer.code}`;

  // Record an increase from before RL One that the prices already include.
  await openIncreases(page);
  await page.getByRole("button", { name: "Customer increase" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New customer increase" });
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("Effective date").fill("2023-01-15");
  await dialog.getByRole("textbox", { name: "Default increase" }).fill("5");
  await dialog.getByRole("checkbox", { name: "Already in the prices (record only)" }).click();
  await expect(dialog).toContainText("no price changes and no letters");
  await dialog.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/price-increases\/\d+$/);
  increasesToUndo.push(Number(page.url().split("/").pop()));
  await page.getByRole("button", { name: "Add customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(customer.code);
  await page.getByRole("option", { name: new RegExp(customer.code) }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved")).toBeVisible();
  await expect(page.getByRole("link", { name: "Letters" })).toBeHidden();

  await page.getByRole("button", { name: "Record increase" }).click();
  const record = page.getByRole("dialog", { name: `Record "${name}"?` });
  await expect(record).toContainText("No price changes and no letters.");
  await record.getByRole("button", { name: "Record increase" }).click();
  await expect(record).toBeHidden();
  await expect(page.getByText("Increase recorded", { exact: true })).toBeVisible();
  await expect(page.getByText("Customer increase Recorded")).toBeVisible();

  // The item keeps its prices and shows the last order with the increase since.
  await page.goto(`/specs/${customer.specNo}`);
  const breaks = page.getByRole("table").filter({ hasText: "Price each" });
  await expect(breaks.getByRole("row").filter({ hasText: "500+" })).toContainText("$2.00", {
    timeout: 30_000,
  });
  const last = page.getByRole("note", { name: "Last order" });
  await expect(last).toContainText("Last ordered");
  await expect(last.getByRole("link", { name: String(order.orderNo) })).toBeVisible();
  await expect(last).toContainText(`${name} +5%`);
  await expect(last).toContainText("$2.10");

  // A reorder shows the same, and takes the last price plus the increase in one click.
  await page.goto(`/orders/new?customer=${customer.code}&spec=${customer.specNo}`);
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await line.getByLabel("Quantity", { exact: true }).fill("2000");
  await expect(line.getByLabel("Price each")).toHaveValue("1.5");
  const note = line.getByRole("note", { name: "Last order" });
  await expect(note).toContainText(`on order ${order.orderNo}`);
  await expect(note).toContainText(`${name} +5%`);
  await note.getByRole("button", { name: /^Use \$2\.10/ }).click();
  await expect(line.getByLabel("Price each")).toHaveValue("2.1");
});

test("an item's breaks carry a minimum order value", async ({ page, request }) => {
  const customer = await newCustomerWithSpec(request);
  await page.goto(`/specs/${customer.specNo}`);
  const breaks = page.getByRole("table").filter({ hasText: "Min. order" });
  await expect(breaks).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Minimums" }).click();
  const dialog = page.getByRole("dialog", { name: "Minimum order values" });
  await dialog.getByRole("textbox", { name: "Minimum order value at 500" }).fill("1200");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(breaks.getByRole("row").filter({ hasText: "500+" })).toContainText("$1,200.00");
});

test("a supplier increase raises only the grades picked, rounded up to the dollar", async ({
  page,
  request,
}) => {
  test.slow();
  const code = testCode();
  const name = `ZZ Board ${code}`;
  await rpc(request, "upsertPriceBook", {
    code,
    name,
    currency: "CAD",
    effectiveDate: "2026-01-01",
    body: {
      tiers: [{ key: "t1", label: "All orders", minMsf: 0 }],
      grades: [
        {
          id: "g1",
          key: "ECT32",
          label: "ZZ 32 ECT",
          wall: "SW",
          flutes: null,
          liner: "kraft",
          prices: [100.2],
        },
        {
          id: "g2",
          key: "ECT44",
          label: "ZZ 44 ECT",
          wall: "SW",
          flutes: null,
          liner: "kraft",
          prices: [120],
        },
      ],
      adders: [{ id: "a1", label: "ZZ coating", on: "extra", perMSF: 10 }],
      surcharges: [],
      sizeAdders: [],
      setup: [],
    },
  });
  booksToRetire.push(code);
  await openIncreases(page);

  await page.getByRole("button", { name: "Supplier increase" }).click();
  const dialog = page.getByRole("dialog", { name: "New supplier increase" });
  await dialog.getByLabel("Price book").selectOption(code);
  await dialog.getByRole("textbox", { name: "Increase", exact: true }).fill("5");
  await dialog.getByLabel("Rounding").selectOption("up");
  await dialog.getByRole("checkbox", { name: "ZZ 32 ECT" }).check();
  await expect(dialog.getByText("1 of 2")).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "Also raise set-up charges" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/price-increases\/\d+$/);
  const url = page.url();
  increasesToUndo.push(Number(url.split("/").pop()));

  // The page names the grade and the rounding, and previews the new price: 100.20 × 1.05
  // = 105.21, up to 106.
  await expect(page.getByText("Up to the next dollar")).toBeVisible();
  const grades = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Grade prices" }) });
  const gradeRow = grades.getByRole("row").filter({ hasText: "ZZ 32 ECT" });
  await expect(gradeRow).toContainText("100.20 → 106.00");
  await expect(grades.getByRole("row").filter({ hasText: "ZZ 44 ECT" })).toHaveCount(0);

  await page.getByRole("button", { name: "Apply increase" }).click();
  const apply = page.getByRole("dialog", { name: `Apply "${name} 5%"?` });
  await expect(apply).toContainText("The prices of 1 grade");
  await expect(apply).toContainText("rounded up to the next dollar");
  await apply.getByRole("button", { name: "Apply increase" }).click();
  await expect(apply).toBeHidden();

  // Only the picked grade moved; the other grade and the adder kept their prices.
  await expectBookPrices(page, code, "106", "10");
  await page.getByRole("tab", { name: "Base prices" }).click();
  await expect(page.getByRole("textbox", { name: "ZZ 44 ECT All orders" })).toHaveValue("120");
});

test("a customer increase can include prospects and be limited to live items", async ({
  page,
  request,
}) => {
  test.slow();
  const prospect = await newCustomerWithSpec(request, "prospect");
  const name = `ZZ limits ${prospect.code}`;
  const increase = await rpc<{ id: number }>(request, "savePriceIncrease", {
    kind: "customer",
    name,
    effectiveDate: "2099-01-01",
    defaultPct: 10,
    customers: [],
  });
  increasesToUndo.push(increase.id);
  await page.goto(`/price-increases/${increase.id}`);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible({ timeout: 30_000 });

  // Prospects are left out of the picker until the increase includes them.
  await page.getByRole("button", { name: "Add customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(prospect.code);
  await expect(page.getByText("No customers match.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("checkbox", { name: "Include prospects" }).check();
  await page.getByRole("button", { name: "Add customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(prospect.code);
  await page.getByRole("option", { name: new RegExp(prospect.code) }).click();
  await page.keyboard.press("Escape");
  const row = page.getByRole("row").filter({ hasText: prospect.code });
  await expect(row).toContainText("Prospect");

  // Live items only: the prospect's approved item is not raised.
  await page.getByLabel("Item status").selectOption("live");
  await expect(page.getByText("Limited to: live only")).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved")).toBeVisible();
  const impact = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Impact by customer" }) });
  const impactRow = impact.getByRole("row").filter({ hasText: prospect.code });
  await expect(impactRow.getByRole("cell").last()).toHaveText("0");

  await page.getByLabel("Item status").selectOption("current");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(impactRow.getByRole("cell").last()).toHaveText("1");
});
