import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import {
  boardOnFile,
  newCustomer,
  newQuote,
  openQuote,
  priceOf,
  retirePriceBook,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

/**
 * Nothing typed is lost without a word: two people on one order or quote, Back out of a form, and
 * a quote whose costs moved after it was saved. The colleague is the same user over the API.
 * Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });
test.setTimeout(120_000);

const booksToRetire: Array<string> = [];
test.afterEach(async ({ request }) => {
  while (booksToRetire.length > 0) await retirePriceBook(request, booksToRetire.pop()!);
});

/** An order for 1,000 of an approved item. */
async function newOrder(request: APIRequestContext) {
  const { code, name } = await newCustomer(request);
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ shared carton",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 1000, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(15),
  });
  return { code, name, orderNo: order.orderNo };
}

interface SavedOrder {
  readonly orderDate: string;
  readonly specialInstructions: string;
}

async function openOrderEdit(page: Page, orderNo: number) {
  await page.goto(`/orders/${orderNo}`);
  return editOpenOrder(page);
}

async function editOpenOrder(page: Page) {
  await page
    .getByRole("button", { name: "Edit order date, delivery and instructions" })
    .click({ timeout: 30_000 });
  return page.getByRole("dialog");
}

test("two people on one order keep each other's changes, and choose where both changed one", async ({
  page,
  request,
}) => {
  const { orderNo } = await newOrder(request);
  const saved = () => rpc<SavedOrder>(request, "getSalesOrder", { orderNo });
  const dialog = await openOrderEdit(page, orderNo);
  const instructions = dialog.getByLabel("Special instructions");
  await instructions.fill("ZZ mine");

  // They change the date: it comes into the open form, and what was typed stays.
  const theirDate = businessDaysFromToday(-3);
  await rpc(request, "updateSalesOrder", { orderNo, orderDate: theirDate });
  await expect(dialog.getByLabel("Order date")).toHaveValue(shownDate(theirDate), {
    timeout: 30_000,
  });
  await expect(instructions).toHaveValue("ZZ mine");

  // They write instructions too: neither is thrown away until somebody says which.
  await rpc(request, "updateSalesOrder", { orderNo, specialInstructions: "ZZ theirs" });
  const notice = dialog.getByRole("alert").filter({ hasText: "Someone else saved this" });
  await expect(notice).toContainText("Special instructions: theirs is ZZ theirs", {
    timeout: 30_000,
  });
  await expect(instructions).toHaveValue("ZZ mine");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/Someone else changed the special instructions/)).toBeVisible();
  expect((await saved()).specialInstructions).toBe("ZZ theirs");

  await notice.getByRole("button", { name: "Keep what I typed" }).click();
  await expect(notice).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await saved()).toMatchObject({
    orderDate: theirDate,
    specialInstructions: "ZZ mine",
  });
});

test("two people on one quote: their size and mine both go in", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "slotted", customerCode: customer.code });
  const saved = () =>
    rpc<{ inputs: { L: number; W: number } }>(request, "getQuote", { quoteNo: quote.quoteNo });
  await openQuote(page, quote);
  await page.getByRole("textbox", { name: "Width", exact: true }).fill("11");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  const { inputs } = await saved();
  await rpc(request, "saveQuote", { quoteNo: quote.quoteNo, inputs: { ...inputs, L: 21 } });
  await expect(page.getByText(/Someone else saved this quote .* changed the length/)).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Add their changes to mine" }).click();
  await expect(page.getByRole("textbox", { name: "Length", exact: true })).toHaveValue("21");
  await expect(page.getByRole("textbox", { name: "Width", exact: true })).toHaveValue("11");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  expect((await saved()).inputs).toMatchObject({ L: 21, W: 11 });
});

test("a quote opens at the prices it was saved at, and says what today's costs would make them", async ({
  page,
  request,
}) => {
  const { grade, book: code } = await boardOnFile(request);
  booksToRetire.push(code);
  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "slotted", customerCode: customer.code });
  const { inputs } = await rpc<{ inputs: { board: object } }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { ...inputs, board: { ...inputs.board, grade, flute: "C", wall: "SW" } },
  });
  await openQuote(page, quote);
  const price = priceOf(page, "1,000");
  await expect(price).toHaveValue(/^\$\d/);
  const saved = await price.inputValue();
  const moved = page.getByText(/These are the prices as saved\. At today's costs/);
  await expect(moved).toHaveCount(0);

  // Board goes to four times the price.
  const books = await rpc<
    ReadonlyArray<{
      code: string;
      name: string;
      currency: string;
      effectiveDate: string;
      body: { grades: ReadonlyArray<{ prices: ReadonlyArray<number> }> };
    }>
  >(request, "listPriceBooks", {});
  const book = books.find((b) => b.code === code)!;
  await rpc(request, "upsertPriceBook", {
    code,
    name: book.name,
    currency: book.currency,
    effectiveDate: book.effectiveDate,
    body: {
      ...book.body,
      grades: book.body.grades.map((g) => ({ ...g, prices: g.prices.map((p) => p * 4) })),
    },
  });
  await page.reload();
  await expect(moved).toBeVisible({ timeout: 30_000 });
  await expect(price).toHaveValue(saved);
  await page.getByRole("button", { name: "Price at today's costs" }).click();
  await expect(moved).toHaveCount(0);
  await expect(price).not.toHaveValue(saved);
});

test("Back asks before a form or a supplier invoice loses what was typed", async ({
  page,
  request,
}) => {
  const { orderNo } = await newOrder(request);
  // Opened from the list, so Back stays in the app: out of a page loaded on its own, the browser
  // asks instead. Retried: typing before the page hydrates searches nothing.
  await page.goto("/orders");
  const search = page.getByLabel("Search", { exact: true });
  await expect(async () => {
    await search.fill("");
    await search.fill(String(orderNo));
    await expect(page).toHaveURL(/[?&]q=/, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page
    .getByRole("row")
    .getByRole("link", { name: String(orderNo), exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  const dialog = await editOpenOrder(page);
  await dialog.getByLabel("Special instructions").fill("ZZ half typed");
  await page.goBack();
  const asks = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await asks.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog.getByLabel("Special instructions")).toHaveValue("ZZ half typed");
  // Staying puts the order's address back a moment later.
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await page.goBack();
  await asks.getByRole("button", { name: "Discard" }).click();
  await expect(page).toHaveURL(/\/orders(\?.*)?$/);

  const supplier = testCode();
  await rpc(request, "createSupplier", { code: supplier, name: `ZZ Mill ${supplier}` });
  await page.goto(`/supplier-invoices/new?supplier=${supplier}`);
  const number = page.getByLabel("Supplier invoice no.");
  await expect(page.getByRole("combobox", { name: "Supplier" })).toContainText("ZZ Mill", {
    timeout: 30_000,
  });
  await number.fill("ZZINV-LEAVE");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Suppliers", exact: true })
    .click();
  const leaving = page.getByRole("dialog", { name: "Leave without saving?" });
  await leaving.getByRole("button", { name: "Stay" }).click();
  await expect(number).toHaveValue("ZZINV-LEAVE");
});

test("a new order goes on to the PO after the customer, warns of a past date, and asks before it is left", async ({
  page,
  request,
}) => {
  const { code, name } = await newCustomer(request);
  await page.goto("/orders/new");
  await page.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await expect(page.getByRole("option", { name })).toBeVisible();
  await page.keyboard.press("Enter");
  const po = page.getByLabel("Customer PO", { exact: true });
  await expect(po).toBeFocused();
  await page.keyboard.type("ZZ-PO-KEYS");

  const required = page.getByLabel("Required by");
  await required.fill("2020-01-05");
  const past = page.getByRole("alert").filter({ hasText: "has already passed" });
  await expect(past).toBeVisible();
  await required.fill(businessDaysFromToday(10));
  await expect(past).toHaveCount(0);

  // No line yet, and still something to lose.
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Suppliers", exact: true })
    .click();
  const leaving = page.getByRole("dialog", { name: "Leave without saving?" });
  await leaving.getByRole("button", { name: "Stay" }).click();
  await expect(po).toHaveValue("ZZ-PO-KEYS");
});
