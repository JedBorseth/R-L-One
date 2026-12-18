import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import {
  acquireQuotingSettingsLock,
  newCustomer,
  newQuote,
  openQuote,
  priceOf,
  retirePriceBook,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

/**
 * A quote's own exchange rates (docs/quoting.md, "A quote's own exchange rates"): it starts
 * with Setup's, the person quoting may change either for that quote, a changed one says so,
 * and the quote keeps them when Setup's move. The test sets Setup's rates (holding the
 * settings lock, and putting them back afterwards) and prices a made-up grade from its own
 * US$ book, retired afterwards.
 */

test.use({ storageState: STAFF_STATE });
test.describe.configure({ mode: "serial", timeout: 90_000 });

interface Settings {
  readonly fxAuto: boolean;
  readonly fxUSDCAD: number;
  readonly usdSell: number;
}
interface SavedQuote {
  readonly fxUSDCAD: number | null;
  readonly usdSell: number | null;
  readonly inputs: Record<string, unknown>;
  readonly breaks: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>;
}

let releaseLock: (() => void) | undefined;
let restore: Settings | undefined;
let bookCode: string | undefined;

test.afterEach(async ({ request }) => {
  try {
    if (bookCode !== undefined) await retirePriceBook(request, bookCode);
    if (restore !== undefined) {
      const { fxAuto, fxUSDCAD, usdSell } = restore;
      await rpc(request, "updateQuotingSettings", { settings: { fxAuto, fxUSDCAD, usdSell } });
    }
  } finally {
    bookCode = undefined;
    restore = undefined;
    releaseLock?.();
    releaseLock = undefined;
  }
});

test("a quote prices at its own exchange rates and keeps them when Setup's change", async ({
  page,
  request,
}) => {
  releaseLock = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  restore = (await rpc<{ settings: Settings }>(request, "getQuotingSetup", null)).settings;
  await rpc(request, "updateQuotingSettings", {
    settings: { fxAuto: false, fxUSDCAD: 1.4, usdSell: 1.25 },
  });

  // A grade no real board has, sold only by a made-up US$ book.
  const ect = 100000 + Math.floor(Math.random() * 899999);
  bookCode = testCode(10);
  await rpc(request, "upsertPriceBook", {
    code: bookCode,
    name: `ZZ US Board ${bookCode}`,
    currency: "USD",
    effectiveDate: businessToday(),
    active: true,
    body: {
      tiers: [{ key: "u1", label: "Any quantity", minMsf: 0 }],
      grades: [
        {
          id: "g1",
          key: `ECT${ect}`,
          label: `ZZ ${ect}`,
          wall: "SW",
          flutes: ["C"],
          liner: "kraft",
          mediums: 1,
          prices: [300],
        },
      ],
      adders: [],
      surcharges: [],
      sizeAdders: [],
      setup: [],
    },
  });
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "slotted",
    customerCode: customer.code,
    title: `ZZ US board ${testCode()}`,
  });
  const started = await rpc<SavedQuote>(request, "getQuote", { quoteNo: quote.quoteNo });
  // A new quote starts with Setup's rates.
  expect(started).toMatchObject({ fxUSDCAD: 1.4, usdSell: 1.25 });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...started.inputs,
      board: {
        wall: "SW",
        flute: "C",
        grade: `ECT${ect}`,
        liner: "kraft",
        upgrades: {},
        supplier: "auto",
      },
      columns: { mode: "qty", values: [1000] },
    },
  });
  const atSetup = await rpc<SavedQuote>(request, "getQuote", { quoteNo: quote.quoteNo });
  const setupPrice = atSetup.breaks[0]!.unitPrice;

  await openQuote(page, quote);
  const rates = page.getByRole("region", { name: "Exchange rates", exact: true });
  const buying = rates.getByRole("textbox", { name: "US$ buying rate", exact: true });
  const selling = rates.getByRole("textbox", { name: "US$ selling divisor", exact: true });
  await expect(buying).toHaveValue("1.4");
  await expect(selling).toHaveValue("1.25");
  await expect(rates.getByText("Changed from Setup's")).toHaveCount(0);
  const price = priceOf(page, "1,000");
  const shownAtSetup = await price.inputValue();

  // A dearer US dollar costs the US$ board more: the price goes up as it is typed.
  await buying.fill("1.6");
  await expect(rates.getByText("Changed from Setup's 1.4", { exact: true })).toBeVisible();
  await expect(price).not.toHaveValue(shownAtSetup);
  await selling.fill("1.5");
  await expect(rates.getByText("Changed from Setup's 1.25", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();

  const own = await rpc<SavedQuote>(request, "getQuote", { quoteNo: quote.quoteNo });
  expect(own).toMatchObject({ fxUSDCAD: 1.6, usdSell: 1.5 });
  const ownPrice = own.breaks[0]!.unitPrice;
  expect(ownPrice).toBeGreaterThan(setupPrice);

  // Setup's rates move: the quote keeps its own, and its prices.
  await rpc(request, "updateQuotingSettings", { settings: { fxUSDCAD: 1.45, usdSell: 1.3 } });
  await page.reload();
  await expect(buying).toHaveValue("1.6", { timeout: 30_000 });
  await expect(selling).toHaveValue("1.5");
  await expect(rates.getByText("Changed from Setup's 1.45", { exact: true })).toBeVisible();
  await expect(rates.getByText("Changed from Setup's 1.3", { exact: true })).toBeVisible();
  expect(
    (await rpc<SavedQuote>(request, "getQuote", { quoteNo: quote.quoteNo })).breaks[0]!.unitPrice,
  ).toBe(ownPrice);

  // The customer's copy prints US$ prices at the quote's divisor, not Setup's.
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  await page.getByRole("checkbox", { name: "Show US$ prices" }).check();
  const copy = page.getByRole("article", { name: "Customer quotation" });
  // Rounded as a unit price: 3 decimals under $10, else cents.
  const usd = ownPrice / 1.5;
  const dp = usd < 10 ? 3 : 2;
  const usdText = `US$${(Math.round((usd + Number.EPSILON) * 10 ** dp) / 10 ** dp).toFixed(dp)}`;
  await expect(copy).toContainText(usdText);
  await expect(copy).toContainText("the Canadian dollar price ÷ 1.5.");

  // Back on the quote, Use Setup's takes Setup's rate again.
  await openQuote(page, quote);
  await rates.getByRole("button", { name: "Use Setup's US$ selling divisor" }).click();
  await expect(selling).toHaveValue("1.3");
  await expect(rates.getByText("Changed from Setup's 1.3", { exact: true })).toHaveCount(0);
});
