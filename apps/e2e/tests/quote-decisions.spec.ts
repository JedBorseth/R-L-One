import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { downloadPdf } from "./pdf-text.ts";
import {
  newCustomer,
  newQuote,
  openMore,
  openQuote,
  openQuoteTab,
  pickStatus,
  type QuoteRef,
  rpc,
} from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

/**
 * Quotes won before they are converted, multi-part quotes, and a quote's own terms and ordering
 * (docs/quoting.md). Made-up ZZ data only.
 */

/** A partition quote at one quantity, 500, for `price` each. */
async function pricedQuote(
  request: APIRequestContext,
  customerCode: string,
  title: string,
  price: number,
): Promise<QuoteRef> {
  const quote = await newQuote(request, { quoteType: "partition", customerCode, title });
  const { inputs } = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { ...inputs, columns: { mode: "qty", values: [500] } },
    priceOverrides: { "500": price },
  });
  return quote;
}

test("a quote marked won waits to be converted, with the sample asked for before there is an item", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await pricedQuote(request, customer.code, "ZZ won early", 2);
  await rpc(request, "sendQuote", { quoteNo: quote.quoteNo, method: "phone", recipients: [] });

  await openQuote(page, quote);
  await pickStatus(page, quote.reference, "Won");
  const won = page.getByRole("dialog", { name: `Mark quote ${quote.reference} won` });
  await won.getByLabel("Quantity").fill("500");
  await won.getByLabel("Their PO").fill("ZZ-PO-77");
  await won.getByLabel(/What they said yes to/).fill("ZZ 500 by the end of the month");
  await won.getByRole("button", { name: "Mark won" }).click();
  await expect(won).toHaveCount(0);
  await expect(page.getByText(/waiting to be converted to an item and order/)).toBeVisible();
  await expect(page.getByText("ZZ 500 by the end of the month").first()).toBeVisible();

  // Whoever makes the order starts from what they said.
  await page.getByRole("button", { name: "Convert to order" }).click();
  const convert = page.getByRole("dialog", {
    name: `Convert quote ${quote.reference} to an order`,
  });
  await expect(convert.getByRole("note", { name: "What they said yes to" })).toContainText(
    "ZZ 500 by the end of the month",
  );
  await expect(convert.getByRole("textbox", { name: "Customer PO" })).toHaveValue("ZZ-PO-77");
  await convert.getByRole("button", { name: "Cancel" }).click();
  await expect(convert).toHaveCount(0);

  const samples = await openQuoteTab(page, "Samples");
  await samples.getByRole("button", { name: "Ask for a sample" }).click();
  const ask = page.getByRole("dialog", { name: "New sample request" });
  await expect(ask).toContainText(`A sample of quote ${quote.reference}`);
  await ask.getByLabel("Quantity").fill("3");
  await ask.getByRole("button", { name: "Request sample" }).click();
  await expect(ask).toHaveCount(0);
  await expect(samples.getByRole("row").filter({ hasText: "Pending" })).toHaveCount(1);

  const row = page.getByRole("row").filter({ hasText: quote.reference });
  await page.goto(`/quotes?tab=convert&search=${customer.code}`);
  await expect(row).toBeVisible({ timeout: 30_000 });

  const { specNo } = await rpc<{ specNo: string }>(request, "convertQuote", {
    quoteNo: quote.quoteNo,
  });
  await page.reload();
  await expect(page.getByRole("tab", { name: /^To convert/ })).toBeVisible({ timeout: 30_000 });
  await expect(row).toHaveCount(0);
  await openQuote(page, quote);
  await expect(await openQuoteTab(page, "Samples")).toContainText(specNo);
});

test("quotes two items as one multi-part quote, priced as a set", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const lid = await pricedQuote(request, customer.code, "ZZ lid", 0.5);
  const box = await pricedQuote(request, customer.code, "ZZ box", 2);

  await openQuote(page, box);
  const parts = await openQuoteTab(page, "Parts");
  await parts.getByRole("button", { name: "Make it a multi-part quote" }).click();
  await parts.getByRole("combobox", { name: "Add a part" }).click();
  await page.getByRole("option", { name: new RegExp(`^${lid.reference}`) }).click();
  await expect(parts.getByRole("list", { name: "Parts" }).getByRole("listitem")).toHaveCount(2);
  await parts.getByRole("button", { name: "One price for the set" }).click();
  const prices = parts.getByRole("region", { name: "Prices of the parts" });
  await expect(prices).toContainText("500 sets");
  await expect(prices).toContainText("$2.50");

  // Both are on the copy of either, and going out takes both.
  await page.goto(`/quotes/${lid.quoteNo}/print`);
  const { text } = await downloadPdf(page);
  expect(text).toContain("ZZ box");
  expect(text).toContain("ZZ lid");
  expect(text).toContain("500 sets");
  await rpc(request, "sendQuote", { quoteNo: box.quoteNo, method: "phone", recipients: [] });
  await openQuote(page, lid);
  await expect(await openQuoteTab(page, "Parts")).toContainText(
    "A part has gone to the customer, so the parts stay as they have them",
  );
});

test("keeps every change to the parts, made while the one before is still saving", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const lid = await pricedQuote(request, customer.code, "ZZ slow lid", 0.5);
  const box = await pricedQuote(request, customer.code, "ZZ slow box", 2);
  await rpc(request, "saveQuoteSet", {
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
  await parts.getByRole("combobox", { name: "Add a part" }).click();
  await page.getByRole("option", { name: new RegExp(`^${lid.reference}`) }).click();
  await parts.getByLabel(/What the set is called/).fill("ZZ slow kit");
  await parts.getByLabel("In one set, part A").fill("3");
  await parts.getByRole("button", { name: "One price for the set" }).click();
  await expect(parts.getByRole("list", { name: "Parts" }).getByRole("listitem")).toHaveCount(2);
  await expect(parts.getByText(/^Adding/)).toHaveCount(0, { timeout: 15_000 });
  await expect(parts.getByLabel("In one set, part A")).toHaveValue("3");
  expect(saves).toBeGreaterThan(1);

  await expect
    .poll(async () => {
      const { set } = await rpc<{
        set: { name: string; priceBy: string; parts: ReadonlyArray<{ perSet: number }> };
      }>(request, "getQuote", { quoteNo: box.quoteNo });
      return [set.name, set.priceBy, ...set.parts.map((p) => p.perSet)];
    })
    .toEqual(["ZZ slow kit", "set", 3, 1]);
});

test("a quote keeps terms of its own, and says the item's minimum and lead time", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await pricedQuote(request, customer.code, "ZZ own terms", 2);
  await openQuote(page, quote);
  const copy = await openMore(page, "Customer's copy");
  await copy.getByRole("textbox", { name: "Minimum order" }).fill("250");
  await copy.getByRole("textbox", { name: "Lead time" }).fill("10");
  await copy.getByRole("button", { name: "Change the terms for this quote" }).click();
  await copy
    .getByRole("textbox", { name: "Terms on this quote only" })
    .fill("ZZ made-up terms for one quote.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`Quote ${quote.reference} saved`)).toBeVisible();
  await rpc(request, "sendQuote", { quoteNo: quote.quoteNo, method: "phone", recipients: [] });

  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const { text } = await downloadPdf(page);
  expect(text).toContain("ZZ made-up terms for one quote.");
  expect(text).toContain("Minimum order 250");
  expect(text).toContain("Lead time 10 working days");
  await openQuote(page, quote);
  await expect(await openMore(page, "Customer's copy")).toContainText(/changed for this quote/);
});
