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
  await add.getByLabel("Price due by").fill("2020-01-06");
  await add.getByRole("button", { name: "Record request" }).click();
  await expect(page).toHaveURL(/\/quote-requests\/\d+$/);
  const requestNo = page.url().split("/").pop()!;
  await expect(page.getByText("ZZ 250 to start, printed inside")).toBeVisible();

  const row = page.getByRole("row").filter({ hasText: company });
  await page.goto(`/quote-requests?search=${encodeURIComponent(company)}`);
  await expect(row).toContainText("(late)", { timeout: 30_000 });
  await row.getByRole("link", { name: requestNo, exact: true }).click();

  await page.getByRole("link", { name: "Start quote" }).click();
  await expect(page.getByLabel("Title: what is it?")).toHaveValue("ZZ gift mailer", {
    timeout: 30_000,
  });
  await page.getByRole("button", { name: /^Slotted boxes/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);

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
  await expect(use).toContainText("$91.25 CAD per MSF");
  await expect(use.getByLabel("Quote number")).toHaveValue(String(quote.quoteNo));
  await expect(use).toContainText(quote.reference);
  await use.getByRole("button", { name: "Use on the quote" }).click();
  await page.getByRole("button", { name: "Use this board" }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
  await openQuote(page, quote);
  await expect(page.getByText("$91.25/MSF").first()).toBeVisible({ timeout: 30_000 });
});
