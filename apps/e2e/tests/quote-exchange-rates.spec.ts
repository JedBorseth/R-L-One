import { expect } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import {
  boardOf,
  customerQuote,
  openQuote,
  priceOf,
  quantities,
  randomGrade,
  test,
} from "./quotes-helpers.ts";
import { press } from "./screen.ts";

test.describe.configure({ timeout: 90_000 });

test("a quote prices at its own exchange rates and keeps them when Setup's change", async ({
  page,
  rpc,
  newBook,
  quotingSetup: _putBack,
}) => {
  await rpc.updateQuotingSettings({ settings: { fxAuto: false, fxUSDCAD: 1.4, usdSell: 1.25 } });

  // A grade no real board has, sold only by a made-up US$ book.
  const grade = randomGrade();
  await newBook({
    name: "ZZ US Board",
    currency: "USD",
    grades: [{ key: grade, prices: [300] }],
  });
  const { quote } = await customerQuote(rpc, "slotted", {
    title: "ZZ US board",
    inputs: { board: boardOf(grade), columns: quantities(1000) },
  });
  const atSetup = await rpc.getQuote({ quoteNo: quote.quoteNo });
  const setupPrice = atSetup.breaks[0]!.unitPrice;

  await openQuote(page, quote);
  const rates = page.getByRole("region", { name: "Exchange rates", exact: true });
  const buying = rates.getByRole("textbox", { name: "US$ buying rate", exact: true });
  const selling = rates.getByRole("textbox", { name: "US$ selling divisor", exact: true });
  await expect(buying).toHaveValue("1.4");
  await expect(selling).toHaveValue("1.25");
  const changedFrom = (rate: string) =>
    rates.getByText(`Changed from Setup's ${rate}`, { exact: true });
  await expect(rates.getByText("Changed from Setup's")).toHaveCount(0);
  const price = priceOf(page, "1,000");
  const shownAtSetup = await price.inputValue();

  // A dearer US dollar costs the US$ board more: the price goes up as it is typed.
  await buying.fill("1.6");
  await expect(changedFrom("1.4")).toBeVisible();
  await expect(price).not.toHaveValue(shownAtSetup);
  await selling.fill("1.5");
  await expect(changedFrom("1.25")).toBeVisible();
  await press(page, /^Save/);
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();

  const own = await rpc.getQuote({ quoteNo: quote.quoteNo });
  expect(own).toMatchObject({ fxUSDCAD: 1.6, usdSell: 1.5 });
  const ownPrice = own.breaks[0]!.unitPrice;
  expect(ownPrice).toBeGreaterThan(setupPrice!);

  // Setup's rates move: the quote keeps its own, and its prices.
  await rpc.updateQuotingSettings({ settings: { fxUSDCAD: 1.45, usdSell: 1.3 } });
  await page.reload();
  await expect(buying).toHaveValue("1.6");
  await expect(selling).toHaveValue("1.5");
  await expect(changedFrom("1.45")).toBeVisible();
  await expect(changedFrom("1.3")).toBeVisible();

  // The customer's copy prints US$ prices at the quote's divisor, not Setup's.
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  await page.getByRole("checkbox", { name: "Show US$ prices" }).check();
  // Rounded as a unit price: 3 decimals. The PDF is made again with them.
  const usd = ownPrice! / 1.5;
  const usdText = `US$${(Math.round((usd + Number.EPSILON) * 1000) / 1000).toFixed(3)}`;
  const copy = async () => (await downloadPdf(page)).text;
  await expect.poll(copy, { timeout: 30_000 }).toContain(usdText);
  expect(await copy()).toContain("the Canadian dollar price ÷ 1.5.");

  // Back on the quote, Use Setup's takes Setup's rate again.
  await openQuote(page, quote);
  await press(rates, "Use Setup's US$ selling divisor");
  await expect(selling).toHaveValue("1.3");
  await expect(changedFrom("1.3")).toHaveCount(0);
});
