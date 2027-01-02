import type { Browser, Page } from "@playwright/test";
import { canSeedSql, sql } from "./db.ts";
import { expect, rpcOf, test } from "./fixtures.ts";
import { pressUntil, signedInAs } from "./office-helpers.ts";
import { acquireQuotingSettingsLock, newQuote } from "./quotes-helpers.ts";
import { closeWith, customerNamed } from "./records.ts";
import { press } from "./screen.ts";

/**
 * Each person arranges their own dashboard (Customize: show, hide, reorder, reset to the
 * role's default), and the sales panels: quotes ready to send, lead times and the quote
 * follow-ups due. Made-up ZZ data only.
 */
test.use({ viewport: { width: 1600, height: 1000 } });

/** A sales rep of a test's own, so arranging their dashboard affects no other test. */
async function salesRep(browser: Browser, name: string): Promise<Page> {
  const page = await signedInAs(browser, `zz-e2e-${name}@rlpackaging.ca`, ["sales"]);
  // A retry starts from the default.
  await rpcOf(page.request).setMyDashboard({ dashboard: "sales", panels: null });
  return page;
}

const customizing = (page: Page, dashboard: string) =>
  pressUntil(
    page,
    "Customize",
    page.getByRole("dialog", { name: `Customize your ${dashboard} dashboard` }),
  );

const panel = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });

const panelHeadings = (page: Page) =>
  page.getByTestId("dashboard-panels").getByRole("heading", { level: 2 });

test("a sales rep hides, adds and moves panels, and goes back to the default", async ({
  browser,
}) => {
  const page = await salesRep(browser, "custom-dashboard");
  await page.goto("/");
  // The sales default puts the rep's orders this week first, then the quotes to chase and to
  // send, and the lead times. (This rep has no rep code: "Orders this week" is everyone's.)
  for (const name of [
    "Orders this week",
    "Orders I'm following",
    "Quote follow-ups",
    "Ready to send",
    "Lead times",
    "Orders taken",
  ]) {
    await expect(panel(page, name)).toBeVisible();
  }
  await expect(panel(page, "Production load")).toHaveCount(0);

  const dialog = await customizing(page, "Sales");
  // Nothing is set yet, so there is no default to go back to.
  await expect(dialog.getByRole("button", { name: "Reset to the Sales default" })).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /^Orders taken/ }).click();
  await dialog.getByRole("checkbox", { name: /^Production load/ }).click();
  // Lead times to just under Waiting on you (above Board decisions sent back, too).
  for (let i = 0; i < 8; i++) await press(dialog, "Move Lead times up");
  await expect(dialog.getByRole("button", { name: "Move Waiting on you up" })).toBeDisabled();
  await closeWith(dialog, "Save");

  const asArranged = async () => {
    await expect(panel(page, "Production load")).toBeVisible();
    await expect(panel(page, "Orders taken")).toHaveCount(0);
    await expect(panelHeadings(page).nth(1)).toHaveText("Lead times");
  };
  await asArranged();
  // Kept in their preferences: still so after a reload.
  await page.reload();
  await asArranged();

  await customizing(page, "Sales");
  await closeWith(dialog, "Reset to the Sales default");
  await expect(panel(page, "Orders taken")).toBeVisible();
  await expect(panel(page, "Production load")).toHaveCount(0);
  // Board decisions sent back comes first when another test has left one sent back.
  await expect(
    panelHeadings(page).filter({ hasNotText: "Board decisions sent back" }).nth(1),
  ).toHaveText("Orders this week");
  await page.context().close();
});

test("Customize offers only the panels someone may see", async ({ pageAs }) => {
  const page = await pageAs(["shopfloor"]);
  await page.goto("/");
  const dialog = await customizing(page, "Shop floor");
  await expect(dialog.getByRole("checkbox", { name: /^Shortcuts/ })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: /^Production load/ })).toBeChecked();
  // No selling prices, and they send no quotes: not offered.
  for (const panel of [/^Net sales/, /^Order intake/, /^Ready to send/, /^Quote follow-ups/]) {
    await expect(dialog.getByRole("checkbox", { name: panel })).toHaveCount(0);
  }
  await closeWith(dialog, "Cancel");
});

test("Ready to send lists your own quotes, or everyone's, and remembers which", async ({
  browser,
  rpc,
}) => {
  const customerCode = await customerNamed(rpc, "ZZ Quotes");
  const page = await salesRep(browser, "ready-to-send");
  // Under the settings lock, so no other test turns approval on meanwhile.
  const release = await acquireQuotingSettingsLock();
  try {
    const mine = await newQuote(rpcOf(page.request), {
      quoteType: "partition",
      customerCode,
      title: "ZZ mine to send",
    });
    // Started by someone else (the staff user).
    const theirs = await newQuote(rpc, {
      quoteType: "partition",
      customerCode,
      title: "ZZ theirs to send",
    });
    await page.goto("/?dashboard=sales");
    const ready = page.getByRole("list", { name: "Quotes ready to send" });
    const ours = ready.getByRole("link", { name: new RegExp(mine.reference) });
    const others = ready.getByRole("link", { name: new RegExp(theirs.reference) });
    const whose = page.getByRole("radiogroup", { name: "Whose quotes" });
    await expect(ours).toBeVisible();
    // Your own by default, like Quote follow-ups.
    await expect(whose.getByRole("radio", { name: "Mine" })).toBeChecked();
    await expect(others).toHaveCount(0);
    await expect(page.getByText(/^\d+ quotes? of yours approved/)).toBeVisible();

    await whose.getByRole("radio", { name: "Everyone" }).click();
    await expect(others).toBeVisible();
    await expect(ours).toBeVisible();

    // Remembered for this person.
    await page.reload();
    await expect(whose.getByRole("radio", { name: "Everyone" })).toBeChecked();
    await expect(others).toBeVisible();

    await whose.getByRole("radio", { name: "Mine" }).click();
    await expect(others).toHaveCount(0);
    await expect(ours).toBeVisible();
  } finally {
    release();
    await page.context().close();
  }
});

test("a quote ready to send, then due its first and second follow-ups", async ({ page, rpc }) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const customerCode = await customerNamed(rpc, "ZZ Quotes");
  // Under the settings lock, so no other test turns approval on meanwhile.
  const release = await acquireQuotingSettingsLock();
  const ready = page.getByRole("list", { name: "Quotes ready to send" });
  let quote: Awaited<ReturnType<typeof newQuote>>;
  try {
    quote = await newQuote(rpc, {
      quoteType: "partition",
      customerCode,
      title: "ZZ ready",
    });
    await page.goto("/?dashboard=sales");
    await ready.getByRole("link", { name: new RegExp(quote.reference) }).click();
    await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
    await rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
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
  await expect(ready.or(page.getByText("No quote is waiting to go out."))).toBeVisible();
  await expect(ready.getByText(quote.reference)).toHaveCount(0);
  const due = (round: RegExp) =>
    page
      .getByRole("region", { name: round })
      .getByRole("link", { name: new RegExp(quote.reference) });
  await expect(due(/^First follow-up/)).toBeVisible();
  await expect(due(/^Second follow-up/)).toBeVisible();
  await due(/^Second follow-up/).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.quoteNo}$`));
});
