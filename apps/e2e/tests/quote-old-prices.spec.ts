import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  marginOf,
  newCustomer,
  newQuote,
  openQuote,
  openQuoteTab,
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

test("saves a quote with no cost, and says which box stops a save", async ({ page, request }) => {
  const quote = await newQuote(request, { quoteType: "custom", title: "ZZ no cost" });
  await openQuote(page, quote);
  const margin = marginOf(page, "1,000");
  const save = page.getByRole("button", { name: /^Save\b/ });
  const saved = page.getByRole("button", { name: "Saved", exact: true });
  await expect(margin).toHaveValue("no cost");
  // All of the words show in the box.
  expect(await margin.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

  // Nobody typed them, so they stop nothing, even once somebody has been in the box.
  const title = page.getByRole("textbox", { name: "Title: what is it?" });
  await margin.click();
  await title.fill("ZZ no cost, saved");
  await expect(margin).toHaveValue("no cost");
  await save.click();
  await expect(saved).toBeDisabled();
  await page.reload();
  await expect(title).toHaveValue("ZZ no cost, saved");

  // What somebody typed does, and the button says where and why.
  await title.fill("ZZ no cost, again");
  await margin.fill("abc");
  await save.click();
  await expect(page.getByText("Check Margin, 1,000 first")).toBeVisible();
  await expect(margin).toBeFocused();
  await expect(margin).toHaveValue("abc");
  await expect(page.getByRole("alert").filter({ hasText: `"abc" isn't a number` })).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await margin.fill("30");
  await save.click();
  await expect(saved).toBeDisabled();
});

test("counts a box that can't be read as unsaved, and keeps it until it is put right", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  await openQuote(page, quote);
  const panel = pricePanel(page);
  const margin = marginOf(page, "1,000");
  const unsaved = page.getByText("Unsaved changes");
  const save = page.getByRole("button", { name: /^Save\b/ });
  const saved = page.getByRole("button", { name: "Saved", exact: true });
  const stopped = page.getByText("Check Margin, 1,000 first");
  await expect(priceOf(page, "1,000")).toHaveValue(/^\$\d/);
  await expect(saved).toBeDisabled();

  // The only change on the quote, in each kind of number box: it is said, and Discard undoes it.
  for (const box of [
    priceOf(page, "1,000"),
    panel.getByRole("textbox", { name: "Quantity 1", exact: true }),
    panel.getByRole("textbox", { name: "Gross profit, all breaks" }),
    page.getByRole("textbox", { name: "Partition height" }),
    margin,
  ]) {
    const was = await box.inputValue();
    await box.fill("abc");
    await box.blur();
    await expect(unsaved).toBeVisible();
    await expect(save).toBeEnabled();
    await page.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(box).toHaveValue(was);
    await expect(unsaved).toHaveCount(0);
    await expect(saved).toBeDisabled();
  }

  // Ctrl+S says what Save does, though nothing else on the quote has changed.
  await margin.fill("abc");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(stopped).toBeVisible();
  await expect(margin).toBeFocused();
  await expect(stopped).toHaveCount(0, { timeout: 10_000 });

  // Another tab neither loses it nor saves around it: Save goes back to the box. The note beside
  // the box goes and comes with it.
  const note = page.getByRole("alert").filter({ hasText: `"abc" isn't a number` });
  await expect(note).toBeVisible();
  await openQuoteTab(page, "Board and costing");
  await expect(margin).toBeHidden();
  await expect(note).toBeHidden();
  await expect(unsaved).toBeVisible();
  await save.click();
  await expect(stopped).toBeVisible();
  await expect(margin).toBeFocused();
  await expect(margin).toHaveValue("abc");
  await expect(note).toBeVisible();

  // Leaving asks, and doesn't offer a save that can't happen.
  await page.getByRole("link", { name: "All quotes" }).click();
  const leave = page.getByRole("dialog", { name: "Leave without saving?" });
  await expect(leave).toContainText("can't be used");
  await expect(leave.getByRole("button", { name: "Save and leave" })).toHaveCount(0);
  await leave.getByRole("button", { name: "Stay" }).click();
  await expect(leave).toHaveCount(0);

  await margin.fill("35");
  await save.click();
  await expect(saved).toBeDisabled();
  await expect(unsaved).toHaveCount(0);

  // Nor does a note stay over the page's header once its box has scrolled under it.
  await page.setViewportSize({ width: 1280, height: 500 });
  const height = page.getByRole("textbox", { name: "Partition height" });
  const scrollItTo = (y: number) =>
    height.evaluate((el, to) => window.scrollBy(0, el.getBoundingClientRect().top - to), y);
  const sizeNote = page.getByRole("alert").filter({ hasText: `"abc" isn't a size` });
  await height.fill("abc");
  await height.blur();
  await scrollItTo(250);
  await expect(sizeNote).toBeVisible();
  const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
  await scrollItTo(title.y);
  await expect(sizeNote).toBeHidden();
  await scrollItTo(250);
  await expect(sizeNote).toBeVisible();
});

test("refuses a number a box can't have, and leaves the prices as they were", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  await openQuote(page, quote);
  const save = page.getByRole("button", { name: /^Save\b/ });
  const quantity = pricePanel(page).getByRole("textbox", { name: "Quantity 1", exact: true });
  await expect(priceOf(page, "1,000")).toHaveValue(/^\$\d/);
  const was = await quantity.inputValue();

  // Key by key, as it is typed: the "2" on the way to 2.5 is not left as the quantity.
  await quantity.click();
  await quantity.press("ControlOrMeta+a");
  await quantity.pressSequentially("2.5");
  // It says why once the box is left, not half way through a number.
  await quantity.press("Tab");
  await expect(
    page.getByRole("alert").filter({ hasText: "Enter a whole number, without parts." }),
  ).toBeVisible();
  await expect(priceOf(page, was)).toHaveValue(/^\$\d/);
  await expect(priceOf(page, "2")).toHaveCount(0);
  await page.getByRole("textbox", { name: "Title: what is it?" }).fill("ZZ half a box");
  await expect(quantity).toHaveValue("2.5");
  await save.click();
  await expect(page.getByText("Check Quantity 1 first")).toBeVisible();
  await quantity.fill(was);

  // A margin past what one can be stays as typed and says so; the price does not move.
  const price = priceOf(page, "1,000");
  const priced = await price.inputValue();
  const margin = marginOf(page, "1,000");
  await margin.click();
  await margin.press("ControlOrMeta+a");
  await margin.pressSequentially("1000");
  // Not with Tab: that enters the price, which then shows without its dollar sign.
  await margin.blur();
  await expect(page.getByRole("alert").filter({ hasText: "from 0 to 95%" })).toBeVisible();
  await expect(price).toHaveValue(priced);
  await expect(margin).toHaveValue("1000");
  await margin.fill("30");
  await expect(margin).not.toHaveAttribute("aria-invalid", "true");
  await save.click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
});
