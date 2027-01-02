import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { newCustomer, newTaxCode, priceOf, pricePanel, rpc, testCode } from "./quotes-helpers.ts";

/**
 * Print prices: an item's approved prices as the customer's quotation, with no quote behind them,
 * from the item page and for several items from the customer's Items tab; and the same prices beside
 * those of a quote that rebuilds the item. Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });
test.setTimeout(60_000);

/** An item of 12 × 9 × 6 in; approved at `prices` when it has any. */
async function newItem(
  request: APIRequestContext,
  customerCode: string,
  description: string,
  prices: ReadonlyArray<readonly [quantity: number, priceEach: number]> = [],
) {
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    description,
    length16ths: 12 * 16,
    width16ths: 9 * 16,
    depth16ths: 6 * 16,
  });
  if (prices.length > 0) {
    await rpc(request, "setSpecQtyBreaks", {
      specNo,
      breaks: prices.map(([quantity, priceEach]) => ({ quantity, priceEach })),
    });
    await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  }
  return specNo;
}

test("prints an item's approved prices, and says why when it has none", async ({
  page,
  request,
}) => {
  const { code, name } = await newCustomer(request);
  const specNo = await newItem(request, code, "ZZ printed shipper", [
    [500, 2.25],
    [1000, 1.875],
  ]);
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("link", { name: "Print prices" }).click({ timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Item ${specNo} · prices`);
  const pdf = await downloadPdf(page);
  expect(pdf.fileName).toContain(specNo);
  expect(pdf.text).toMatch(/quotation/i);
  expect(squashed(pdf.text)).toContain(squashed(`Item # ${specNo}`));
  expect(pdf.text).toContain(name);
  const rows = squashed(pdf.text);
  expect(rows).toContain(squashed("500 $2.250 each $1,125.00"));
  expect(rows).toContain(squashed("1,000 $1.875 each $1,875.00"));
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();

  const unpriced = await newItem(request, code, "ZZ not approved yet");
  await page.goto(`/specs/${unpriced}`);
  const button = page.getByRole("button", { name: "Print prices" });
  await expect(button).toBeDisabled({ timeout: 30_000 });
  await expect(button).toHaveAccessibleDescription(/no approved price/);
});

test("prints a US dollar customer's prices as their order is priced", async ({ page, request }) => {
  const code = testCode();
  const taxCode = await newTaxCode(request);
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Dollars ${code}`,
    city: "Zedton",
    region: "WA",
    country: "US",
    taxCode: taxCode.code,
    currencyCode: "USD",
  });
  const specNo = await newItem(request, code, "ZZ export shipper", [[1000, 1.5]]);
  const { usdPrices } = await rpc<{
    usdPrices: { breaks: ReadonlyArray<{ priceEach: number }> };
  }>(request, "getSpec", { specNo });
  const usd = usdPrices.breaks[0]?.priceEach ?? 0;
  expect(usd).toBeGreaterThan(0);
  await page.goto(`/specs/print?items=${specNo}`);
  const pdf = await downloadPdf(page);
  // The first US$ figure on the paper is the price each, at the item's only quantity.
  const printed = /US\$(\d+\.\d{3,5})/.exec(squashed(pdf.text))?.[1];
  expect(Number(printed)).toBeCloseTo(usd, 5);
});

test("prints several items ticked on the customer's Items tab as one PDF", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  const first = await newItem(request, code, "ZZ first item", [[500, 2]]);
  const second = await newItem(request, code, "ZZ second item", [[500, 3]]);
  const unpriced = await newItem(request, code, "ZZ no price yet");
  await page.goto(`/customers/${code}?tab=specs`);
  const pick = (specNo: string) =>
    page.getByRole("checkbox", { name: `Pick item ${specNo} to print its prices` });
  await pick(first).check({ timeout: 30_000 });
  await pick(second).check();
  await expect(pick(unpriced)).toHaveCount(0);
  await page.getByRole("link", { name: "Print prices of 2 items" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2 items · prices");
  const pdf = await downloadPdf(page);
  // Each item starts a page of its own, in the order ticked.
  expect(pdf.pages).toHaveLength(2);
  expect(pdf.pages[0]).toContain("ZZ first item");
  expect(pdf.pages[1]).toContain("ZZ second item");
  const [one = "", two = ""] = pdf.pages.map(squashed);
  expect(one).toContain(squashed(`Item # ${first}`));
  expect(one).not.toContain(second);
  expect(two).toContain(squashed(`Item # ${second}`));
  expect(two).not.toContain(first);
});

test("a rebuild quote shows the item's approved prices and takes them over", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  const specNo = await newItem(request, code, "ZZ 12 cell partition", [
    [1000, 41.5],
    [2000, 40.25],
  ]);
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Rebuild from quote" }).click({ timeout: 30_000 });
  await page
    .getByRole("dialog", { name: `Rebuild item ${specNo}` })
    .getByRole("button", { name: "Start the quote" })
    .click();
  await expect(page).toHaveURL(/\/quotes\/\d+/, { timeout: 30_000 });

  const approved = pricePanel(page).getByRole("region", { name: "Approved prices" });
  await expect(approved).toContainText(`Item ${specNo} is approved at other prices`, {
    timeout: 30_000,
  });
  // The quote starts from what it works out, with the approved price and the difference beside it.
  await expect(priceOf(page, "1,000")).not.toHaveValue(/41\.50/);
  await expect(pricePanel(page)).toContainText("approved $41.50");
  await expect(pricePanel(page)).toContainText(/this is [\d.,]+% less/);

  await approved.getByRole("button", { name: "Use the approved prices" }).click();
  await expect(priceOf(page, "1,000")).toHaveValue(/41\.50/);
  await expect(priceOf(page, "2,000")).toHaveValue(/40\.25/);
  await expect(approved).toContainText(`These are item ${specNo}'s approved prices`);
  await expect(approved.getByRole("button")).toHaveCount(0);
});
