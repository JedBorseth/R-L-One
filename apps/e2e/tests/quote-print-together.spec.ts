import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  acquireQuotingSettingsLock,
  newCustomer,
  newQuote,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

/**
 * The ways into one customer's copy carrying several quotes (OrderlineBOX PCKp031): ticking
 * quotes on the quotes list, the customer record's Quotes tab, and the button on a quote's
 * copy; then the closing and terms, edited under Setup › Quoting rates and printed line for
 * line. Made-up ZZ customers, quotes and wording only.
 */

test.use({ storageState: STAFF_STATE });

/** Two quotes for one made-up customer and one for another, their titles sharing `tag`. */
async function quotesForTwoCustomers(request: APIRequestContext) {
  const tag = testCode(10);
  const a = await newCustomer(request);
  const b = await newCustomer(request);
  const make = (customerCode: string, title: string) =>
    newQuote(request, { quoteType: "partition", customerCode, title: `${tag} ${title}` });
  return {
    tag,
    a,
    b,
    a1: await make(a.code, "first"),
    a2: await make(a.code, "second"),
    b1: await make(b.code, "other customer"),
  };
}

const doc = (page: Page) => page.getByRole("article", { name: "Customer quotation" });

test("ticks quotes on the quotes list and prints one customer's together", async ({
  page,
  request,
}) => {
  const { tag, a, a1, a2, b1 } = await quotesForTwoCustomers(request);
  await page.goto(`/quotes?q=${tag}`);
  const pick = (reference: string) =>
    page.getByRole("checkbox", { name: `Pick quote ${reference} to print together` });
  await expect(pick(a1.reference)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Tick quotes for one customer to print them together/)).toBeVisible();

  // Quotes for two customers can't share a copy: the bar says so and won't print.
  await pick(a1.reference).check();
  await pick(b1.reference).check();
  const bar = page.getByRole("region", { name: "Print together" });
  await expect(bar).toContainText("2 different customers");
  await expect(bar.getByRole("button", { name: "Print together" })).toBeDisabled();

  await pick(b1.reference).uncheck();
  await pick(a2.reference).check();
  await expect(bar).toContainText(`2 quotes picked for ${a.name}`);
  await bar.getByRole("link", { name: "Print together" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/quotes/print\\?nos=${a1.quoteNo}(%2C|,)${a2.quoteNo}$`),
  );
  await expect(doc(page)).toContainText(a1.reference);
  await expect(doc(page)).toContainText(a2.reference);
  await expect(doc(page)).not.toContainText(b1.reference);
  // Save as PDF names the file after the tab: every quote on it, numbers and titles.
  await expect(page).toHaveTitle(`${a1.reference} - ${tag} first, ${a2.reference} - ${tag} second`);
});

test("prints a customer's open quotes together from the customer record", async ({
  page,
  request,
}) => {
  const { a, a1, a2 } = await quotesForTwoCustomers(request);
  await page.goto(`/customers/${a.code}`);
  await page.getByRole("tab", { name: /Quotes/ }).click();
  // Both open quotes start ticked.
  for (const q of [a1, a2]) {
    await expect(
      page.getByRole("checkbox", { name: `Pick quote ${q.reference} to print together` }),
    ).toBeChecked();
  }
  await page.getByRole("link", { name: "Print 2 quotes together" }).click();
  await expect(page).toHaveURL(/\/quotes\/print\?nos=/);
  await expect(doc(page)).toContainText(a1.reference);
  await expect(doc(page)).toContainText(a2.reference);
});

test("a quote's copy offers the customer's other quotes", async ({ page, request }) => {
  const { a1, a2 } = await quotesForTwoCustomers(request);
  await page.goto(`/quotes/${a1.quoteNo}/print`);
  const offer = page.getByRole("region", { name: "Add more quotes" });
  await expect(offer).toContainText("They have 1 other quote that can go on this document");
  await offer.getByRole("link", { name: "Add more quotes from this customer" }).click();
  await page.getByRole("combobox", { name: "Add another quote" }).click();
  await page.getByRole("option", { name: new RegExp(a2.reference) }).click();
  await expect(doc(page)).toContainText(a2.reference);
});

test.describe("quote terms", () => {
  // The terms are shared settings: hold the settings lock and put them back afterwards.
  test.describe.configure({ mode: "serial" });

  let release: (() => void) | undefined;
  let restore: { readonly terms: string; readonly closing: string } | undefined;

  test.afterEach(async ({ request }) => {
    try {
      if (restore) {
        const before = restore;
        restore = undefined;
        await rpc(request, "updateQuotingSettings", { settings: before });
      }
    } finally {
      release?.();
      release = undefined;
    }
  });

  test("edits the closing and terms and prints them line for line", async ({ page, request }) => {
    release = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
    const setup = await rpc<{ settings: { terms: string; closing: string } }>(
      request,
      "getQuotingSetup",
      null,
    );
    restore = { terms: setup.settings.terms, closing: setup.settings.closing };
    const customer = await newCustomer(request);
    const quote = await newQuote(request, {
      quoteType: "partition",
      customerCode: customer.code,
      title: "ZZ terms",
    });

    // From the copy, "Edit terms and closing" opens the editor at the terms.
    await page.goto(`/quotes/${quote.quoteNo}/print`);
    await page.getByRole("link", { name: "Edit terms and closing" }).click();
    await expect(page).toHaveURL(/\/setup\/quoting-rates#quote-terms$/);
    const terms = page.getByRole("textbox", { name: "Terms", exact: true });
    await expect(terms).toBeFocused({ timeout: 30_000 });

    const lines = [
      "ZZ first made-up term, long enough to wrap onto a second line on the printed page when it is set in small type.",
      "ZZ second made-up term.",
      "1. ZZ a numbered made-up term.",
    ];
    await terms.fill(`${lines.join("\n")}\n\nZZ closing paragraph of the terms.`);
    await page
      .getByRole("textbox", { name: "Closing (printed above the terms)" })
      .fill("ZZ questions line.\nZZ sign-off,\nZZ Made-up Person");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Quoting settings saved")).toBeVisible();

    await page.goto(`/quotes/${quote.quoteNo}/print`);
    const printed = doc(page);
    const termsBlock = printed.getByRole("region", { name: "Terms" });
    // Each line is a line of its own, whole.
    await expect(termsBlock.getByText(lines[0] ?? "", { exact: true })).toBeVisible();
    await expect(termsBlock.getByText("ZZ second made-up term.", { exact: true })).toBeVisible();
    await expect(
      termsBlock.getByText("ZZ a numbered made-up term.", { exact: true }),
    ).toBeVisible();
    await expect(termsBlock).toContainText("ZZ closing paragraph of the terms.");
    await expect(termsBlock).toContainText("Prices are valid until");
    const closing = printed.getByRole("region", { name: "Closing" });
    await expect(closing.getByText("ZZ sign-off,", { exact: true })).toBeVisible();
    await expect(closing.getByText("ZZ Made-up Person", { exact: true })).toBeVisible();
  });
});
