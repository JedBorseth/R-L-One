import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newQuote, openQuote, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

/** Quote requests and supplier prices for a quote (docs/departures.md). Made-up ZZ data only. */

test("records a quote request and starts the quote from it", async ({ page }) => {
  const company = `ZZ Foods ${testCode()}`;
  await page.goto("/quote-requests");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Quote requests");
  const add = page.getByRole("dialog", { name: "New quote request" });
  // The page is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    if (!(await add.isVisible())) await page.getByRole("button", { name: "New request" }).click();
    await expect(add).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await add.getByRole("button", { name: "Record request" }).click();
  await expect(add.getByRole("alert")).toContainText("Say what is wanted");
  await add.getByLabel("What is wanted").fill("ZZ gift mailer");
  await add.getByLabel("Company").fill(company);
  await add.getByLabel("Details").fill("ZZ 250 to start, printed inside");
  await add.getByLabel("Length (in)").fill("12 1/2");
  await add.getByLabel("Width (in)").fill('10"');
  await add.getByLabel("Depth (in)").fill("8");
  await add.getByLabel("First quantity").fill("250");
  await add.getByLabel("Budget").fill("ZZ under a dollar");
  await add.getByLabel("Price due by").fill("2020-01-06");
  await add.getByRole("button", { name: "Record request" }).click();
  await expect(page).toHaveURL(/\/quote-requests\/\d+$/);
  const requestNo = page.url().split("/").pop()!;
  await expect(page.getByText("ZZ 250 to start, printed inside")).toBeVisible();

  const row = page.getByRole("row").filter({ hasText: company });
  await page.goto(`/quote-requests?late=true&search=${encodeURIComponent(company)}`);
  await expect(row).toContainText("(late)", { timeout: 30_000 });
  await row.getByRole("link", { name: requestNo, exact: true }).click();
  await expect(page.getByText("01/06/20 (late)")).toBeVisible({ timeout: 30_000 });

  await page.getByRole("link", { name: "Start quote" }).click();
  await expect(page.getByLabel("Title: what is it?")).toHaveValue("ZZ gift mailer", {
    timeout: 30_000,
  });
  await page.getByRole("button", { name: /^Slotted boxes/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const quoteNo = Number(page.url().split("/").pop());
  const started = await rpc<{ inputs: Record<string, unknown>; internalNotes: string }>(
    page.request,
    "getQuote",
    { quoteNo },
  );
  expect(started.inputs).toMatchObject({ L: 12.5, W: 10, D: 8 });
  expect(started.inputs.columns).toMatchObject({ values: [250] });
  expect(started.internalNotes).toContain("ZZ under a dollar");

  // The request moves along by itself, and closes by hand.
  await page.goto(`/quote-requests/${requestNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Quoting", {
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Close request" }).click();
  const close = page.getByRole("dialog", { name: `Close quote request ${requestNo}?` });
  await close.getByLabel("Why").fill("ZZ went elsewhere");
  await close.getByRole("button", { name: "Close request" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Closed");
  await expect(page.getByRole("button", { name: "Open again" })).toBeVisible();
});

test("asks a supplier from a quote, filled in and with a search for the supplier", async ({
  page,
  request,
}) => {
  const mill = testCode(10);
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const quote = await newQuote(request, { quoteType: "slotted" });
  await page.goto(`/purchasing/supplier-requests?quote=${quote.quoteNo}&ask=true`);
  const ask = page.getByRole("dialog", { name: "New quote request" });
  await expect(ask).toBeVisible({ timeout: 30_000 });
  await ask.getByRole("combobox", { name: "Supplier" }).click();
  await page.getByPlaceholder("Search supplier name or code…").fill(mill.toLowerCase());
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: `ZZ Mill ${mill} (${mill})` }).click();
  await expect(ask.getByRole("combobox", { name: "Supplier" })).toContainText(mill);
});

test("puts a supplier's reply on the quote it was asked for", async ({ page, request }) => {
  const mill = testCode(10);
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const quote = await newQuote(request, { quoteType: "slotted" });
  const { requestNo } = await rpc<{ requestNo: number }>(request, "createSupplierRequest", {
    supplierCode: mill,
    description: "ZZ odd board",
    quoteNo: quote.quoteNo,
    breaks: [{ quantity: 20, unitCode: "MSF" }],
  });
  await rpc(request, "recordSupplierRequestReply", {
    requestNo,
    prices: [{ seq: 1, price: 91.25 }],
  });

  await page.goto(`/purchasing/supplier-requests/${requestNo}`);
  await page.getByRole("button", { name: "Use these prices" }).click({ timeout: 30_000 });
  const use = page.getByRole("dialog", { name: "Use these prices" });
  await expect(use).toContainText("$91.25 per MSF");
  await expect(use.getByLabel("Quote number")).toHaveValue(String(quote.quoteNo));
  await expect(use).toContainText(quote.reference);
  await use.getByRole("button", { name: "Use on the quote" }).click();
  await page.getByRole("button", { name: "Use this board" }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  await openQuote(page, quote);
  await expect(page.getByText("$91.25/MSF").first()).toBeVisible({ timeout: 30_000 });
});

test("puts a whole reply on the quote: outside work and a die, with the drawing sent", async ({
  page,
  request,
}) => {
  const shop = testCode(10);
  await rpc(request, "createSupplier", { code: shop, name: `ZZ Shop ${shop}` });
  const quote = await newQuote(request, { quoteType: "partition" });
  const { requestNo } = await rpc<{ requestNo: number }>(request, "createSupplierRequest", {
    supplierCode: shop,
    quoteNo: quote.quoteNo,
    items: [
      { description: "ZZ wax coating", breaks: [{ quantity: 1000, unitCode: "THO" }] },
      { description: "ZZ cutting die", breaks: [{ quantity: 1, unitCode: "EAC" }] },
    ],
  });
  await rpc(request, "recordSupplierRequestReply", {
    requestNo,
    prices: [
      { seq: 1, price: 120 },
      { seq: 2, price: 450 },
    ],
  });

  await page.goto(`/purchasing/supplier-requests/${requestNo}`);
  await page.getByLabel("Files to upload").setInputFiles({
    name: "zz-drawing.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%ZZ made-up drawing\n%%EOF\n"),
  });
  await expect(page.getByRole("article")).toContainText("zz-drawing.pdf", { timeout: 30_000 });

  await page.getByRole("button", { name: "Use these prices" }).click();
  const use = page.getByRole("dialog", { name: "Use these prices" });
  const coating = use.getByRole("group", { name: "ZZ wax coating" });
  await coating.getByLabel("What it is for").selectOption({ label: "Outside work" });
  await expect(coating).toContainText(/\$0\.120* CAD a piece/);
  await expect(use.getByRole("group", { name: "ZZ cutting die" })).toContainText(
    "$450.00 CAD charged once",
  );
  await use.getByRole("button", { name: "Use on the quote" }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  const { inputs } = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  expect(inputs.priceExtras).toEqual([
    { kind: "outside", label: "ZZ wax coating", cost: 0.12, per: "piece", markup: true },
  ]);
  expect(inputs.oneTimeCharges).toEqual([{ label: "ZZ cutting die", amount: 450 }]);
});

test("puts a roll price per ton on a sheeter quote, by the stock's weight", async ({
  page,
  request,
}) => {
  const mill = testCode(10);
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const quote = await newQuote(request, { quoteType: "sheeter" });
  const { requestNo } = await rpc<{ requestNo: number }>(request, "createSupplierRequest", {
    supplierCode: mill,
    description: "ZZ chipboard",
    quoteNo: quote.quoteNo,
    breaks: [{ quantity: 20, unitCode: "TON" }],
  });
  await rpc(request, "recordSupplierRequestReply", { requestNo, prices: [{ seq: 1, price: 900 }] });
  const { inputs: before } = await rpc<{ inputs: { weightPerMSF: number } }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });

  // The quote comes a moment after the dialog, as on a slow line.
  await page.route("**/rpc", async (route) => {
    if (route.request().postData()?.includes('"getQuote"')) await page.waitForTimeout(500);
    await route.continue();
  });
  await page.goto(`/purchasing/supplier-requests/${requestNo}`);
  const open = page.getByRole("button", { name: "Use these prices" });
  await expect(open).toBeVisible({ timeout: 30_000 });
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
  await use.getByRole("button", { name: "Use on the quote" }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  const { inputs } = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  expect(inputs).toMatchObject({ costPerTon: 900, weightPerMSF: 110 });
});

test("puts each of a supplier's prices on its own quantity", async ({ page, request }) => {
  const shop = testCode(10);
  await rpc(request, "createSupplier", { code: shop, name: `ZZ Shop ${shop}` });
  const quote = await newQuote(request, { quoteType: "partition" });
  const { requestNo } = await rpc<{ requestNo: number }>(request, "createSupplierRequest", {
    supplierCode: shop,
    description: "ZZ plastic handle",
    quoteNo: quote.quoteNo,
    breaks: [
      { quantity: 1000, unitCode: "EAC" },
      { quantity: 5000, unitCode: "EAC" },
    ],
  });
  await rpc(request, "recordSupplierRequestReply", {
    requestNo,
    prices: [
      { seq: 1, price: 0.75 },
      { seq: 2, price: 0.6 },
    ],
  });

  await page.goto(`/purchasing/supplier-requests/${requestNo}`);
  await page.getByRole("button", { name: "Use these prices" }).click({ timeout: 30_000 });
  const use = page.getByRole("dialog", { name: "Use these prices" });
  await expect(use).toContainText(/\$0\.750* at 1,000, \$0\.60* at 5,000, CAD a piece/);
  await use.getByRole("button", { name: "Use on the quote" }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  const cost = (quantity: string) =>
    page.getByRole("textbox", { name: `ZZ plastic handle cost at ${quantity}`, exact: true });
  await expect(cost("1,000")).toBeVisible({ timeout: 30_000 });
  await expect(cost("5,000")).toBeVisible();
  const { inputs } = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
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
