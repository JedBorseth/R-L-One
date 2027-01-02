import type { Locator, Page } from "@playwright/test";
import { newSupplier } from "./buying-records.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { newQuote, openQuote, quoteNoOf, testCode } from "./quotes-helpers.ts";
import { fillIn, isRefused, openDialog, openPage, press, rowWith, says } from "./screen.ts";

test.describe.configure({ timeout: 90_000 });

/** Quote requests and supplier prices for a quote (docs/departures.md). Made-up ZZ data only. */

/** A quote of `quoteType`, what a supplier was asked for it, and the prices it replied with, in order. */
async function repliedRequest(
  rpc: Rpc,
  quoteType: string,
  asked: Partial<Parameters<Rpc["createSupplierRequest"]>[0]>,
  prices: ReadonlyArray<number>,
) {
  const supplier = await newSupplier(rpc);
  const quote = await newQuote(rpc, { quoteType });
  const { requestNo } = await rpc.createSupplierRequest({
    supplierCode: supplier.code,
    quoteNo: quote.quoteNo,
    ...asked,
  });
  await rpc.recordSupplierRequestReply({
    requestNo,
    prices: prices.map((price, i) => ({ seq: i + 1, price })),
  });
  return { quote, request: `/purchasing/supplier-requests/${requestNo}` };
}

/** Puts the prices of the open dialog on the quote, which opens; returns its inputs. */
async function useOnQuote(page: Page, rpc: Rpc, use: Locator, { quoteNo }: { quoteNo: number }) {
  await press(use, "Use on the quote");
  await expect(page).toHaveURL(new RegExp(`/quotes/${quoteNo}$`));
  return (await rpc.getQuote({ quoteNo })).inputs;
}

test("records a quote request and starts the quote from it", async ({ page, rpc }) => {
  const company = `ZZ Foods ${testCode()}`;
  await openPage(page, "/quote-requests", "Quote requests");
  const add = page.getByRole("dialog", { name: "New quote request" });
  // The page is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    if (!(await add.isVisible())) await page.getByRole("button", { name: "New request" }).click();
    await expect(add).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await isRefused(add, "Record request", "Say what is wanted");
  await fillIn(add, {
    "What is wanted": "ZZ gift mailer",
    Company: company,
    Details: "ZZ 250 to start, printed inside",
    "Length (in)": "12 1/2",
    "Width (in)": '10"',
    "Depth (in)": "8",
    "First quantity": "250",
    Budget: "ZZ under a dollar",
    "Price due by": "2020-01-06",
  });
  await press(add, "Record request");
  await expect(page).toHaveURL(/\/quote-requests\/\d+$/);
  const requestNo = page.url().split("/").pop()!;
  await expect(page.getByText("ZZ 250 to start, printed inside")).toBeVisible();

  const row = rowWith(page, company);
  await page.goto(`/quote-requests?late=true&search=${encodeURIComponent(company)}`);
  await expect(row).toContainText("(late)");
  await row.getByRole("link", { name: requestNo, exact: true }).click();
  await expect(page.getByText("01/06/20 (late)")).toBeVisible();

  await page.getByRole("link", { name: "Start quote" }).click();
  await expect(page.getByLabel("Title: what is it?")).toHaveValue("ZZ gift mailer");
  await press(page, /^Slotted boxes/);
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const started = await rpc.getQuote({ quoteNo: quoteNoOf(page) });
  expect(started.inputs).toMatchObject({ L: 12.5, W: 10, D: 8, columns: { values: [250] } });
  expect(started.internalNotes).toContain("ZZ under a dollar");

  // The request moves along by itself, and closes by hand.
  const heading = page.getByRole("heading", { level: 1 });
  await page.goto(`/quote-requests/${requestNo}`);
  await expect(heading).toContainText("Quoting");
  const close = await openDialog(page, "Close request", `Close quote request ${requestNo}?`);
  await close.getByLabel("Why").fill("ZZ went elsewhere");
  await press(close, "Close request");
  await expect(heading).toContainText("Closed");
  await expect(page.getByRole("button", { name: "Open again" })).toBeVisible();
});

test("asks a supplier from a quote, filled in and with a search for the supplier", async ({
  page,
  rpc,
}) => {
  const mill = await newSupplier(rpc);
  const quote = await newQuote(rpc, { quoteType: "slotted" });
  await page.goto(`/purchasing/supplier-requests?quote=${quote.quoteNo}&ask=true`);
  const ask = page.getByRole("dialog", { name: "New quote request" });
  await expect(ask).toBeVisible();
  const supplier = ask.getByRole("combobox", { name: "Supplier" });
  await supplier.click();
  await page.getByPlaceholder("Search supplier name or code…").fill(mill.code.toLowerCase());
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: `${mill.name} (${mill.code})` }).click();
  await expect(supplier).toContainText(mill.code);
});

test("puts a supplier's reply on the quote it was asked for", async ({ page, rpc }) => {
  const { quote, request } = await repliedRequest(
    rpc,
    "slotted",
    { description: "ZZ odd board", breaks: [{ quantity: 20, unitCode: "MSF" }] },
    [91.25],
  );

  await page.goto(request);
  const use = await openDialog(page, "Use these prices", "Use these prices", { timeout: 30_000 });
  await expect(use).toContainText("$91.25 per MSF");
  await expect(use.getByLabel("Quote number")).toHaveValue(String(quote.quoteNo));
  await expect(use).toContainText(quote.reference);
  await press(use, "Use on the quote");
  await press(page, "Use this board");
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  await openQuote(page, quote);
  await expect(page.getByText("$91.25/MSF").first()).toBeVisible();
});

test("puts a whole reply on the quote: outside work and a die, with the drawing sent", async ({
  page,
  rpc,
}) => {
  const { quote, request } = await repliedRequest(
    rpc,
    "partition",
    {
      items: [
        { description: "ZZ wax coating", breaks: [{ quantity: 1000, unitCode: "THO" }] },
        { description: "ZZ cutting die", breaks: [{ quantity: 1, unitCode: "EAC" }] },
      ],
    },
    [120, 450],
  );

  await page.goto(request);
  await page.getByLabel("Files to upload").setInputFiles({
    name: "zz-drawing.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%ZZ made-up drawing\n%%EOF\n"),
  });
  await expect(page.getByRole("article")).toContainText("zz-drawing.pdf");

  const use = await openDialog(page, "Use these prices", "Use these prices");
  const coating = use.getByRole("group", { name: "ZZ wax coating" });
  await coating.getByLabel("What it is for").selectOption({ label: "Outside work" });
  await expect(coating).toContainText(/\$0\.120* CAD a piece/);
  await says(use.getByRole("group", { name: "ZZ cutting die" }), "$450.00 CAD charged once");
  const inputs = await useOnQuote(page, rpc, use, quote);
  expect(inputs.priceExtras).toEqual([
    { kind: "outside", label: "ZZ wax coating", cost: 0.12, per: "piece", markup: true },
  ]);
  expect(inputs.oneTimeCharges).toEqual([{ label: "ZZ cutting die", amount: 450 }]);
});

test("puts a roll price per ton on a sheeter quote, by the stock's weight", async ({
  page,
  rpc,
}) => {
  const { quote, request } = await repliedRequest(
    rpc,
    "sheeter",
    { description: "ZZ chipboard", breaks: [{ quantity: 20, unitCode: "TON" }] },
    [900],
  );
  const { inputs: before } = await rpc.getQuote({ quoteNo: quote.quoteNo });

  // The quote comes a moment after the dialog, as on a slow line.
  await page.route("**/rpc", async (route) => {
    if (route.request().postData()?.includes('"getQuote"')) await page.waitForTimeout(500);
    await route.continue();
  });
  await page.goto(request);
  const open = page.getByRole("button", { name: "Use these prices" });
  await expect(open).toBeVisible();
  // What the Weight box holds at the moment it can first be typed in.
  await page.evaluate(() => {
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        const box = target as HTMLInputElement;
        if (!box.disabled && box.labels?.[0]?.textContent === "Weight") {
          document.body.dataset.zzUnlocked ??= box.value;
        }
      }
    }).observe(document.body, { subtree: true, attributeFilter: ["disabled"] });
  });
  await open.click();
  const use = page.getByRole("dialog", { name: "Use these prices" });
  // The quote's own weight, already there: it cannot land beside what is typed next.
  await expect(page.locator("body")).toHaveAttribute(
    "data-zz-unlocked",
    String(before.weightPerMSF),
  );
  await use.getByLabel("Weight").fill("110");
  await expect(use).toContainText("$49.50");
  expect(await useOnQuote(page, rpc, use, quote)).toMatchObject({
    costPerTon: 900,
    weightPerMSF: 110,
  });
});

test("puts each of a supplier's prices on its own quantity", async ({ page, rpc }) => {
  const { quote, request } = await repliedRequest(
    rpc,
    "partition",
    {
      description: "ZZ plastic handle",
      breaks: [
        { quantity: 1000, unitCode: "EAC" },
        { quantity: 5000, unitCode: "EAC" },
      ],
    },
    [0.75, 0.6],
  );

  await page.goto(request);
  const use = await openDialog(page, "Use these prices", "Use these prices", { timeout: 30_000 });
  await expect(use).toContainText(/\$0\.750* at 1,000, \$0\.60* at 5,000, CAD a piece/);
  const inputs = await useOnQuote(page, rpc, use, quote);
  const cost = (quantity: string) =>
    page.getByRole("textbox", { name: `ZZ plastic handle cost at ${quantity}`, exact: true });
  await expect(cost("1,000")).toBeVisible();
  await expect(cost("5,000")).toBeVisible();
  expect(inputs.priceExtras).toMatchObject([
    {
      cost: 0.75,
      costs: [
        { quantity: 1000, cost: 0.75 },
        { quantity: 5000, cost: 0.6 },
      ],
    },
  ]);
});
