import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  columnValues,
  newCustomer,
  newPriceBook,
  newQuote,
  openQuote,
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

test("lists quotes by tab and search and opens one", async ({ page, request }) => {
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

  await row.click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  await expect(page.getByRole("textbox", { name: "Title: what is it?" })).toHaveValue(title);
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

  const selling = page.getByRole("row", { name: /^Selling price/ });
  const before = await selling.textContent();
  await page.getByRole("textbox", { name: "Length" }).fill("20");
  await expect(selling).not.toHaveText(before ?? "");
  const longer = await selling.textContent();
  await page.getByRole("checkbox", { name: /^AOpack/ }).check();
  await expect(selling).not.toHaveText(longer ?? "");
  await expect(page.getByRole("row", { name: /^AOpack/ })).toBeVisible();

  // Quantity columns: add one, remove the first.
  expect(await columnValues(page)).toEqual(["500", "1,000", "2,500", "5,000"]);
  await page.getByRole("button", { name: "Column", exact: true }).click();
  await expect.poll(() => columnValues(page)).toEqual(["500", "1,000", "2,500", "5,000", "10,000"]);
  const priceHeader = (qty: string) =>
    page.getByRole("columnheader", { name: qty, exact: true }).first();
  await expect(priceHeader("10,000")).toBeVisible();
  await page.getByRole("button", { name: "Remove column 1 quantity" }).click();
  await expect.poll(() => columnValues(page)).toEqual(["1,000", "2,500", "5,000", "10,000"]);
  await expect(priceHeader("500")).toHaveCount(0);

  // 1,000 boxes of 20 × 9 × 13 is just under the book's 10 MSF break: add the quantity that reaches it.
  const add = page.getByRole("button", { name: /^Add [\d,]+$/ }).first();
  await expect(add).toBeVisible();
  const nearQty = (await add.textContent())?.replace("Add", "").trim() ?? "";
  await add.click();
  await expect.poll(() => columnValues(page)).toContain(nearQty);

  // A typed price overrides the column; the reset goes back to the calculated price.
  const price = page.getByRole("textbox", { name: "Your price per piece, 1,000" });
  await price.fill("3.5");
  await expect(page.getByRole("row", { name: /^Total \$\d/ })).toContainText("$3,500.00");
  await page.getByRole("button", { name: "Use the calculated price for 1,000" }).click();
  await expect(price).toHaveValue("");
  await expect(page.getByRole("row", { name: /^Total \$\d/ })).not.toContainText("$3,500.00");
  await price.fill("3.25");
  // The pinned price strip follows the quoted price without scrolling back to the table.
  await page.getByRole("textbox", { name: "Length" }).scrollIntoViewIfNeeded();
  const strip = page.getByRole("region", { name: "Price summary" });
  await expect(strip).toBeInViewport();
  await expect(strip).toContainText("1,000 boxes");
  await expect(strip).toContainText("$3.250");

  // Each break can have its own gross profit, chosen in the price table or the Margin card.
  const formGp = (label: string) =>
    page.getByRole("combobox", { name: `Gross profit, ${label}`, exact: true });
  await formGp("all breaks").selectOption("25");
  await expect(formGp("2,500")).toHaveValue("25");
  const gp2500 = page.getByRole("combobox", { name: "Price table gross profit, 2,500" });
  await gp2500.selectOption("40");
  await expect(formGp("2,500")).toHaveValue("40");
  await expect(formGp("5,000")).toHaveValue("25");
  await formGp("5,000").selectOption("35");
  await expect(page.getByRole("combobox", { name: "Price table gross profit, 5,000" })).toHaveValue(
    "35",
  );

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
  await expect(page.getByRole("textbox", { name: "Your price per piece, 1,000" })).toHaveValue(
    "3.25",
  );
  expect(await columnValues(page)).toEqual(["1,000", nearQty, "2,500", "5,000", "10,000"]);
  await expect(formGp("2,500")).toHaveValue("40");
  await expect(formGp("5,000")).toHaveValue("35");
  await expect(formGp("10,000")).toHaveValue("25");
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();

  // Discard puts every unsaved change back. Gross profit for all breaks clears each break's own.
  // A size may be typed as a fraction; it shows as a decimal after leaving the field.
  await page.getByRole("textbox", { name: "Length" }).fill("24 5/16");
  await page.getByRole("textbox", { name: "Length" }).blur();
  await expect(page.getByRole("textbox", { name: "Length" })).toHaveValue("24.3125");
  await formGp("all breaks").selectOption("30");
  await expect(formGp("2,500")).toHaveValue("30");
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("textbox", { name: "Length" })).toHaveValue("20");
  await expect(formGp("2,500")).toHaveValue("40");
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
});

test("a pad quote switches to its no-trim sheet alternative", async ({ page, request }) => {
  const book = await newPriceBook(request);
  booksToRetire.push(book.code);
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Pads/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  await page.getByRole("combobox", { name: "Supplier" }).selectOption({ label: book.option });

  const cutFrom = page.getByRole("group", { name: "Sheet to cut from" });
  await expect(cutFrom.getByRole("button", { name: "Stock sheet" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const alternative = page.getByRole("listitem").filter({ hasText: /no trim/ });
  await expect(alternative).toBeVisible();
  await alternative.getByRole("button", { name: "Use" }).click();
  await expect(cutFrom.getByRole("button", { name: "No-trim sheet" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The stock sheet is now the alternative.
  await expect(page.getByRole("listitem").filter({ hasText: /^Stock \d/ })).toBeVisible();

  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  await expect(cutFrom.getByRole("button", { name: "No-trim sheet" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("prices a partition and a custom quote", async ({ page }) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Partitions/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const selling = page.getByRole("row", { name: /^Selling price/ });
  await expect(selling).toContainText("$");
  const partition = await selling.textContent();
  await page.getByRole("textbox", { name: "Partition height" }).fill("20");
  await expect(selling).not.toHaveText(partition ?? "");

  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Custom \(free-form\)/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const total = page.getByRole("row", { name: /^Total \$\d/ });
  await expect(page.getByText("enter the sheet size, or type a $/sheet")).toBeVisible();
  const minimum = await total.textContent();
  await page.getByRole("textbox", { name: "$ per sheet" }).fill("2");
  await expect(total).not.toHaveText(minimum ?? "");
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
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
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
  await expect(page.getByText(`Copied from quote ${quote.reference}`)).toBeVisible();
});

test("the requirements page starts from the template and keeps what is typed", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, { quoteType: "partition" });
  await openQuote(page, quote);
  // The rail beside the quote opens on its comments; the requirements are the other tab.
  const requirements = page.getByRole("complementary", { name: "Comments and requirements" });
  await requirements.getByRole("tab", { name: "Requirements" }).click();
  await requirements.getByRole("button", { name: "Customer requirements template" }).click();
  await expect(requirements.getByRole("textbox", { name: "Heading 3" }).nth(1)).toHaveValue(
    "Product use",
  );
  await requirements.getByRole("textbox", { name: "Bulleted list" }).first().fill("ZZ buyer");
  await page
    .getByRole("textbox", { name: "Notes for the customer (on the quote)" })
    .fill("ZZ ships flat");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();

  await page.reload();
  await requirements.getByRole("tab", { name: "Requirements" }).click();
  await expect(requirements.getByRole("textbox", { name: "Bulleted list" }).first()).toHaveValue(
    "ZZ buyer",
  );
  await expect(
    page.getByRole("textbox", { name: "Notes for the customer (on the quote)" }),
  ).toHaveValue("ZZ ships flat");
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
  await dialog.getByRole("button", { name: "Stay" }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  await page.getByRole("link", { name: "All quotes" }).click();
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
