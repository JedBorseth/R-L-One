import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  breakQuantities,
  marginOf,
  newCustomer,
  newPriceBook,
  newQuote,
  openMore,
  openQuote,
  openQuoteTab,
  priceOf,
  priceRow,
  quoteNoOf,
  referenceOf,
  retirePriceBook,
  testCode,
} from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

const booksToRetire: Array<string> = [];

test.afterEach(async ({ request }) => {
  while (booksToRetire.length > 0) {
    const code = booksToRetire.pop();
    if (code) await retirePriceBook(request, code);
  }
});

test("lists quotes by tab and search", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const title = `ZZ list ${testCode()}`;
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title,
  });

  await page.goto("/quotes");
  await expect(page.getByRole("heading", { name: "Quotes", level: 1 })).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(title);
  const row = page.getByRole("row").filter({ hasText: quote.reference });
  await expect(row).toBeVisible();
  await expect(row).toContainText(customer.name);
  await expect(row).toContainText("Partitions");
  await expect(row).toContainText("Draft");

  await page.getByRole("tab", { name: "Drafts" }).click();
  await expect(page).toHaveURL(/tab=draft/);
  await expect(row).toBeVisible();
  await page.getByRole("tab", { name: "Sent" }).click();
  await expect(page).toHaveURL(/tab=sent/);
  await expect(row).toHaveCount(0);
  await page.getByRole("tab", { name: "All" }).click();
  await expect(row).toBeVisible();
});

test("prices a slotted box live as it is edited, and saves it", async ({ page, request }) => {
  test.setTimeout(60_000);
  const customer = await newCustomer(request);
  const book = await newPriceBook(request);
  booksToRetire.push(book.code);

  await page.goto("/quotes/new");
  await page.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(customer.code);
  await page.getByRole("option", { name: new RegExp(customer.code) }).click();
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(customer.name);
  await page.getByRole("button", { name: /^Slotted boxes/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const reference = await referenceOf(page);
  // The customer's letters, not XXX: the customer was picked first.
  expect(reference).not.toMatch(/^XXX/);
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(customer.name);
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();

  // Our own made-up book, so the board price is known.
  await page.getByRole("combobox", { name: "Supplier" }).selectOption({ label: book.option });
  await expect(page.getByRole("status").filter({ hasText: "$200.00/MSF" })).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  const price = priceOf(page, "1,000");
  const before = await price.inputValue();
  await page.getByRole("textbox", { name: "Length" }).fill("20");
  await expect(price).not.toHaveValue(before);
  const longer = await price.inputValue();
  await page.getByRole("checkbox", { name: /^AOpack/ }).check();
  await expect(price).not.toHaveValue(longer);
  // Every cost is on Board and costing.
  const costing = await openQuoteTab(page, "Board and costing");
  await expect(costing.getByRole("row", { name: /^AOpack/ })).toBeVisible();
  await expect(costing.getByRole("row", { name: /^Selling price/ })).toContainText("$");
  await openQuoteTab(page, "Quote");

  // Quantities: add one, remove the first.
  expect(await breakQuantities(page)).toEqual(["500", "1,000", "2,500", "5,000"]);
  await page.getByRole("button", { name: "Add a quantity" }).click();
  await expect
    .poll(() => breakQuantities(page))
    .toEqual(["500", "1,000", "2,500", "5,000", "10,000"]);
  await expect(priceOf(page, "10,000")).toHaveValue(/^\$\d/);
  await page.getByRole("button", { name: "Remove 500", exact: true }).click();
  await expect.poll(() => breakQuantities(page)).toEqual(["1,000", "2,500", "5,000", "10,000"]);
  await expect(priceOf(page, "500")).toHaveCount(0);

  // 1,000 boxes of 20 × 9 × 13 is just under the book's 10 MSF break: add the quantity that reaches it.
  const add = page.getByRole("button", { name: /^Add [\d,]+$/ }).first();
  await expect(add).toBeVisible();
  const nearQty = (await add.textContent())?.replace("Add", "").trim() ?? "";
  await add.click();
  await expect.poll(() => breakQuantities(page)).toContain(nearQty);

  // A typed price is a manual price; the reset goes back to the calculated one.
  const calculated = await price.inputValue();
  const row = priceRow(page, "1,000");
  await price.fill("3.5");
  await expect(row).toContainText("$3,500.00");
  await page.getByRole("button", { name: "Use the calculated price for 1,000" }).click();
  await price.blur();
  await expect(price).toHaveValue(calculated);
  await expect(row).not.toContainText("$3,500.00");
  await price.fill("3.25");
  // The prices stay in view while the inputs scroll.
  await page.getByRole("button", { name: /^Notes/ }).scrollIntoViewIfNeeded();
  await expect(price).toBeInViewport();

  // A gross profit for every break, and one break with its own.
  const all = page.getByRole("textbox", { name: "Gross profit, all breaks" });
  await all.fill("25");
  await expect(row).toContainText("$3,250.00");
  const margin2500 = marginOf(page, "2,500");
  await margin2500.fill("40");
  await margin2500.blur();
  await expect(priceRow(page, "2,500")).toContainText("set at 40%");
  await expect(priceRow(page, "5,000")).toContainText("set at 25%");

  await page.getByRole("textbox", { name: "Title: what is it?" }).fill("ZZ shipper");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText(`Quote ${reference} saved`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Length" })).toHaveValue("20");
  await expect(page.getByRole("textbox", { name: "Title: what is it?" })).toHaveValue("ZZ shipper");
  await expect(page.getByRole("checkbox", { name: /^AOpack/ })).toBeChecked();
  await expect(page.getByRole("combobox", { name: "Supplier" })).toHaveValue(book.code);
  await expect(priceOf(page, "1,000")).toHaveValue("$3.250");
  expect(await breakQuantities(page)).toEqual(["1,000", nearQty, "2,500", "5,000", "10,000"]);
  const row2500 = priceRow(page, "2,500");
  await expect(row2500).toContainText("set at 40%");
  await expect(all).toHaveValue("25");
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();

  // Discard puts every unsaved change back. Gross profit for all breaks clears each break's own.
  // A size may be typed as a fraction; it shows as a decimal after leaving the field.
  await page.getByRole("textbox", { name: "Length" }).fill("24 5/16");
  await page.getByRole("textbox", { name: "Length" }).blur();
  await expect(page.getByRole("textbox", { name: "Length" })).toHaveValue("24.3125");
  await all.fill("30");
  await expect(row2500).toContainText("set at 30%");
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("textbox", { name: "Length" })).toHaveValue("20");
  await expect(row2500).toContainText("set at 40%");
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
});

test("a pad quote starts on a custom sheet, and switches to its custom sheet alternative", async ({
  page,
  request,
}) => {
  const book = await newPriceBook(request);
  booksToRetire.push(book.code);
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Pads/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  await page.getByRole("combobox", { name: "Supplier" }).selectOption({ label: book.option });

  // New pads start on a custom sheet; picking Stock sheet offers the stock sheets on hand.
  const cutFrom = page.getByRole("group", { name: "Sheet to cut from" });
  await expect(cutFrom.getByRole("button")).toHaveText(["Custom sheet", "Stock sheet", "By hand"]);
  await cutFrom.getByRole("button", { name: "Stock sheet" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a stock sheet" });
  await dialog.getByRole("button", { name: "Type a size instead" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(cutFrom.getByRole("button", { name: "Stock sheet" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const alternative = page.getByRole("listitem").filter({ hasText: /no trim/ });
  await expect(alternative).toBeVisible();
  await alternative.getByRole("button", { name: "Use" }).click();
  await expect(cutFrom.getByRole("button", { name: "Custom sheet" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The stock sheet is now the alternative.
  await expect(page.getByRole("listitem").filter({ hasText: /^Stock \d/ })).toBeVisible();

  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  await expect(cutFrom.getByRole("button", { name: "Custom sheet" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a die cut quote says its finished size, trim and sheet size, several out", async ({
  page,
}) => {
  const book = await newPriceBook(page.request);
  booksToRetire.push(book.code);
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Die cut/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  await page.getByRole("combobox", { name: "Supplier" }).selectOption({ label: book.option });

  const size = (name: string) => page.getByRole("textbox", { name, exact: true });
  await size("Piece width").fill("12");
  await size("Piece length").fill("20");
  // The inch of trim is filled in, so the sheet is an inch bigger than the die each way.
  await expect(size("Finished width")).toHaveValue("12");
  await expect(size("Trim width")).toHaveValue("1");
  await expect(size("Sheet width")).toHaveValue("13");
  await expect(size("Sheet length")).toHaveValue("21");
  const selling = priceOf(page, "1,000");
  await expect(selling).toHaveValue(/^\$\d/);
  const oneOut = await selling.inputValue();

  // Four out: one die of 24 × 40, with the trim once round it.
  await size("Number out across").fill("2");
  await size("Number out along").fill("2");
  await expect(size("Finished width")).toHaveValue("24");
  await expect(size("Finished length")).toHaveValue("40");
  await expect(size("Sheet width")).toHaveValue("25");
  await expect(size("Sheet length")).toHaveValue("41");
  await expect(selling).not.toHaveValue(oneOut);
  await expect(
    page.getByRole("img", { name: "Sheet size 25 × 41, finished size 24 × 40, 4 out (2 × 2)" }),
  ).toBeVisible();

  // Less trim is a smaller sheet; a sheet size typed sets the trim, never under the die.
  await size("Trim width").fill("0.5");
  await expect(size("Sheet width")).toHaveValue("24.5");
  await size("Sheet length").fill("42");
  await expect(size("Trim length")).toHaveValue("2");
  await size("Sheet length").fill("39");
  await expect(page.getByText("Smaller than the finished size")).toBeVisible();
  await size("Sheet length").fill("41.5");
  await expect(size("Trim length")).toHaveValue("1.5");

  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  await expect(size("Number out across")).toHaveValue("2");
  await expect(size("Sheet width")).toHaveValue("24.5");
  await expect(size("Sheet length")).toHaveValue("41.5");
});

test("prices a partition and a custom quote", async ({ page }) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Partitions/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const selling = priceOf(page, "1,000");
  await expect(selling).toHaveValue(/^\$\d/);
  const partition = await selling.inputValue();
  await page.getByRole("textbox", { name: "Partition height" }).fill("20");
  await expect(selling).not.toHaveValue(partition);

  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Custom \(free-form\)/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const total = priceOf(page, "1,000");
  await expect(page.getByText("enter the sheet size, or type a $/sheet")).toBeVisible();
  const minimum = await total.inputValue();
  await page.getByRole("textbox", { name: "$ per sheet" }).fill("2");
  await expect(total).not.toHaveValue(minimum);
  await expect(page.getByText("enter the sheet size, or type a $/sheet")).toHaveCount(0);
});

test("duplicates a quote", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const title = `ZZ copy ${testCode()}`;
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title,
  });
  await openQuote(page, quote);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  await expect(page.getByText(/^Copied to quote [A-Z]{2,5}\d{4,}$/)).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  const copy = await referenceOf(page);
  // Same customer, same letters, the next number.
  expect(copy.slice(0, 3)).toBe(quote.reference.slice(0, 3));
  expect(quoteNoOf(page)).toBeGreaterThan(quote.quoteNo);
  await expect(page.getByRole("textbox", { name: "Title: what is it?" })).toHaveValue(
    `Copy of ${title}`,
  );
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(customer.name);
  await openQuoteTab(page, "History");
  await expect(page.getByText(`Copied from quote ${quote.reference}`)).toBeVisible();
});

test("a duplicate for another customer keeps the box and leaves the first one's reference and notes", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const other = await newCustomer(request);
  const title = `ZZ copy ${testCode()}`;
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title,
    yourRef: "ZZ-THEIR-REF",
  });
  await openQuote(page, quote);
  const yourRef = page.getByRole("textbox", { name: "Customer's name for it" });
  await expect(yourRef).toHaveValue("ZZ-THEIR-REF");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate for another customer" }).click();
  const dialog = page.getByRole("dialog", { name: /for another customer$/ });
  const make = dialog.getByRole("button", { name: "Duplicate" });
  await expect(make).toBeDisabled();
  await dialog.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(other.code);
  await page.getByRole("option", { name: new RegExp(other.code) }).click();
  await make.click();
  await expect(page).not.toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(other.name);
  await expect(page.getByRole("textbox", { name: "Title: what is it?" })).toHaveValue(
    `Copy of ${title}`,
  );
  await expect(yourRef).toHaveValue("");
});

test("a new quote asks before what was typed is left behind", async ({ page }) => {
  await page.goto("/quotes/new");
  const title = page.getByRole("textbox", { name: "Title: what is it?" });
  await title.fill("ZZ not started");
  const away = page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Suppliers", exact: true });
  await away.click();
  const leaving = page.getByRole("dialog", { name: "Leave without saving?" });
  await leaving.getByRole("button", { name: "Stay" }).click();
  await expect(title).toHaveValue("ZZ not started");
  // With nothing typed there is nothing to ask about.
  await title.fill("");
  await away.click();
  await expect(page).toHaveURL(/\/suppliers/);
});

test("the requirements page starts from the template and keeps what is typed", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, { quoteType: "partition" });
  await openQuote(page, quote);
  const requirements = await openQuoteTab(page, "Customer requirements");
  await requirements.getByRole("button", { name: "Customer requirements template" }).click();
  await expect(requirements.getByRole("textbox", { name: "Heading 3" }).nth(1)).toHaveValue(
    "Product use",
  );
  await requirements.getByRole("textbox", { name: "Bulleted list" }).first().fill("ZZ buyer");
  // What is typed on one tab stays while another is open, until it is saved.
  await openQuoteTab(page, "Quote");
  const note = (await openMore(page, "Notes")).getByRole("textbox", {
    name: "Notes for the customer (on the quote)",
  });
  await note.fill("ZZ ships flat");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();

  await page.reload();
  // The tab is in the address, so a reload comes back to it.
  await openMore(page, "Notes");
  await expect(note).toHaveValue("ZZ ships flat");
  await openQuoteTab(page, "Customer requirements");
  await expect(page).toHaveURL(/tab=requirements/);
  await page.reload();
  await expect(requirements.getByRole("textbox", { name: "Bulleted list" }).first()).toHaveValue(
    "ZZ buyer",
  );
});

test("asks before leaving unsaved changes, and can save on the way out", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, { quoteType: "partition" });
  await openQuote(page, quote);
  await page.getByRole("textbox", { name: "Title: what is it?" }).fill("ZZ leaving");
  await page.getByRole("link", { name: "All quotes" }).click();
  const dialog = page.getByRole("dialog", { name: "Leave without saving?" });
  await dialog.getByRole("button", { name: "Save and leave" }).click();
  await expect(page).toHaveURL(/\/quotes$/);
  await openQuote(page, quote);
  await expect(page.getByRole("textbox", { name: "Title: what is it?" })).toHaveValue("ZZ leaving");
});

test("deletes a draft that was never sent", async ({ page, request }) => {
  const quote = await newQuote(request, { quoteType: "partition" });
  await openQuote(page, quote);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete draft" }).click();
  await page
    .getByRole("dialog", { name: `Delete quote ${quote.reference}?` })
    .getByRole("button", { name: "Delete quote" })
    .click();
  await expect(page).toHaveURL(/\/quotes$/);
  await page.goto(`/quotes/${quote.quoteNo}`);
  await expect(page.getByText(`Quote ${quote.quoteNo} was not found`)).toBeVisible();
});
