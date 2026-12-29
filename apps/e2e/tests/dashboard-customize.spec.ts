import { type Browser, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE, signIn } from "./auth.ts";
import { canSeedSql, sql } from "./db.ts";
import { acquireQuotingSettingsLock, newCustomer, newQuote, rpc } from "./quotes-helpers.ts";

/**
 * Each person arranges their own dashboard (Customize: show, hide, reorder, reset to the
 * role's default), and the sales panels: quotes ready to send, lead times and the quote
 * follow-ups due. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1600, height: 1000 } });

/** A sales rep of this test's own, so arranging their dashboard affects no other test. */
async function salesRep(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signIn(page.request, "zz-e2e-custom-dashboard@rlpackaging.ca", ["sales"]);
  // A retry starts from the default.
  await rpc(page.request, "setMyDashboard", { dashboard: "sales", panels: null });
  return page;
}

const panelHeadings = (page: Page) =>
  page.getByTestId("dashboard-panels").getByRole("heading", { level: 2 });

test("a sales rep hides, adds and moves panels, and goes back to the default", async ({
  browser,
}) => {
  const page = await salesRep(browser);
  try {
    await page.goto("/");
    // The sales default puts the rep's orders this week first, then the quotes to chase and to
    // send, and the lead times. (This rep has no rep code: "Orders this week" is everyone's.)
    for (const panel of [
      "Orders this week",
      "Orders I'm following",
      "Quote follow-ups",
      "Ready to send",
      "Lead times",
      "Orders taken",
    ]) {
      await expect(page.getByRole("heading", { level: 2, name: panel })).toBeVisible({
        timeout: 15_000,
      });
    }
    await expect(page.getByRole("heading", { level: 2, name: "Production load" })).toHaveCount(0);

    const dialog = page.getByRole("dialog", { name: "Customize your Sales dashboard" });
    await expect(async () => {
      await page.getByRole("button", { name: "Customize" }).click();
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass();
    // Nothing is set yet, so there is no default to go back to.
    await expect(dialog.getByRole("button", { name: "Reset to the Sales default" })).toBeDisabled();
    await dialog.getByRole("checkbox", { name: /^Orders taken/ }).click();
    await dialog.getByRole("checkbox", { name: /^Production load/ }).click();
    // Lead times to just under Waiting on you (above Board decisions sent back, too).
    for (let i = 0; i < 8; i++) {
      await dialog.getByRole("button", { name: "Move Lead times up" }).click();
    }
    await expect(dialog.getByRole("button", { name: "Move Waiting on you up" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page.getByRole("heading", { level: 2, name: "Production load" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Orders taken" })).toHaveCount(0);
    await expect(panelHeadings(page).nth(1)).toHaveText("Lead times");

    // Kept in their preferences: still so after a reload.
    await page.reload();
    await expect(page.getByRole("heading", { level: 2, name: "Production load" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("heading", { level: 2, name: "Orders taken" })).toHaveCount(0);
    await expect(panelHeadings(page).nth(1)).toHaveText("Lead times");

    await expect(async () => {
      await page.getByRole("button", { name: "Customize" }).click();
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass();
    await dialog.getByRole("button", { name: "Reset to the Sales default" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 2, name: "Orders taken" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Production load" })).toHaveCount(0);
    // Board decisions sent back comes first when another test has left one sent back.
    await expect(
      panelHeadings(page).filter({ hasNotText: "Board decisions sent back" }).nth(1),
    ).toHaveText("Orders this week");
  } finally {
    await page.context().close();
  }
});

test("Customize offers only the panels someone may see", async ({ browser }) => {
  const page = await pageAs(browser, ["shopfloor"]);
  try {
    await page.goto("/");
    const dialog = page.getByRole("dialog", { name: "Customize your Shop floor dashboard" });
    await expect(async () => {
      await page.getByRole("button", { name: "Customize" }).click();
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(dialog.getByRole("checkbox", { name: /^Shortcuts/ })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: /^Production load/ })).toBeChecked();
    // No selling prices, and they send no quotes: not offered.
    for (const panel of [/^Net sales/, /^Order intake/, /^Ready to send/, /^Quote follow-ups/]) {
      await expect(dialog.getByRole("checkbox", { name: panel })).toHaveCount(0);
    }
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("Ready to send lists your own quotes, or everyone's, and remembers which", async ({
  browser,
  request,
}) => {
  const customer = await newCustomer(request);
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signIn(page.request, "zz-e2e-ready-to-send@rlpackaging.ca", ["sales"]);
  await rpc(page.request, "setMyDashboard", { dashboard: "sales", panels: null });
  // Under the settings lock, so no other test turns approval on meanwhile.
  const release = await acquireQuotingSettingsLock();
  try {
    const mine = await newQuote(page.request, {
      quoteType: "partition",
      customerCode: customer.code,
      title: "ZZ mine to send",
    });
    // Started by someone else (the staff user).
    const theirs = await newQuote(request, {
      quoteType: "partition",
      customerCode: customer.code,
      title: "ZZ theirs to send",
    });
    await page.goto("/?dashboard=sales");
    const ready = page.getByRole("list", { name: "Quotes ready to send" });
    const whose = page.getByRole("radiogroup", { name: "Whose quotes" });
    await expect(ready.getByRole("link", { name: new RegExp(mine.reference) })).toBeVisible({
      timeout: 15_000,
    });
    // Your own by default, like Quote follow-ups.
    await expect(whose.getByRole("radio", { name: "Mine" })).toBeChecked();
    await expect(ready.getByRole("link", { name: new RegExp(theirs.reference) })).toHaveCount(0);
    await expect(page.getByText(/^\d+ quotes? of yours approved/)).toBeVisible();

    await whose.getByRole("radio", { name: "Everyone" }).click();
    await expect(ready.getByRole("link", { name: new RegExp(theirs.reference) })).toBeVisible({
      timeout: 15_000,
    });
    await expect(ready.getByRole("link", { name: new RegExp(mine.reference) })).toBeVisible();

    // Remembered for this person.
    await page.reload();
    await expect(whose.getByRole("radio", { name: "Everyone" })).toBeChecked({ timeout: 15_000 });
    await expect(ready.getByRole("link", { name: new RegExp(theirs.reference) })).toBeVisible({
      timeout: 15_000,
    });

    await whose.getByRole("radio", { name: "Mine" }).click();
    await expect(ready.getByRole("link", { name: new RegExp(theirs.reference) })).toHaveCount(0);
    await expect(ready.getByRole("link", { name: new RegExp(mine.reference) })).toBeVisible();
  } finally {
    release();
    await context.close();
  }
});

test("a quote ready to send, then due its first and second follow-ups", async ({
  page,
  request,
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const customer = await newCustomer(request);
  // Under the settings lock, so no other test turns approval on meanwhile.
  const release = await acquireQuotingSettingsLock();
  let quote: Awaited<ReturnType<typeof newQuote>>;
  try {
    quote = await newQuote(request, {
      quoteType: "partition",
      customerCode: customer.code,
      title: "ZZ ready",
    });
    await page.goto("/?dashboard=sales");
    const ready = page.getByRole("list", { name: "Quotes ready to send" });
    await expect(ready.getByRole("link", { name: new RegExp(quote.reference) })).toBeVisible({
      timeout: 15_000,
    });
    await ready.getByRole("link", { name: new RegExp(quote.reference) }).click();
    await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
    await rpc(request, "sendQuote", { quoteNo: quote.quoteNo, recipients: [] });
  } finally {
    release();
  }

  // Sending raised two follow-ups for its author; make both due.
  await sql(
    `UPDATE crm_tasks SET due_on = current_date - 1
     WHERE quote_id = (SELECT id FROM quotes WHERE quote_no = $1)`,
    [quote.quoteNo],
  );
  await page.goto("/?dashboard=sales");
  await expect(
    page
      .getByRole("list", { name: "Quotes ready to send" })
      .or(page.getByText("No quote is waiting to go out.")),
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("list", { name: "Quotes ready to send" }).getByText(quote.reference),
  ).toHaveCount(0);
  for (const round of [/^First follow-up/, /^Second follow-up/]) {
    const group = page.getByRole("region", { name: round });
    await expect(group.getByRole("link", { name: new RegExp(quote.reference) })).toBeVisible();
  }
  await page
    .getByRole("region", { name: /^Second follow-up/ })
    .getByRole("link", { name: new RegExp(quote.reference) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
});
