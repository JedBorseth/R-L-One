import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  newCustomer,
  newQuote,
  openQuote,
  priceOf,
  pricePanel,
  priceRow,
  rpc,
} from "./quotes-helpers.ts";

/**
 * Typing into the boxes of a quote as its staff do, a key at a time (docs/quoting.md, "Web"): a
 * US$ price on a US$ customer's quote, large quantities, a kit's lines, and what the quote says
 * of a die nobody priced and a customer with no delivery address. Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

test("a US$ price is typed in its own box, and Tab and Enter go on from it", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  await rpc(request, "updateCustomer", { code: customer.code, currencyCode: "USD" });
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  await openQuote(page, quote);
  const usdOf = (quantity: string) =>
    pricePanel(page).getByRole("textbox", { name: `Price each, ${quantity}, in US$`, exact: true });
  const cad = priceOf(page, "1,000");
  const usd = usdOf("1,000");

  // Both to 3 decimals, as the total and the customer's copy have them.
  await expect(cad).toHaveValue(/^\d+\.\d{3}$/);
  await expect(usd).toHaveValue(/^\d+\.\d{3}$/);

  // The US$ box keeps the cursor, and what is typed there is US dollars.
  await usd.click();
  await expect(usd).toBeFocused();
  await page.keyboard.type("2.5", { delay: 40 });
  await expect(usd).toBeFocused();
  await expect(usd).toHaveValue("2.5");
  const kept = Number(await cad.inputValue());
  expect(kept).toBeGreaterThan(2.5);
  await usd.blur();
  await expect(usd).toHaveValue("2.500");

  // Escape puts back the price the box had when it was entered.
  await usd.click();
  await page.keyboard.type("99", { delay: 40 });
  await page.keyboard.press("Escape");
  await expect(usd).toHaveValue("2.500");
  expect(Number(await cad.inputValue())).toBe(kept);

  // Tab goes along the row, through both boxes and out; Enter goes down the US$ column.
  await priceOf(page, "2,500").click();
  await page.keyboard.press("Tab");
  await expect(usdOf("2,500")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Remove 2,500" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(usdOf("2,500")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(usdOf("5,000")).toBeFocused();

  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  await expect(usd).toHaveValue("2.500");
  await expect(cad).toHaveValue(kept.toFixed(3));
});

test("a price typed before the customer has loaded keeps its box", async ({ page, request }) => {
  const customer = await newCustomer(request);
  await rpc(request, "updateCustomer", { code: customer.code, currencyCode: "USD" });
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  let arrive = () => {};
  const typed = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  let held = 0;
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (route.request().postData()?.includes('"getCustomer"')) {
      held += 1;
      await typed;
    }
    await route.continue();
  });
  await openQuote(page, quote);
  // Both boxes are there, though the customer is not.
  const usd = pricePanel(page).getByRole("textbox", { name: "Price each, 1,000, in US$" });
  await usd.click();
  await page.keyboard.type("2.", { delay: 40 });
  expect(held).toBeGreaterThan(0);
  const answered = page.waitForResponse((r) =>
    Boolean(r.request().postData()?.includes('"getCustomer"')),
  );
  arrive();
  await answered;
  await expect(usd).toBeFocused();
  await page.keyboard.type("75", { delay: 40 });
  await expect(usd).toHaveValue("2.75");
  await usd.blur();
  await expect(usd).toHaveValue("2.750");
});

test("Escape leaves a price that was calculated calculated", async ({ page, request }) => {
  const quote = await newQuote(request, { quoteType: "partition", title: "ZZ escape" });
  await openQuote(page, quote);
  const price = priceOf(page, "1,000");
  const was = await price.inputValue();
  await price.click();
  await page.keyboard.type("99", { delay: 40 });
  await expect(priceRow(page, "1,000")).toContainText("calc ");
  await page.keyboard.press("Escape");
  await price.blur();
  await expect(price).toHaveValue(was);
  await expect(priceRow(page, "1,000")).not.toContainText("calc ");
});

test("a quantity in the millions and a typed US$ price fit without scrolling sideways", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  await rpc(request, "updateCustomer", { code: customer.code, currencyCode: "USD" });
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  await openQuote(page, quote);
  await priceOf(page, "2,500").fill("1.5");
  const quantity = pricePanel(page).getByRole("textbox", { name: "Quantity 4", exact: true });
  await quantity.fill("1600000");
  await quantity.blur();
  await expect(quantity).toHaveValue("1,600,000");
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => quantity.evaluate((box) => box.scrollWidth - box.clientWidth))
      .toBeLessThanOrEqual(0);
    await expect
      .poll(() =>
        pricePanel(page)
          .getByRole("table")
          .evaluate((table) => table.scrollWidth - (table.parentElement?.clientWidth ?? 0)),
      )
      .toBeLessThanOrEqual(0);
  }
});

test("says when nothing says what the die costs, and when there is no delivery address", async ({
  page,
  request,
}) => {
  const unsaid = /^Die cut, and nothing says what the die costs/;
  const customer = await newCustomer(request);
  const box = await newQuote(request, { quoteType: "diecut", customerCode: customer.code });
  await openQuote(page, box);
  await expect(pricePanel(page).getByText(unsaid)).toBeVisible();
  const shipTo = page.getByRole("combobox", { name: "Ship to" });
  await expect(shipTo).toContainText("No default delivery address");
  await shipTo.click();
  await expect(page.getByRole("option", { name: /^No default delivery address/ })).toContainText(
    "ships to the customer's own address",
  );
  await page.keyboard.press("Escape");
  // A number names a die they have.
  await page.getByRole("combobox", { name: "Die number", exact: true }).fill("ZZ-D1");
  await expect(pricePanel(page).getByText(unsaid)).toHaveCount(0);

  const partition = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
  });
  await openQuote(page, partition);
  await page.getByRole("button", { name: "Convert to order" }).click();
  await expect(page.getByRole("note", { name: "Check before converting" })).toContainText(
    "nothing says what the die costs",
  );
});

test("a bought-in part added to a kit is typed straight away", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "kitting", customerCode: customer.code });
  await openQuote(page, quote);
  await page.getByRole("button", { name: "+ Add bought-in part" }).click();
  const search = page.getByPlaceholder("Search part no. or description…");
  await expect(search).toBeFocused();
  await page.keyboard.type("ZZ foam end cap", { delay: 20 });
  await expect(search).toHaveValue("ZZ foam end cap");
  await page.keyboard.press("Escape");
  await expect(page.getByText(/^Bought-in part \d+$/)).toHaveCount(1);

  await page.getByRole("button", { name: "+ Add item" }).click();
  await expect(page.getByRole("textbox", { name: "Kit item 2" })).toBeFocused();
});
