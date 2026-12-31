import { expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import {
  breakQuantities,
  marginOf,
  newCustomer,
  newQuote,
  openMore,
  openQuote,
  openQuoteTab,
  priceOf,
  pricePanel,
  priceRow,
  rpc,
  sendButton,
  sendTick,
} from "./quotes-helpers.ts";

/**
 * The quote page's layout (docs/quoting.md, "Web"): quantities and prices beside the inputs,
 * margin and price as two ways to set the same thing, which quantities are sent, and the tabs.
 * Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

/** "$1.379" → 1.379, "40.0%" → 40. */
const numberIn = (text: string) => Number(text.replace(/[$,%\s]/g, ""));

test("a typed margin sets the price, and a typed price sets the margin", async ({
  page,
  request,
}) => {
  // Partitions price without a board price book.
  const quote = await newQuote(request, { quoteType: "partition", title: "ZZ margins" });
  await openQuote(page, quote);
  const price = priceOf(page, "1,000");
  const margin = marginOf(page, "1,000");
  const row = priceRow(page, "1,000");
  // The cost, to 3 decimals, with what the quantity earns an hour under it.
  const costCell = row.getByRole("cell").nth(2);
  await expect(costCell).toHaveText(/^\$[\d,]+\.\d{3}\$[\d,]+\.\d{2}\/h$/);
  const cost = numberIn(/^\$[\d,]+\.\d{3}/.exec((await costCell.textContent()) ?? "")?.[0] ?? "");
  expect(cost).toBeGreaterThan(0);

  // Margin → price: cost ÷ (1 − margin), to a tenth of a cent. Only this quantity moves.
  const other = await priceOf(page, "2,500").inputValue();
  await margin.fill("50");
  const atHalf = Math.round((cost / 0.5) * 1000) / 1000;
  await expect.poll(async () => numberIn(await price.inputValue())).toBeCloseTo(atHalf, 2);
  await expect(priceOf(page, "2,500")).toHaveValue(other);

  // Price → margin: the real one, with the calculated price and a way back to it.
  const calculated = await price.inputValue();
  const typed = Math.round(cost * 4 * 100) / 100;
  await price.fill(String(typed));
  await price.blur();
  await expect
    .poll(async () => numberIn(await margin.inputValue()))
    .toBeCloseTo(((typed - cost) / typed) * 100, 0);
  await expect(row).toContainText(`calc ${calculated}`);

  // A typed margin takes the typed price back.
  await margin.fill("45");
  await margin.blur();
  await expect(margin).toHaveValue("45.0%");
  await expect(row).not.toContainText("calc");

  // Enter goes down the column, as in a spreadsheet.
  await margin.focus();
  await margin.press("Enter");
  await expect(marginOf(page, "2,500")).toBeFocused();

  // A quantity keeps its margin when it is changed.
  const first = pricePanel(page).getByRole("textbox", { name: "Quantity 1" });
  await first.fill("1500");
  await expect(marginOf(page, "1,500")).toHaveValue("45.0%");

  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  await expect(marginOf(page, "1,500")).toHaveValue("45.0%");
  expect(await breakQuantities(page)).toEqual(["1,500", "2,500", "5,000", "10,000"]);
});

test("a US$ customer's prices fit beside the quote, and total as the order will", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  await rpc(request, "updateCustomer", { code: customer.code, currencyCode: "USD" });
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openQuote(page, quote);

  // Two boxes a price: the US$ one to 3 decimals, and its total is that times the quantity.
  const usd = pricePanel(page).getByRole("textbox", { name: "Price each, 2,500, in US$" });
  await expect(usd).toHaveValue(/^\d+\.\d{2,3}$/);
  const total = (Number(await usd.inputValue()) * 2500).toLocaleString("en-CA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  await expect(priceRow(page, "2,500")).toContainText(`$${total} USD`);
  const overflow = await pricePanel(page)
    .getByRole("table")
    .evaluate((table) => table.scrollWidth - (table.parentElement?.clientWidth ?? 0));
  expect(overflow).toBeLessThanOrEqual(0);
});

test("only the quantities ticked are sent; converting still offers them all", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ send some",
  });
  await openQuote(page, quote);
  await expect(sendButton(page)).toHaveText("Send 4 prices");
  for (const q of ["2,500", "5,000", "10,000"]) await sendTick(page, q).uncheck();
  await expect(sendButton(page)).toHaveText("Send 1 price");
  await sendTick(page, "1,000").uncheck();
  await expect(page.getByRole("button", { name: "Send 0 prices" })).toBeDisabled();
  await sendTick(page, "1,000").check();
  await sendTick(page, "2,500").check();

  // Sending saves the ticks first. The box says what goes and what stays.
  await sendButton(page).click();
  const send = page.getByRole("dialog", { name: `Send quote ${quote.reference}` });
  await expect(
    send.getByRole("list", { name: "Prices going out" }).getByRole("listitem"),
  ).toHaveText([/^1,000 at \$/, /^2,500 at \$/]);
  await expect(send).toContainText("Not sent: 5,000, 10,000");
  await send.getByRole("textbox", { name: "Sent to" }).fill("zz.buyer@example.com");
  await send.getByRole("button", { name: "Mark sent" }).click();
  await expect(send).toHaveCount(0);

  await openQuoteTab(page, "History");
  const log = page.getByRole("list", { name: "Sent log" });
  await expect(log).toContainText("1,000 @");
  await expect(log).toContainText("2,500 @");
  await expect(log).not.toContainText("5,000 @");

  await openQuote(page, quote);
  await expect(sendTick(page, "5,000")).not.toBeChecked();
  await expect(sendTick(page, "5,000")).toBeDisabled();
  await page.getByRole("button", { name: "Convert to order" }).click();
  const convert = page.getByRole("dialog", {
    name: `Convert quote ${quote.reference} to an order`,
  });
  await expect(convert.getByRole("button", { name: /^10,000 @/ })).toBeVisible();
  await convert.getByRole("button", { name: "Change", exact: true }).click();
  await expect(convert.getByRole("checkbox", { name: /^1,000 @/ })).toBeVisible();
  await expect(convert.getByRole("checkbox", { name: /^10,000 @/ })).toBeVisible();
});

test("moving between tabs keeps unsaved changes, and leaving still asks", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, { quoteType: "partition", title: "ZZ tabs" });
  await openQuote(page, quote);
  await page.getByRole("textbox", { name: "Partition height" }).fill("20");
  await priceOf(page, "1,000").fill("9.5");
  const unsaved = page.getByText("Unsaved changes");
  await expect(unsaved).toBeVisible();

  for (const tab of [
    "Board and costing",
    "Documents",
    "Customer requirements",
    "Comments",
    "History",
  ] as const) {
    await openQuoteTab(page, tab);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(unsaved).toBeVisible();
  }
  await expect(page).toHaveURL(/tab=history/);
  await openQuoteTab(page, "Quote");
  await expect(page.getByRole("textbox", { name: "Partition height" })).toHaveValue("20");
  await expect(priceOf(page, "1,000")).toHaveValue("$9.500");

  await openQuoteTab(page, "Board and costing");
  await page.getByRole("link", { name: "All quotes" }).click();
  const leave = page.getByRole("dialog", { name: "Leave without saving?" });
  await leave.getByRole("button", { name: "Stay" }).click();
  await expect(unsaved).toBeVisible();
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
});

test("every quote type has the same extras", async ({ page, request }) => {
  // One priced as a box is, one with a form of its own, and the one that is all typed costs.
  for (const quoteType of ["pad", "partition", "kitting"]) {
    const quote = await newQuote(request, { quoteType, title: `ZZ extras ${quoteType}` });
    await openQuote(page, quote);
    const extras = page.getByRole("region", { name: "Extras" });
    await expect(extras.getByRole("checkbox")).toHaveCount(2);
    await extras.getByRole("checkbox", { name: "Handholes" }).check();
    await extras.getByRole("checkbox", { name: "Count & band" }).check();
    await extras.getByRole("button", { name: "Add an extra" }).click();
    await expect(page.getByRole("menuitem")).toHaveText([
      "Outside work",
      "Bought-in part",
      "Hot-melt glue",
      "Tape",
      "Ink",
      "Printed label",
    ]);
    await page.getByRole("menuitem", { name: "Tape" }).click();
    await extras.getByRole("textbox", { name: "Tape cost" }).fill("0.1");
    await page.getByRole("button", { name: /^Save/ }).click();
    await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
    await page.reload();
    await expect(extras.getByRole("checkbox", { name: "Handholes" })).toBeChecked();
    await expect(extras.getByRole("checkbox", { name: "Count & band" })).toBeChecked();
    await expect(extras.getByRole("textbox", { name: "Tape cost" })).toHaveValue("0.1");
  }
});

test("a slotted box quote fits a 1440 × 900 screen in compact view", async ({
  browser,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "slotted",
    customerCode: customer.code,
    title: "ZZ fits",
  });
  // A user of this test's own: compact view is kept with them.
  const page = await pageAs(browser, ["admin", "estimating"]);
  try {
    await rpc(page.request, "setCompactView", { compact: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openQuote(page, quote);
    await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
    await expect(priceOf(page, "1,000")).toBeVisible();
    const last = page.locator('[data-slot="quote-section"]').last();
    await expect(last).toContainText("Customer's copy");
    await expect(last).toBeInViewport({ ratio: 1 });
    const bottom = await last.evaluate((el) => el.getBoundingClientRect().bottom);
    // The More buttons sit on one row: another would push this off the screen.
    const buttons = last.getByRole("button");
    const tops = await buttons.evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().top),
    );
    expect(new Set(tops).size, "the More buttons are on one row").toBe(1);
    expect(bottom).toBeLessThanOrEqual(900);
    await expect(pricePanel(page)).toBeInViewport({ ratio: 1 });

    // What most quotes leave alone opens under it.
    const shipping = await openMore(page, "Pallets and freight");
    await expect(shipping.getByRole("textbox", { name: "Truck freight" })).toBeVisible();
    await expect(shipping.getByRole("region", { name: "Pallet and truck" })).toBeVisible();
  } finally {
    await page.context().close();
  }
});

test("on a phone the prices stay pinned under the header and nothing scrolls sideways", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, { quoteType: "partition", title: "ZZ phone" });
  await page.setViewportSize({ width: 390, height: 844 });
  await openQuote(page, quote);
  const strip = page.getByRole("region", { name: "Price summary" });
  await page.getByRole("button", { name: /^Notes/ }).scrollIntoViewIfNeeded();
  await expect(strip).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // Pressing a price goes to where it is set.
  await strip.getByRole("button").first().click();
  await expect(priceOf(page, "1,000")).toBeInViewport();
});
