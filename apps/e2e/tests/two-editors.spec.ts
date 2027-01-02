import type { Page } from "@playwright/test";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { holds, sidebar, supplierNamed } from "./office-helpers.ts";
import { boardOnFile, newQuote, openQuote, priceOf, retirePriceBook } from "./quotes-helpers.ts";
import { closeWith, customerNamed, orderedItem } from "./records.ts";
import { press, rowLinking } from "./screen.ts";

test.setTimeout(120_000);

const booksToRetire: Array<string> = [];
test.afterEach(async ({ rpc }) => {
  while (booksToRetire.length > 0) await retirePriceBook(rpc, booksToRetire.pop()!);
});

async function editOpenOrder(page: Page) {
  await press(page, "Edit order date, delivery and instructions", { timeout: 30_000 });
  return page.getByRole("dialog");
}

/** Somebody goes to Suppliers with something typed, is asked, and stays. */
async function leaveAndStay(page: Page) {
  await sidebar(page).getByRole("link", { name: "Suppliers", exact: true }).click();
  await press(page.getByRole("dialog", { name: "Leave without saving?" }), "Stay");
}

test("two people on one order keep each other's changes, and choose where both changed one", async ({
  page,
  rpc,
}) => {
  const { orderNo } = await orderedItem(rpc, "ZZ Shared");
  const saved = () => rpc.getSalesOrder({ orderNo });
  await page.goto(`/orders/${orderNo}`);
  const dialog = await editOpenOrder(page);
  const instructions = dialog.getByLabel("Special instructions");
  await instructions.fill("ZZ mine");

  // They change the date: it comes into the open form, and what was typed stays.
  const theirDate = businessDaysFromToday(-3);
  await rpc.updateSalesOrder({ orderNo, orderDate: theirDate });
  await expect(dialog.getByLabel("Order date")).toHaveValue(shownDate(theirDate));
  await expect(instructions).toHaveValue("ZZ mine");

  // They write instructions too: neither is thrown away until somebody says which.
  await rpc.updateSalesOrder({ orderNo, specialInstructions: "ZZ theirs" });
  const notice = dialog.getByRole("alert").filter({ hasText: "Someone else saved this" });
  await expect(notice).toContainText("Special instructions: theirs is ZZ theirs");
  await expect(instructions).toHaveValue("ZZ mine");
  await press(dialog, "Save", { exact: true });
  await expect(page.getByText(/Someone else changed the special instructions/)).toBeVisible();
  expect((await saved()).specialInstructions).toBe("ZZ theirs");

  await press(notice, "Keep what I typed");
  await expect(notice).toHaveCount(0);
  await closeWith(dialog, /^Save$/);
  expect(await saved()).toMatchObject({
    orderDate: theirDate,
    specialInstructions: "ZZ mine",
  });
});

test("two people on one quote: their size and mine both go in", async ({ page, rpc }) => {
  const customerCode = await customerNamed(rpc, "ZZ Shared");
  const quote = await newQuote(rpc, { quoteType: "slotted", customerCode });
  const saved = () => rpc.getQuote({ quoteNo: quote.quoteNo });
  await openQuote(page, quote);
  await page.getByRole("textbox", { name: "Width", exact: true }).fill("11");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  const { inputs } = await saved();
  await rpc.saveQuote({ quoteNo: quote.quoteNo, inputs: { ...inputs, L: 21 } });
  await expect(page.getByText(/Someone else saved this quote .* changed the length/)).toBeVisible();
  await press(page, "Add their changes to mine");
  await holds(page, { Length: "21", Width: "11" }, { exact: true });
  await press(page, /^Save/);
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  expect((await saved()).inputs).toMatchObject({ L: 21, W: 11 });
});

test("a quote opens at the prices it was saved at, and says what today's costs would make them", async ({
  page,
  rpc,
}) => {
  const { grade, book: code } = await boardOnFile(rpc);
  booksToRetire.push(code);
  const customerCode = await customerNamed(rpc, "ZZ Shared");
  const quote = await newQuote(rpc, { quoteType: "slotted", customerCode });
  const { inputs } = await rpc.getQuote({ quoteNo: quote.quoteNo });
  await rpc.saveQuote({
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
  const book = (await rpc.listPriceBooks({})).find((b) => b.code === code)!;
  await rpc.upsertPriceBook({
    code,
    name: book.name,
    currency: book.currency,
    effectiveDate: book.effectiveDate,
    body: {
      ...book.body,
      grades: book.body.grades.map((g) => ({ ...g, prices: g.prices.map((p) => p! * 4) })),
    },
  });
  await page.reload();
  await expect(moved).toBeVisible();
  await expect(price).toHaveValue(saved);
  await press(page, "Price at today's costs");
  await expect(moved).toHaveCount(0);
  await expect(price).not.toHaveValue(saved);
});

test("Back asks before a form or a supplier invoice loses what was typed", async ({
  page,
  rpc,
}) => {
  const { orderNo } = await orderedItem(rpc, "ZZ Shared");
  // Opened from the list, so Back stays in the app: out of a page loaded on its own, the browser
  // asks instead. Retried: typing before the page hydrates searches nothing.
  await page.goto("/orders");
  const search = page.getByLabel("Search", { exact: true });
  await expect(async () => {
    await search.fill("");
    await search.fill(String(orderNo));
    await expect(page).toHaveURL(/[?&]q=/, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await rowLinking(page, orderNo)
    .getByRole("link", { name: String(orderNo), exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  const dialog = await editOpenOrder(page);
  await dialog.getByLabel("Special instructions").fill("ZZ half typed");
  await page.goBack();
  const asks = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await press(asks, "Keep editing");
  await expect(dialog.getByLabel("Special instructions")).toHaveValue("ZZ half typed");
  // Staying puts the order's address back a moment later.
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await page.goBack();
  await press(asks, "Discard");
  await expect(page).toHaveURL(/\/orders(\?.*)?$/);

  const supplier = await supplierNamed(rpc, "ZZ Mill");
  await page.goto(`/supplier-invoices/new?supplier=${supplier}`);
  const number = page.getByLabel("Supplier invoice no.");
  await expect(page.getByRole("combobox", { name: "Supplier" })).toContainText("ZZ Mill");
  await number.fill("ZZINV-LEAVE");
  await leaveAndStay(page);
  await expect(number).toHaveValue("ZZINV-LEAVE");
});

test("a new order goes on to the PO after the customer, warns of a past date, and asks before it is left", async ({
  page,
  rpc,
}) => {
  const code = await customerNamed(rpc, "ZZ Keys");
  await page.goto("/orders/new");
  await page.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await expect(page.getByRole("option", { name: `ZZ Keys ${code}` })).toBeVisible();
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
  await leaveAndStay(page);
  await expect(po).toHaveValue("ZZ-PO-KEYS");
});
