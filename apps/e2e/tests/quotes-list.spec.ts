import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import {
  acquireQuotingSettingsLock,
  newCustomer,
  newQuote,
  openQuote,
  pickStatus,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

/**
 * The quotes list: each quote shows the price at its smallest quantity, + opens the others under
 * it, a low margin at any quantity is flagged, and search, sort and Export CSV run on the server
 * over every quote. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });
// Each makes its own quotes first, and priced ones take three calls each.
test.describe.configure({ timeout: 60_000 });

interface SavedQuote {
  readonly quoteNo: number;
  readonly reference: string;
  readonly inputs: Record<string, unknown>;
  readonly breaks: ReadonlyArray<{ readonly quantity: number; readonly unitCost: number }>;
}

/** A quote priced at each quantity for the margin given (by hand, so the figures are known). */
async function pricedQuote(
  request: APIRequestContext,
  input: { readonly customerCode: string; readonly title: string },
  margins: Readonly<Record<string, number>>,
) {
  const { quoteNo } = await newQuote(request, { quoteType: "partition", ...input });
  const draft = await rpc<SavedQuote>(request, "getQuote", { quoteNo });
  const costed = await rpc<SavedQuote>(request, "saveQuote", {
    quoteNo,
    inputs: {
      ...draft.inputs,
      columns: { mode: "qty", values: Object.keys(margins).map(Number) },
    },
  });
  return rpc<SavedQuote>(request, "saveQuote", {
    quoteNo,
    priceOverrides: Object.fromEntries(
      costed.breaks.map((b) => [
        String(b.quantity),
        b.unitCost / (1 - (margins[String(b.quantity)] ?? 0) / 100),
      ]),
    ),
  });
}

const rowOf = (page: Page, reference: string) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name: reference }) });
const subRows = (page: Page) => page.locator("tr[data-sub-row]");
const count = (page: Page) => page.getByTestId("list-count");

test("+ opens a quote's other prices under the same columns, without opening the quote", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const tag = `ZZ open ${testCode()}`;
  const many = await pricedQuote(
    request,
    { customerCode: customer.code, title: `${tag} many` },
    { 500: 40, 1500: 35, 4000: 30 },
  );
  const one = await pricedQuote(
    request,
    { customerCode: customer.code, title: `${tag} one` },
    { 750: 40 },
  );

  await page.goto(`/quotes?q=${encodeURIComponent(tag)}`);
  const row = rowOf(page, many.reference);
  await expect(row).toContainText("3 prices", { timeout: 30_000 });
  const cellUnder = async (heading: string, of: ReturnType<Page["locator"]>) => {
    const headings = await page.getByRole("columnheader").allTextContents();
    return of.getByRole("cell").nth(headings.indexOf(heading));
  };
  // Closed: the price at the smallest quantity, read across.
  await expect(await cellUnder("Min qty", row)).toHaveText("500");
  await expect(await cellUnder("Margin", row)).toHaveText(/^(39\.9|40\.0|40\.1)%$/);
  // A quote with one price has nothing to open.
  await expect(rowOf(page, one.reference).getByRole("button", { name: /^All prices/ })).toHaveCount(
    0,
  );
  await expect(rowOf(page, one.reference)).not.toContainText("prices");

  const plus = row.getByRole("button", { name: `All prices for ${many.reference}` });
  await expect(plus).toHaveAttribute("aria-expanded", "false");
  await plus.click();
  await expect(plus).toHaveAttribute("aria-expanded", "true");
  await expect(subRows(page)).toHaveCount(2);
  await expect(await cellUnder("Min qty", subRows(page).nth(0))).toHaveText("1,500");
  await expect(await cellUnder("Min qty", subRows(page).nth(1))).toHaveText("4,000");
  await expect(await cellUnder("Margin", subRows(page).nth(1))).toHaveText(
    /^(29\.9|30\.0|30\.1)%$/,
  );
  await expect(await cellUnder("Unit price", subRows(page).nth(1))).toHaveText(/^\$\d+\.\d+$/);
  await expect(await cellUnder("Total", subRows(page).nth(1))).toHaveText(/^\$[\d,]+\.\d\d$/);
  await expect(page).toHaveURL(/\/quotes\?/);

  // From the keyboard too, and neither key opens the quote.
  await plus.focus();
  await page.keyboard.press("Enter");
  await expect(plus).toHaveAttribute("aria-expanded", "false");
  await expect(subRows(page)).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(subRows(page)).toHaveCount(2);
  await expect(page).toHaveURL(/\/quotes\?/);

  // Anywhere else on the row still opens it.
  await row.getByText(customer.name).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${many.quoteNo}$`));
});

test("Show all prices opens every quote, and Back returns to them open", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const tag = `ZZ all ${testCode()}`;
  const make = (name: string, margins: Record<string, number>) =>
    pricedQuote(request, { customerCode: customer.code, title: `${tag} ${name}` }, margins);
  const a = await make("a", { 500: 40, 1000: 35 });
  await make("b", { 500: 40, 1000: 35, 2000: 30 });

  await page.goto(`/quotes?q=${encodeURIComponent(tag)}`);
  await expect(count(page)).toHaveText("2 quotes", { timeout: 30_000 });
  await page.getByRole("button", { name: "Show all prices" }).click();
  await expect(subRows(page)).toHaveCount(3);
  // One can be closed on its own while the rest stay open.
  await page.getByRole("button", { name: `All prices for ${a.reference}` }).click();
  await expect(subRows(page)).toHaveCount(2);

  await page.reload();
  await expect(subRows(page)).toHaveCount(3, { timeout: 30_000 });
  await rowOf(page, a.reference).getByText(customer.name).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${a.quoteNo}$`));
  await page.goBack();
  await expect(subRows(page)).toHaveCount(3);
  await page.getByRole("button", { name: "Hide all prices" }).click();
  await expect(subRows(page)).toHaveCount(0);
});

test.describe("low margins", () => {
  // The minimum margin is a shared setting: hold the settings lock and put it back afterwards.
  let release: (() => void) | undefined;
  let before: Record<string, unknown> | undefined;

  test.afterEach(async ({ request }) => {
    try {
      if (before) await rpc(request, "updateQuotingSettings", { settings: { approval: before } });
    } finally {
      before = undefined;
      release?.();
      release = undefined;
    }
  });

  test("a margin under the minimum at any quantity is flagged on the closed row", async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(120_000);
    release = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
    const setup = await rpc<{ settings: { approval: Record<string, unknown> } }>(
      request,
      "getQuotingSetup",
      null,
    );
    before = setup.settings.approval;
    await rpc(request, "updateQuotingSettings", {
      settings: { approval: { ...before, minMarginPct: 25 } },
    });
    const customer = await newCustomer(request);
    const tag = `ZZ weak ${testCode()}`;
    const weak = await pricedQuote(
      request,
      { customerCode: customer.code, title: `${tag} weak` },
      { 500: 40, 2000: 30, 10000: 20 },
    );
    const sound = await pricedQuote(
      request,
      { customerCode: customer.code, title: `${tag} sound` },
      { 500: 40, 2000: 30 },
    );

    await page.goto(`/quotes?q=${encodeURIComponent(tag)}`);
    const row = rowOf(page, weak.reference);
    await expect(row).toContainText("Low margin at 10,000", { timeout: 30_000 });
    await expect(rowOf(page, sound.reference)).not.toContainText("Low margin");
    // Opened, the price itself is there to see.
    await row.getByRole("button", { name: `All prices for ${weak.reference}` }).click();
    await expect(row).not.toContainText("Low margin");
    await expect(subRows(page).last()).toContainText("20.0%");

    // Read-only staff don't see margins: no column, no flag, but the quantities all the same.
    const blind = await pageAs(browser, ["readonly"]);
    try {
      await blind.goto(`/quotes?q=${encodeURIComponent(tag)}&prices=all&sort=-margin`);
      await expect(subRows(blind)).toHaveCount(3, { timeout: 30_000 });
      await expect(blind.getByRole("columnheader", { name: "Min qty" })).toBeVisible();
      await expect(blind.getByRole("columnheader", { name: "Margin" })).toHaveCount(0);
      await expect(blind.getByText(/Low margin/)).toHaveCount(0);
      await blind.getByRole("button", { name: "Hide all quantities" }).click();
      await expect(subRows(blind)).toHaveCount(0);
      await expect(blind.getByText(/Low margin/)).toHaveCount(0);
    } finally {
      await blind.context().close();
    }
  });
});

test("Mine narrows a tab, and quotes for different customers are marked lost together", async ({
  page,
  browser,
  request,
}) => {
  const tag = `ZZ mine ${testCode()}`;
  const make = async (by: APIRequestContext, title: string) => {
    const customer = await newCustomer(request);
    const quote = await newQuote(by, {
      quoteType: "partition",
      customerCode: customer.code,
      title: `${tag} ${title}`,
    });
    await rpc(request, "sendQuote", { quoteNo: quote.quoteNo, recipients: [] });
    return quote;
  };
  const a = await make(request, "a");
  const b = await make(request, "b");
  const estimator = await pageAs(browser, ["estimating"]);
  const theirs = await make(estimator.request, "theirs");
  await estimator.context().close();

  await page.goto(`/quotes?tab=sent&q=${encodeURIComponent(tag)}`);
  await expect(count(page)).toHaveText("3 quotes", { timeout: 30_000 });
  await page.getByRole("button", { name: "Mine", exact: true }).click();
  await expect(count(page)).toHaveText("2 quotes");
  await expect(rowOf(page, theirs.reference)).toHaveCount(0);
  await expect(page).toHaveURL(/tab=sent/);

  for (const q of [a, b]) {
    await page
      .getByRole("checkbox", { name: `Pick quote ${q.reference} to print together` })
      .check();
  }
  await page
    .getByRole("region", { name: "Print together" })
    .getByRole("button", { name: "Mark lost" })
    .click();
  const lost = page.getByRole("dialog", { name: "Mark 2 quotes lost" });
  await lost.getByRole("combobox", { name: "Why did we lose it?" }).click();
  await page.getByRole("option", { name: "Lead time", exact: true }).click();
  await lost.getByRole("button", { name: "Mark lost" }).click();
  await expect(lost).toHaveCount(0);
  await expect(rowOf(page, a.reference)).toHaveCount(0);
  await page.getByRole("tab", { name: "Lost" }).click();
  await expect(rowOf(page, a.reference)).toContainText("Lead time");
  await expect(rowOf(page, b.reference)).toContainText("Lead time");
});

test("the list has no cap: it loads as you scroll, and search, sort and export cover every quote", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const COUNT = 104;
  const customer = await newCustomer(request);
  const tag = `ZZ long ${testCode()}`;
  // The first alone, so it is the oldest and off the first (newest-first) page.
  const oldest = await pricedQuote(
    request,
    { customerCode: customer.code, title: `${tag} oldest needle` },
    { 123: 40, 9000: 30 },
  );
  for (let from = 1; from < COUNT; from += 15) {
    await Promise.all(
      Array.from({ length: Math.min(15, COUNT - from) }, () =>
        newQuote(request, {
          quoteType: "partition",
          customerCode: customer.code,
          title: `${tag} other`,
        }),
      ),
    );
  }

  await page.goto(`/quotes?q=${encodeURIComponent(tag)}`);
  await expect(count(page)).toHaveText("First 100 quotes", { timeout: 30_000 });
  await expect(page.getByText(/Only the newest/)).toHaveCount(0);
  await expect(rowOf(page, oldest.reference)).toHaveCount(0);

  // The file holds every quote, with each of its prices in columns of its own.
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const csv = await readFile((await (await saved).path()) ?? "", "utf8");
  const lines = csv.replace(/^﻿/, "").trimEnd().split("\r\n");
  expect(lines).toHaveLength(COUNT + 1);
  const headings = lines[0]!.split(",");
  const line = lines.find((l) => l.startsWith(`${oldest.reference},`))!.split(",");
  expect(line[headings.indexOf("Qty 1")]).toBe("123");
  expect(line[headings.indexOf("Qty 2")]).toBe("9000");
  expect(Number(line[headings.indexOf("Unit price 2")])).toBeGreaterThan(0);

  // Sorted by the smallest quantity on the server: the oldest comes to the top.
  const minQty = page.getByRole("columnheader", { name: "Min qty" });
  await expect(async () => {
    await minQty.getByRole("button").click();
    await expect(minQty).toHaveAttribute("aria-sort", "ascending", { timeout: 1_000 });
  }).toPass();
  await expect(page.locator("tbody tr").first()).toContainText(oldest.reference);

  // Scrolling to the foot loads the rest.
  await count(page).scrollIntoViewIfNeeded();
  await expect(count(page)).toHaveText(`${COUNT} quotes`);

  // A search finds a quote that was never loaded.
  await page.goto("/quotes");
  await page.getByLabel("Search", { exact: true }).fill(`${tag} oldest`);
  await expect(count(page)).toHaveText("1 quote");
  await expect(rowOf(page, oldest.reference)).toContainText("oldest needle");

  // So does its customer's filter, which names every customer with a quote.
  await page.goto("/quotes");
  await page.getByRole("button", { name: "Filter by Customer" }).click();
  await page.getByPlaceholder("Customer", { exact: true }).fill(customer.name);
  await page.getByRole("option", { name: customer.name }).click();
  await page.keyboard.press("Escape");
  await expect(count(page)).toHaveText("First 100 quotes");
  await expect(page).toHaveURL(new RegExp(`customer(:|%3A)${customer.code}`));
});

test("a customer typed into the filter before the customers have loaded is still found", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ late filter",
  });
  // Holds the filter's choices until the customer's name has been typed.
  let arrive = () => {};
  const typed = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (route.request().postData()?.includes('"listQuoteFilterOptions"')) await typed;
    await route.continue();
  });

  await page.goto("/quotes");
  await page.getByRole("button", { name: "Filter by Customer" }).click();
  await page.getByPlaceholder("Customer", { exact: true }).fill(customer.name);
  // Nothing to choose from yet: the choices really were held.
  await expect(page.getByText("No results.", { exact: true })).toBeVisible();
  arrive();
  await page.getByRole("option", { name: customer.name }).click();
  await expect(count(page)).toHaveText("1 quote");
});

test("goes back and forth between the quotes opened last", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const quote = (title: string) =>
    newQuote(request, { quoteType: "partition", customerCode: customer.code, title });
  const first = await quote("ZZ first");
  const second = await quote("ZZ second");

  await openQuote(page, first);
  await openQuote(page, second);
  await page.getByRole("button", { name: "Recent quotes" }).click();
  const recent = page.getByRole("menuitem").filter({ hasText: first.reference });
  await expect(recent).toContainText("ZZ first");
  // The quote on screen isn't offered.
  await expect(page.getByRole("menuitem").filter({ hasText: "ZZ second" })).toHaveCount(0);
  await recent.click();
  await expect(
    page.getByRole("heading", { level: 1, name: `Quote ${first.reference}` }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Recent quotes" }).click();
  await expect(page.getByRole("menuitem").filter({ hasText: "ZZ second" })).toBeVisible();
});

test("a quote's status is changed from its row, without opening it", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const title = `ZZ status ${testCode()}`;
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title,
  });
  await rpc(request, "sendQuote", { quoteNo: quote.quoteNo, method: "phone", recipients: [] });
  const list = `/quotes?search=${encodeURIComponent(title)}`;
  await page.goto(list);
  const row = page.getByRole("row").filter({ hasText: quote.reference });
  const status = (label: string) =>
    row.getByRole("button", { name: `Status of quote ${quote.reference}: ${label}.` });
  await expect(status("Sent")).toBeVisible();

  await pickStatus(page, quote.reference, "Lost");
  const lost = page.getByRole("dialog", { name: `Mark quote ${quote.reference} lost` });
  await lost.getByRole("combobox", { name: "Why did we lose it?" }).click();
  await page.getByRole("option", { name: "Lead time", exact: true }).click();
  await lost.getByRole("button", { name: "Mark lost" }).click();
  await expect(lost).toHaveCount(0);
  await expect(status("Lost")).toBeVisible();

  // Marked by mistake: back out with the customer.
  await pickStatus(page, quote.reference, "Not lost");
  await expect(status("Sent")).toBeVisible();

  await pickStatus(page, quote.reference, "Convert to order");
  const convert = page.getByRole("dialog", {
    name: `Convert quote ${quote.reference} to an order`,
  });
  await convert.getByRole("button", { name: "Create order" }).click();
  await expect(convert).toHaveCount(0);
  await expect(status("Won")).toBeVisible();
  // None of it opened the quote.
  await expect(page).toHaveURL(/\/quotes\?/);

  // Its order was made from it, so there is nothing left to change.
  await status("Won").click();
  await expect(page.getByRole("menu")).toContainText("so it stays won");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
});

test("shows when each quote was dated, between two days, and finds a size however it is typed", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const tag = testCode();
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: `ZZ ${tag} 14.75 × 11.375 × 50`,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/quotes?q=${encodeURIComponent(`${tag} 14 3/4X11.375x50`)}`);
  await expect(rowOf(page, quote.reference)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("columnheader", { name: "Date" })).toBeVisible();
  // Where there is no room for the column, the date is beside the title instead.
  const inRow = rowOf(page, quote.reference).getByTitle("Quote date").filter({ visible: true });
  await expect(inRow).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(page.getByRole("columnheader", { name: "Date" })).toBeHidden();
  await expect(inRow).toHaveCount(1);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByLabel("Dated to").fill("2020-01-31");
  await expect(page.getByText("No quotes match")).toBeVisible();
  await expect(page).toHaveURL(/to=2020-01-31/);
  await page.getByRole("button", { name: "Clear the dates" }).click();
  await expect(rowOf(page, quote.reference)).toBeVisible();
  await page.getByLabel("Dated from").fill("2020-01-31");
  await expect(rowOf(page, quote.reference)).toBeVisible();
});
