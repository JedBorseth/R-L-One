import { businessDaysFromToday } from "./dates.ts";
import { expect } from "./fixtures.ts";
import { customerQuote, openQuote, openQuoteTab, test } from "./quotes-helpers.ts";
import { openDialog, press, says } from "./screen.ts";

/** A price each: 3 decimals. */
const roundUnit = (v: number) => Math.round((v + Number.EPSILON) * 1000) / 1000;

test("requotes a sent quote with the customer's price increase, and tags the version approved", async ({
  page,
  rpc,
  raisePrices,
}) => {
  test.slow();
  const { customer, quote } = await customerQuote(rpc, "partition", { title: "ZZ history" });
  // Quoted a month ago and sent; an increase for this customer took effect today.
  await rpc.saveQuote({ quoteNo: quote.quoteNo, quoteDate: businessDaysFromToday(-30) });
  const sent = await rpc.sendQuote({
    quoteNo: quote.quoteNo,
    recipients: ["zz.buyer@example.com"],
  });
  await raisePrices(customer.code, 10);

  await openQuote(page, quote);
  const banner = page.getByRole("note", { name: "Price increase since this quote" });
  await says(banner, "+10%", "the quote itself is unchanged");
  const dialog = await openDialog(
    banner,
    "Requote with the increase",
    `Requote ${quote.reference}`,
  );
  await expect(dialog.getByRole("combobox", { name: "Why requote?" })).toHaveText("Price increase");
  await expect(
    dialog.getByRole("radio", { name: /The prices sent plus the price increase since \(\+10%\)/ }),
  ).toBeChecked();
  await expect(
    dialog.getByRole("radio", { name: /^The prices sent\b(?! plus)/ }),
  ).not.toBeChecked();
  await expect(dialog.getByRole("radio", { name: /Today's costs/ })).not.toBeChecked();
  await press(dialog, "Make new version");
  await expect(page).not.toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));

  // The new version starts at the prices sent plus 10%, each rounded as a unit price.
  const v2No = Number(new URL(page.url()).pathname.split("/").pop());
  const v2 = await rpc.getQuote({ quoteNo: v2No });
  const sentPrices = sent.breaks.filter((b) => b.quantity > 0);
  expect(sentPrices.length).toBeGreaterThan(0);
  expect(v2.breaks.filter((b) => b.quantity > 0).map((b) => b.unitPrice)).toEqual(
    sentPrices.map((b) => roundUnit(b.unitPrice! * 1.1)),
  );

  // Once the customer approves v2, the history tints and tags it on every version.
  await rpc.sendQuote({ quoteNo: v2No, recipients: [] });
  await rpc.setQuoteStatus({ quoteNo: v2No, status: "won" });
  await openQuote(page, quote);
  await openQuoteTab(page, "History");
  const versions = page.getByRole("list", { name: "Versions" }).getByRole("listitem");
  await expect(versions).toHaveCount(2);
  await says(versions.first(), "First quote", "Quoted", "Sent", `replaced by ${v2.reference}`);
  await says(versions.nth(1), "Approved by customer", "Price increase");
  await expect(versions.nth(1)).toHaveClass(/bg-success-soft/);
  // Replaced, so the banner is gone from the original.
  await expect(page.getByRole("note", { name: "Price increase since this quote" })).toHaveCount(0);
});
