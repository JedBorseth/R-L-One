import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  marginOf,
  newCustomer,
  newQuote,
  openQuote,
  priceOf,
  pricePanel,
  priceRow,
  sendButton,
} from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** A typed price never changes by itself, so the quote says when it is older than the job. */
test("says a typed price is old once the size changes, and recalculates it when asked", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  await openQuote(page, quote);
  const price = priceOf(page, "1,000");
  const row = priceRow(page, "1,000");
  const check = pricePanel(page).getByRole("note", { name: "Check the prices" });
  await expect(price).toHaveValue(/^\$\d/);

  await price.fill("9");
  await price.blur();
  await expect(row).toContainText("typed");
  await expect(page.getByText("still the old one")).toHaveCount(0);

  // The size changes: the price stays, and says it is the old one.
  const height = page.getByRole("textbox", { name: "Partition height" });
  await height.fill("20");
  await expect(price).toHaveValue(/^\$9\.00/);
  await expect(row).toContainText("old, typed");
  await expect(check).toContainText("still the old one: 1,000 at $9.00");

  // Said again after a save, and before it is sent.
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  await expect(check).toContainText("still the old one");
  await sendButton(page).click();
  const send = page.getByRole("dialog", { name: `Send quote ${quote.reference}` });
  await expect(send.getByRole("note", { name: "Check the prices" })).toContainText(
    "still the old one",
  );
  await page.keyboard.press("Escape");
  await expect(send).toHaveCount(0);

  // Kept, it is good for the quote as it is now; the next change makes it old again.
  await check.getByRole("button", { name: "Keep the price" }).click();
  await expect(row).not.toContainText("old, typed");
  await height.fill("22");
  await expect(row).toContainText("old, typed");
  await check.getByRole("button", { name: "Recalculate it" }).click();
  await expect(price).not.toHaveValue(/^\$9\.00/);
  await expect(row).not.toContainText("typed");
});

test("says no cost, and a bigger quantity that costs more each", async ({ page }) => {
  await page.goto("/quotes/new");
  await page.getByRole("button", { name: /^Custom \(free-form\)/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const check = pricePanel(page).getByRole("note", { name: "Check the prices" });

  // Nothing is on it yet: its price is the order minimum, with no cost behind it.
  await expect(marginOf(page, "1,000")).toHaveValue("no cost");
  await expect(check).toContainText("No cost is worked out");
  await page.getByRole("textbox", { name: "$ per sheet" }).fill("2");
  await expect(marginOf(page, "1,000")).toHaveValue(/%$/);
  await expect(page.getByText("No cost is worked out")).toHaveCount(0);

  await priceOf(page, "500").fill("5");
  await priceOf(page, "1,000").fill("6");
  await priceOf(page, "1,000").blur();
  await expect(check).toContainText(
    /A bigger quantity costs more each than a smaller one: .*1,000 at \$6\.00/,
  );
});
