import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { newCustomer, newQuote, openQuote, openQuoteTab, rpc } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

interface Break {
  readonly quantity: number;
  readonly unitPrice: number;
}
interface QuoteRead {
  readonly quoteNo: number;
  readonly reference: string;
  readonly breaks: ReadonlyArray<Break>;
}

/** rl-erp's unit price rounding: 3 decimals under $10, else cents. */
const roundUnit = (v: number) =>
  v < 10
    ? Math.round((v + Number.EPSILON) * 1000) / 1000
    : Math.round((v + Number.EPSILON) * 100) / 100;

const increasesToUndo: Array<number> = [];
test.afterAll(async ({ request }) => {
  for (const id of increasesToUndo) {
    await rpc(request, "undoPriceIncrease", { id }).catch(() => undefined);
  }
});

test("requotes a sent quote with the customer's price increase, and tags the version approved", async ({
  page,
  request,
}) => {
  test.slow();
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ history",
  });
  // Quoted a month ago and sent; an increase for this customer took effect today.
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    quoteDate: businessDaysFromToday(-30),
  });
  const sent = await rpc<QuoteRead>(request, "sendQuote", {
    quoteNo: quote.quoteNo,
    recipients: ["zz.buyer@example.com"],
  });
  const increase = await rpc<{ id: number }>(request, "savePriceIncrease", {
    kind: "customer",
    name: `ZZ requote increase ${customer.code}`,
    effectiveDate: businessToday(),
    defaultPct: 10,
    customers: [{ customerCode: customer.code, pct: 10, reason: "" }],
  });
  increasesToUndo.push(increase.id);
  await rpc(request, "applyPriceIncrease", { id: increase.id });

  await openQuote(page, quote);
  const banner = page.getByRole("note", { name: "Price increase since this quote" });
  await expect(banner).toContainText("+10%");
  await expect(banner).toContainText("the quote itself is unchanged");
  await banner.getByRole("button", { name: "Requote with the increase" }).click();

  const dialog = page.getByRole("dialog", { name: `Requote ${quote.reference}` });
  await expect(dialog.getByRole("combobox", { name: "Why requote?" })).toHaveText("Price increase");
  await expect(
    dialog.getByRole("radio", { name: /The prices sent plus the price increase since \(\+10%\)/ }),
  ).toBeChecked();
  await expect(
    dialog.getByRole("radio", { name: /^The prices sent\b(?! plus)/ }),
  ).not.toBeChecked();
  await expect(dialog.getByRole("radio", { name: /Today's costs/ })).not.toBeChecked();
  await dialog.getByRole("button", { name: "Make new version" }).click();
  await expect(page).not.toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));

  // The new version starts at the prices sent plus 10%, each rounded as a unit price.
  const v2No = Number(new URL(page.url()).pathname.split("/").pop());
  const v2 = await rpc<QuoteRead>(request, "getQuote", { quoteNo: v2No });
  const sentPrices = sent.breaks.filter((b) => b.quantity > 0);
  expect(sentPrices.length).toBeGreaterThan(0);
  expect(v2.breaks.filter((b) => b.quantity > 0).map((b) => b.unitPrice)).toEqual(
    sentPrices.map((b) => roundUnit(b.unitPrice * 1.1)),
  );

  // Once the customer approves v2, the history tints and tags it on every version.
  await rpc(request, "sendQuote", { quoteNo: v2No, recipients: [] });
  await rpc(request, "setQuoteStatus", { quoteNo: v2No, status: "won" });
  await openQuote(page, quote);
  await openQuoteTab(page, "History");
  const versions = page.getByRole("list", { name: "Versions" }).getByRole("listitem");
  await expect(versions).toHaveCount(2);
  await expect(versions.first()).toContainText("First quote");
  await expect(versions.first()).toContainText("Quoted");
  await expect(versions.first()).toContainText("Sent");
  await expect(versions.first()).toContainText(`replaced by ${v2.reference}`);
  await expect(versions.nth(1)).toContainText("Approved by customer");
  await expect(versions.nth(1)).toContainText("Price increase");
  await expect(versions.nth(1)).toHaveClass(/bg-success-soft/);
  // Replaced, so the banner is gone from the original.
  await expect(page.getByRole("note", { name: "Price increase since this quote" })).toHaveCount(0);
});
