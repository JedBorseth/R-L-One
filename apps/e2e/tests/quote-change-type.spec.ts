import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  newCustomer,
  newQuote,
  openQuote,
  openQuoteTab,
  priceOf,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

/**
 * Trays quoted as Custom (docs/quoting.md, "Every machine on a Custom quote" and "Changing a
 * quote's type"): its steps offer every machine, and it moves to the type it is, one from its
 * page or several from the list. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

/** A tray as an old quote was read in: the board only in words, two empty steps, typed prices. */
async function customTray(request: APIRequestContext, customerCode: string, title: string) {
  const quote = await newQuote(request, { quoteType: "custom", customerCode, title });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      style: "Tray",
      dims: { L: 16, W: 12, D: 3 },
      columns: { mode: "qty", values: [500, 1000] },
      board: [{ desc: "ZZ DW kraft" }],
      ops: [{}, {}],
      tooling: [{ desc: "ZZ jig", cost: 60, billing: "absorb" }],
    },
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    priceOverrides: { "500": 3.217, "1000": 2.85 },
  });
  return quote;
}

test("a Custom quote's steps offer every machine, and one with no rate says so", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  // Set up with no rate and no speed, as most of the real ones are.
  const code = testCode(6);
  const name = `ZZ saw ${code}`;
  await rpc(request, "createMachine", { code, description: name });
  const quote = await customTray(request, customer.code, `ZZ steps ${testCode()}`);
  await openQuote(page, quote);

  const centre = page.getByRole("combobox", { name: "Work centre" }).first();
  for (const machine of ["AOpack", "Guillotine", "Jumbo plain", "Sheeter", "Laminator"]) {
    await expect(centre.locator("option", { hasText: `${machine} · ` })).toHaveCount(1);
  }
  await expect(centre.locator("option", { hasText: `${name} · no rate yet` })).toHaveCount(1);

  await centre.selectOption({ label: `${name} · no rate yet` });
  await expect(page.getByText(`${name} has no rate yet`).first()).toBeVisible();
});

test("a tray moves to Trays from its page, and says what it leaves behind", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await customTray(request, customer.code, `ZZ tray ${testCode()}`);
  await openQuote(page, quote);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Change quote type" }).click();
  const dialog = page.getByRole("dialog", { name: `Change the type of quote ${quote.reference}` });
  const change = dialog.getByRole("listitem", { name: quote.reference });
  await expect(change).toContainText("→ Trays");
  await expect(change).toContainText("Tooling RL absorbs: ZZ jig, $60.00");
  await expect(change).toContainText("Typed prices stay: 500 at $3.217, 1,000 at $2.85");
  await dialog.getByRole("button", { name: "Change type" }).click();
  await expect(page.getByText(`Quote ${quote.reference} is now under Trays`)).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // The tray's own form, with the same prices.
  await expect(page.getByRole("combobox", { name: "Work centre" })).toHaveCount(0);
  // Machines most trays don't run on are a press away.
  const guillotine = page.getByRole("checkbox", { name: /^Guillotine/ });
  await expect(guillotine).toHaveCount(0);
  await page.getByRole("button", { name: "More machines" }).click();
  await expect(guillotine).toBeVisible();
  await expect(priceOf(page, "500")).toHaveValue(/^\$?3\.217$/);
  await expect(priceOf(page, "1,000")).toHaveValue(/^\$?2\.850?$/);
  await openQuoteTab(page, "History");
  await expect(page.getByText("Quote type changed")).toBeVisible();
});

test("several Custom trays are found under Trays and moved together from the list", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const tag = `ZZ trays ${testCode()}`;
  const a = await customTray(request, customer.code, `${tag} one`);
  const b = await customTray(request, customer.code, `${tag} two`);
  await page.goto(`/quotes?q=${encodeURIComponent(tag)}`);
  for (const q of [a, b]) {
    await page
      .getByRole("checkbox", { name: `Pick quote ${q.reference} to print together` })
      .check({ timeout: 30_000 });
  }
  await page.getByRole("button", { name: "Change type" }).click();
  const dialog = page.getByRole("dialog", { name: "Change the type of 2 quotes" });
  await expect(dialog.getByRole("listitem", { name: a.reference })).toContainText("→ Trays");
  await expect(dialog.getByRole("listitem", { name: b.reference })).toContainText("→ Trays");
  await dialog.getByRole("button", { name: "Change 2 quotes" }).click();
  await expect(page.getByText("2 quotes moved to their type")).toBeVisible();

  for (const q of [a, b]) {
    const now = await rpc<{ quoteType: string; breaks: Array<{ unitPrice: number }> }>(
      request,
      "getQuote",
      { quoteNo: q.quoteNo },
    );
    expect(now.quoteType).toBe("tray");
    expect(now.breaks.map((x) => x.unitPrice)).toEqual([3.217, 2.85]);
  }
});
