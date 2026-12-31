import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE, TEST_EMAIL } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import {
  acquireQuotingSettingsLock,
  newCustomer,
  newQuote,
  newTaxCode,
  openQuote,
  priceRow,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * What a price may not do quietly: bill paid tooling again, reach an approver with its cost
 * missing, or drop on the order below what was quoted. The rules themselves are proved in
 * apps/server/test/quote-requotes.test.ts and order-price-cuts.test.ts. Made-up ZZ data only.
 */

interface Setup {
  readonly settings: { readonly approval: Record<string, unknown> };
}

/** The approval settings are shared: held for the test, and put back whatever happens. */
let release: (() => void) | undefined;
let before: Record<string, unknown> | undefined;

/** The test user alone approves, everything needs approval, and margins under `minMarginPct`. */
async function approvalBy(request: APIRequestContext, minMarginPct: number) {
  if (!release) release = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  before ??= (await rpc<Setup>(request, "getQuotingSetup", null)).settings.approval;
  await rpc(request, "updateQuotingSettings", {
    settings: {
      approval: { required: "all", approvers: [TEST_EMAIL], autoApproveUnder: 0, minMarginPct },
    },
  });
}

test.afterEach(async ({ request }) => {
  try {
    if (before) await rpc(request, "updateQuotingSettings", { settings: { approval: before } });
  } finally {
    before = undefined;
    release?.();
    release = undefined;
  }
});

/** A quote with a $400 die billed once, at a typed $90 each for 500, sent to the customer. */
async function sentWithDie(request: APIRequestContext, title: string) {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "custom",
    customerCode: customer.code,
    title,
  });
  const { inputs } = await rpc<{ inputs: { board: ReadonlyArray<object> } }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...inputs,
      columns: { mode: "qty", values: [500] },
      board: inputs.board.map((line) => ({ ...line, costPerSheet: 1 })),
      tooling: [{ desc: "Cutting die", cost: 400, billing: "separate" }],
    },
    priceOverrides: { "500": 90 },
  });
  await rpc(request, "sendQuote", { quoteNo: quote.quoteNo, method: "phone", recipients: [] });
  return quote;
}

/** The number of the order a quote is converted to, at its only quantity. */
async function orderFrom(request: APIRequestContext, quoteNo: number) {
  const { breaks } = await rpc<{ breaks: ReadonlyArray<{ seq: number }> }>(request, "getQuote", {
    quoteNo,
  });
  const { salesOrderNo } = await rpc<{ salesOrderNo: number }>(request, "convertQuote", {
    quoteNo,
    order: { breakSeq: breaks[0]?.seq },
  });
  return salesOrderNo;
}

test("a requote at today's costs shows the old price, and doesn't bill a paid die again", async ({
  page,
  request,
}) => {
  const quote = await sentWithDie(request, "ZZ sleeve");
  const salesOrderNo = await orderFrom(request, quote.quoteNo);

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Requote" }).click();
  const dialog = page.getByRole("dialog", { name: `Requote ${quote.reference}` });
  await dialog.getByRole("radio", { name: /Today's costs/ }).check();
  await expect(dialog).toContainText("The price typed at 500 is not kept");
  await dialog.getByRole("button", { name: "Make new version" }).click();
  await expect(page).not.toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));

  await expect(page.getByText(/Tooling already paid on order/)).toContainText(
    `order ${salesOrderNo}: cutting die`,
  );
  await expect(priceRow(page, "500")).toContainText(/was \$90\.000?, [\d.]+% less/);
});

test("a requote started before the original was ordered doesn't bill the die again", async ({
  page,
  request,
}) => {
  await approvalBy(request, 0);
  const quote = await sentWithDie(request, "ZZ early requote");
  const requote = await rpc<{ quoteNo: number; reference: string }>(request, "requoteQuote", {
    quoteNo: quote.quoteNo,
    reason: "pricing",
    prices: "as_sent",
  });
  // The customer says yes to what they hold.
  await openQuote(page, quote);
  const inHand = page.getByText(/is being made from this one/);
  await expect(inHand).toContainText("it can still be won, lost or converted");
  const first = await orderFrom(request, quote.quoteNo);
  await page.reload();
  await expect(inHand).toBeVisible();
  await expect(inHand).not.toContainText("can still be");
  await page.goto(`/orders/${first}`);
  await expect(page.getByText("Cutting die").first()).toBeVisible({ timeout: 30_000 });

  // The new version, started before that, no longer charges for the die, and nor does its order.
  await openQuote(page, requote);
  await expect(page.getByText(/Tooling already paid on order/)).toContainText(
    `order ${first}: cutting die`,
  );
  const second = await orderFrom(request, requote.quoteNo);
  await page.goto(`/orders/${second}`);
  await expect(page.getByRole("row").filter({ hasText: "ZZ early requote" }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Cutting die")).toHaveCount(0);
});

test("an approver is told a margin can't be worked out, and approves that knowingly", async ({
  browser,
  page,
  request,
}) => {
  await approvalBy(request, 20);
  const rep = await pageAs(browser, ["sales"]);
  try {
    const customer = await newCustomer(request);
    // A box quoted before anybody has priced its board.
    const quote = await newQuote(rep.request, {
      quoteType: "slotted",
      customerCode: customer.code,
      title: "ZZ no board price",
    });
    await rpc(rep.request, "submitQuote", { quoteNo: quote.quoteNo });

    await openQuote(page, quote);
    const bar = page.getByRole("region", { name: "Approval" });
    const missing = bar.getByRole("alert", { name: "Cost missing" });
    await expect(missing).toContainText(
      "The margin can't be worked out: the material has no price",
    );
    await expect(bar).not.toContainText("at or above");
    await bar.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(missing).toContainText("Tick this to approve the quote without that cost.");
    await expect(bar).toContainText("Waiting for approval");
    await missing.getByRole("checkbox", { name: /Approve it anyway/ }).click();
    await bar.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(bar).toContainText("Approved without knowing the margin");
  } finally {
    await rep.context().close();
  }
});

test("a price cut on an order gives its reason, and waits for approval under the minimum margin", async ({
  browser,
  page,
  request,
}) => {
  await approvalBy(request, 0);
  const code = testCode();
  const tax = await newTaxCode(request);
  await rpc(request, "createCustomer", { code, name: `ZZ Cuts ${code}`, taxCode: tax.code });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ cut carton",
  });
  // Costs $1.00 and sells at $2.00.
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 500, totalCostPer1000: 1000, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });

  const rep = await pageAs(browser, ["sales"]);
  try {
    await rep.goto(`/orders/new?customer=${code}&spec=${specNo}`);
    const line = rep.getByRole("region", { name: "Line 1", exact: true });
    await line.getByLabel("Quantity", { exact: true }).fill("500", { timeout: 30_000 });
    await line.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(10));
    await expect(line.getByLabel("Price each")).toHaveValue("2");
    await expect(line.getByLabel(/^Why the price is below/)).toHaveCount(0);
    await line.getByLabel("Price each").fill("1.6");
    const why = line.getByLabel(/^Why the price is below \$2\.00/);
    await expect(why).toBeVisible();
    await rep.getByRole("button", { name: "Enter order" }).click();
    await expect(line.getByRole("alert")).toContainText("Say why the price is below");
    await why.fill("ZZ matched a rival");
    await rep.getByRole("button", { name: "Enter order" }).click();
    const heading = rep.getByRole("heading", { level: 1, name: /Order \d+ entered/ });
    await expect(heading).toBeVisible();
    const orderNo = Number(/\d+/.exec((await heading.textContent()) ?? "")?.[0]);

    // The order says so, and so does the approver's bell.
    await page.goto(`/orders/${orderNo}`);
    const cuts = page.getByRole("list", { name: "Prices below the quoted ones" });
    await expect(cuts).toContainText("ZZ matched a rival");
    await page.getByRole("button", { name: /^Notifications/ }).click();
    const news = page.getByRole("list", { name: "Notifications" });
    await expect(news.getByRole("button").filter({ hasText: `Order ${orderNo}` })).toContainText(
      "Price cut",
    );
    await page.keyboard.press("Escape");

    // Under the minimum margin, the line keeps its price until an approver agrees.
    await approvalBy(request, 25);
    await rep.goto(`/orders/${orderNo}`);
    await rep.getByRole("button", { name: "Actions for line 1" }).click();
    await rep.getByRole("menuitem", { name: "Amend quantity, date or price…" }).click();
    const amend = rep.getByRole("dialog", { name: "Amend line 1" });
    await amend.getByRole("radio", { name: "Another price" }).check();
    await amend.getByLabel("New price").fill("1.1");
    await amend.getByLabel(/^Why the price is below/).fill("ZZ one-off clearance");
    await amend.getByRole("button", { name: "Save amendment" }).click();
    await expect(amend).toBeHidden();
    const waiting = rep.getByTestId("price-change-notice");
    await expect(waiting).toContainText("Line 1: price cut awaiting approval");
    await expect(waiting.getByRole("button")).toHaveCount(0);
    const priceNow = async () =>
      (
        await rpc<{ lines: ReadonlyArray<{ price: number }> }>(request, "getSalesOrder", {
          orderNo,
        })
      ).lines.map((l) => l.price);
    expect(await priceNow()).toEqual([1.6]);

    await page.reload();
    const asked = page.getByTestId("price-change-notice");
    await expect(asked).toContainText("ZZ one-off clearance");
    await asked.getByRole("button", { name: "Approve price" }).click();
    await expect(asked).toHaveCount(0);
    expect(await priceNow()).toEqual([1.1]);
  } finally {
    await rep.context().close();
  }
});
