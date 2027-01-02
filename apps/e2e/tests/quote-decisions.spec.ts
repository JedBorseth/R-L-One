import { expect, type Rpc, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import {
  newCustomer,
  newQuote,
  openMore,
  openQuote,
  openQuoteTab,
  pickStatus,
  type QuoteRef,
  typeIn,
} from "./quotes-helpers.ts";
import { choose, contains, fillIn, openDialog, press, rowWith, says } from "./screen.ts";

test.describe.configure({ timeout: 90_000 });

/**
 * Quotes won before they are converted, multi-part quotes, and a quote's own terms and ordering
 * (docs/quoting.md). Made-up ZZ data only.
 */

/** A partition quote at one quantity, 500, for `price` each. */
async function pricedQuote(
  rpc: Rpc,
  customerCode: string,
  title: string,
  price: number,
): Promise<QuoteRef> {
  const quote = await newQuote(rpc, { quoteType: "partition", customerCode, title });
  const { inputs } = await rpc.getQuote({ quoteNo: quote.quoteNo });
  await rpc.saveQuote({
    quoteNo: quote.quoteNo,
    inputs: { ...inputs, columns: { mode: "qty", values: [500] } },
    priceOverrides: { "500": price },
  });
  return quote;
}

test("a quote marked won waits to be converted, with the sample asked for before there is an item", async ({
  page,
  rpc,
}) => {
  const customer = await newCustomer(rpc);
  const quote = await pricedQuote(rpc, customer.code, "ZZ won early", 2);
  await rpc.sendQuote({ quoteNo: quote.quoteNo, method: "phone", recipients: [] });

  await openQuote(page, quote);
  await pickStatus(page, quote.reference, "Won");
  const won = page.getByRole("dialog", { name: `Mark quote ${quote.reference} won` });
  await fillIn(won, { Quantity: "500", "Their PO": "ZZ-PO-77" });
  await won.getByLabel(/What they said yes to/).fill("ZZ 500 by the end of the month");
  await press(won, "Mark won");
  await expect(won).toHaveCount(0);
  await expect(page.getByText(/waiting to be converted to an item and order/)).toBeVisible();
  await expect(page.getByText("ZZ 500 by the end of the month").first()).toBeVisible();

  // Whoever makes the order starts from what they said.
  const convert = await openDialog(
    page,
    "Convert to order",
    `Convert quote ${quote.reference} to an order`,
  );
  await says(
    convert.getByRole("note", { name: "What they said yes to" }),
    "ZZ 500 by the end of the month",
  );
  await expect(convert.getByRole("textbox", { name: "Customer PO" })).toHaveValue("ZZ-PO-77");
  await press(convert, "Cancel");
  await expect(convert).toHaveCount(0);

  const samples = await openQuoteTab(page, "Samples");
  const ask = await openDialog(samples, "Ask for a sample", "New sample request");
  await expect(ask).toContainText(`A sample of quote ${quote.reference}`);
  await ask.getByLabel("Quantity").fill("3");
  await press(ask, "Request sample");
  await expect(ask).toHaveCount(0);
  await expect(rowWith(samples, "Pending")).toHaveCount(1);

  const row = rowWith(page, quote.reference);
  await page.goto(`/quotes?tab=convert&q=${customer.code}`);
  await expect(row).toBeVisible();

  const { specNo } = await rpc.convertQuote({ quoteNo: quote.quoteNo });
  await page.reload();
  await expect(page.getByRole("tab", { name: /^To convert/ })).toBeVisible();
  await expect(row).toHaveCount(0);
  await openQuote(page, quote);
  await expect(await openQuoteTab(page, "Samples")).toContainText(specNo);
});

test("quotes two items as one multi-part quote, priced as a set", async ({ page, rpc }) => {
  const customer = await newCustomer(rpc);
  const lid = await pricedQuote(rpc, customer.code, "ZZ lid", 0.5);
  const box = await pricedQuote(rpc, customer.code, "ZZ box", 2);

  await openQuote(page, box);
  const parts = await openQuoteTab(page, "Parts");
  await press(parts, "Make it a multi-part quote");
  await choose(parts, "Add a part", new RegExp(`^${lid.reference}`));
  await expect(parts.getByRole("list", { name: "Parts" }).getByRole("listitem")).toHaveCount(2);
  await press(parts, "One price for the set");
  const prices = parts.getByRole("region", { name: "Prices of the parts" });
  await says(prices, "500 sets", "$2.50");

  // Both are on the copy of either, and going out takes both.
  await page.goto(`/quotes/${lid.quoteNo}/print`);
  const { text } = await downloadPdf(page);
  contains(text, "ZZ box", "ZZ lid", "500 sets");
  await rpc.sendQuote({ quoteNo: box.quoteNo, method: "phone", recipients: [] });
  await openQuote(page, lid);
  await expect(await openQuoteTab(page, "Parts")).toContainText(
    "A part has gone to the customer, so the parts stay as they have them",
  );
});

test("keeps every change to the parts, made while the one before is still saving", async ({
  page,
  rpc,
}) => {
  const customer = await newCustomer(rpc);
  const lid = await pricedQuote(rpc, customer.code, "ZZ slow lid", 0.5);
  const box = await pricedQuote(rpc, customer.code, "ZZ slow box", 2);
  await rpc.saveQuoteSet({
    name: "",
    priceBy: "part",
    parts: [{ quoteNo: box.quoteNo, perSet: 1, includedIn: null }],
  });
  await openQuote(page, box);
  const parts = await openQuoteTab(page, "Parts");
  // Each save takes a while, as on a slow line.
  let saves = 0;
  await page.route(/\/rpc/, async (route) => {
    if (route.request().postData()?.includes('"saveQuoteSet"')) {
      saves += 1;
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
    await route.continue();
  });
  await choose(parts, "Add a part", new RegExp(`^${lid.reference}`));
  await parts.getByLabel(/What the set is called/).fill("ZZ slow kit");
  await parts.getByLabel("In one set, part A").fill("3");
  await press(parts, "One price for the set");
  await expect(parts.getByRole("list", { name: "Parts" }).getByRole("listitem")).toHaveCount(2);
  await expect(parts.getByText(/^Adding/)).toHaveCount(0);
  await expect(parts.getByLabel("In one set, part A")).toHaveValue("3");
  expect(saves).toBeGreaterThan(1);

  await expect
    .poll(async () => {
      const { set } = await rpc.getQuote({ quoteNo: box.quoteNo });
      return [set!.name, set!.priceBy, ...set!.parts.map((p) => p.perSet)];
    })
    .toEqual(["ZZ slow kit", "set", 3, 1]);
});

test("a quote keeps terms of its own, and says the item's minimum and lead time", async ({
  page,
  rpc,
}) => {
  const customer = await newCustomer(rpc);
  const quote = await pricedQuote(rpc, customer.code, "ZZ own terms", 2);
  await openQuote(page, quote);
  const copy = await openMore(page, "Customer's copy");
  await typeIn(copy, { "Minimum order": "250", "Lead time": "10" });
  await press(copy, "Change the terms for this quote");
  await copy
    .getByRole("textbox", { name: "Terms on this quote only" })
    .fill("ZZ made-up terms for one quote.");
  await press(page, "Save");
  await expect(page.getByText(`Quote ${quote.reference} saved`)).toBeVisible();
  await rpc.sendQuote({ quoteNo: quote.quoteNo, method: "phone", recipients: [] });

  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const { text } = await downloadPdf(page);
  contains(
    text,
    "ZZ made-up terms for one quote.",
    "Minimum order 250",
    "Lead time 10 working days",
  );
  await openQuote(page, quote);
  await expect(await openMore(page, "Customer's copy")).toContainText(/changed for this quote/);
});
