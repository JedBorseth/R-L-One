import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  acquireQuotingSettingsLock,
  boardOnFile,
  newCustomer,
  newQuote,
  openQuote,
  openQuoteTab,
  type QuoteRef,
  retirePriceBook,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Which ink colours a quote prints (docs/quoting.md, "Ink colours"): named one by one on the
 * quote, stock or custom, and carried to the customer's copy and the item. Made-up ZZ data only.
 */

const colours = (page: Page) => page.getByRole("list", { name: "Print colours" });
const add = (page: Page) => page.getByRole("button", { name: "Add a colour" });

async function save(page: Page, quote: QuoteRef) {
  await page.getByRole("button", { name: /^Save\b/ }).click();
  await expect(page.getByText(`Quote ${quote.reference} saved`)).toBeVisible();
}

test("colours are named on the quote, and print on the customer's copy and the item", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { grade, book } = await boardOnFile(request);
  // A stock ink of our own, suggested while typing.
  const ink = `ZZ Ink ${testCode()}`;
  const inkCode = testCode(12);
  await rpc(request, "upsertReferenceCode", { kind: "ink", code: inkCode, description: ink });
  try {
    const customer = await newCustomer(request);
    const quote = await newQuote(request, {
      quoteType: "slotted",
      customerCode: customer.code,
      title: "ZZ named colours",
    });
    await rpc(request, "saveQuote", {
      quoteNo: quote.quoteNo,
      inputs: {
        board: {
          wall: "SW",
          flute: "C",
          grade,
          liner: "kraft",
          upgrades: {},
          supplier: book,
        },
        machines: { gluing: true, jumboprint: true },
        // As every quote saved before colours had names: only how many.
        print: { colours: 2, coverage: 25, plateCost: 0 },
        columns: { mode: "qty", values: [1000, 2500] },
      },
    });

    await openQuote(page, quote);
    const list = colours(page);
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(page.getByLabel("Colour 1", { exact: true })).toHaveValue("");
    // Opening it changes nothing.
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();

    await expect(page.locator(`datalist option[value="${ink}"]`)).toHaveCount(1);
    await page.getByLabel("Colour 1", { exact: true }).fill("Black");
    await page.getByLabel("Colour 2", { exact: true }).fill("PMS 186 red");
    await page.getByLabel("Ink for colour 2").selectOption("custom");
    // Where each swatch's colour came from is said, never only shown.
    await expect(page.getByLabel("Swatch for colour 2: red, from the name")).toBeAttached();

    await add(page).click();
    const third = page.getByLabel("Colour 3", { exact: true });
    await expect(third).toBeFocused();
    await third.fill("ZZ 300");
    await expect(page.getByLabel("Swatch for colour 3: no colour picked")).toBeAttached();
    await page.getByLabel("Swatch for colour 3: no colour picked").fill("#005eb8");
    await expect(page.getByLabel("Swatch for colour 3: picked on this quote")).toHaveValue(
      "#005eb8",
    );
    // Another name drops the colour picked for the old one; a stock ink is marked Stock.
    await page.getByLabel("Ink for colour 3").selectOption("custom");
    await third.fill(ink);
    await expect(page.getByLabel("Swatch for colour 3: no colour picked")).toBeAttached();
    await expect(page.getByLabel("Ink for colour 3")).toHaveValue("stock");
    for (let n = 4; n <= 6; n++) await add(page).click();
    await expect(add(page)).toBeDisabled();
    for (let n = 6; n >= 4; n--) {
      await page.getByRole("button", { name: `Remove colour ${n}`, exact: true }).click();
    }
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await save(page, quote);

    await page.reload();
    await expect(colours(page).getByRole("listitem")).toHaveCount(3);
    await expect(page.getByLabel("Colour 1", { exact: true })).toHaveValue("Black");
    await expect(page.getByLabel("Colour 2", { exact: true })).toHaveValue("PMS 186 red");
    await expect(page.getByLabel("Ink for colour 2")).toHaveValue("custom");
    await expect(page.getByLabel("Colour 3", { exact: true })).toHaveValue(ink);

    const named = `3 colours: Black, PMS 186 red, ${ink}`;
    await page.goto(`/quotes/${quote.quoteNo}/print`);
    const table = page.getByRole("article", { name: "Customer quotation" }).getByRole("table");
    await expect(table).toContainText(`Printed ${named} (25% coverage)`, { timeout: 15_000 });
    await expect(table.getByRole("cell", { name: named, exact: true })).toHaveCount(1);
    // Whether an ink is custom is our cost, not the customer's business.
    await expect(table).not.toContainText(/custom/i);

    await openQuote(page, quote);
    await page.getByRole("button", { name: "Convert to order" }).click();
    const dialog = page.getByRole("dialog", {
      name: `Convert quote ${quote.reference} to an item`,
    });
    await expect(dialog.getByText(`Printed ${named}.`)).toBeVisible();
    await dialog.getByRole("textbox", { name: "Customer PO / reference" }).fill("ZZ-PO-INK");
    await dialog.getByRole("button", { name: "Create item and order" }).click();
    const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
    await expect(banner).toBeVisible({ timeout: 30_000 });
    const [, specNo, orderNo] =
      /item (\S+) with order (\d+)/.exec((await banner.textContent()) ?? "") ?? [];

    // The item lists them by name, and its internal notes say which is custom.
    await page.goto(`/specs/${specNo}`);
    await expect(page.locator("dd").filter({ hasText: named })).toBeVisible();
    const spec = await rpc<{ internalNotes: string }>(request, "getSpec", { specNo });
    expect(spec.internalNotes).toContain("PMS 186 red (custom ink)");
    // So does the job sheet, where it said "Colour 1, Colour 2" before.
    const order = await rpc<{ lines: ReadonlyArray<{ worksOrderNo: number | null }> }>(
      request,
      "getSalesOrder",
      { orderNo: Number(orderNo) },
    );
    await page.goto(`/production/${order.lines[0]?.worksOrderNo}/print`);
    await expect(page.getByText(`Black, PMS 186 red, ${ink}`, { exact: true }).first()).toBeVisible(
      { timeout: 30_000 },
    );
  } finally {
    await rpc(request, "setReferenceCodeActive", { kind: "ink", code: inkCode, active: false });
    await retirePriceBook(request, book);
  }
});

test("a custom ink adds the set-up from Quoting rates, as a line of the costs", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const release = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  const { grade, book } = await boardOnFile(request);
  const setup = await rpc<{ rates: Record<string, unknown> }>(request, "getQuotingSetup", null);
  try {
    const customer = await newCustomer(request);
    const quote = await newQuote(request, { quoteType: "slotted", customerCode: customer.code });
    await rpc(request, "saveQuote", {
      quoteNo: quote.quoteNo,
      inputs: {
        board: {
          wall: "SW",
          flute: "C",
          grade,
          liner: "kraft",
          upgrades: {},
          supplier: book,
        },
        machines: { jumboprint: true },
        print: { colours: 1, coverage: 25, plateCost: 0 },
        columns: { mode: "qty", values: [1000] },
      },
    });
    await openQuote(page, quote);
    const row = page.getByRole("row").filter({ hasText: "Custom ink set-up" });
    await page.getByLabel("Colour 1", { exact: true }).fill("ZZ 300");
    await page.getByLabel("Ink for colour 1").selectOption("custom");
    // With no charge set the row says only that it is a custom ink, and the costs have no line.
    await expect(colours(page).getByText("Custom ink", { exact: true })).toBeVisible();
    await openQuoteTab(page, "Board and costing");
    await expect(page.getByRole("row").filter({ hasText: "Set-up charge" })).toBeVisible();
    await expect(row).toHaveCount(0);
    await save(page, quote);

    await page.goto("/setup/quoting-rates");
    const panel = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: /Slotted boxes/ }) });
    const rate = panel.getByRole("textbox", { name: "Custom ink set-up, each" });
    await expect(rate).toHaveValue("0", { timeout: 30_000 });
    await rate.fill("60");
    await panel.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("rates saved").first()).toBeVisible();

    await openQuote(page, quote);
    await expect(colours(page)).toContainText("$60.00 ink set-up");
    // $60 over 1,000 boxes.
    await openQuoteTab(page, "Board and costing");
    await expect(row).toContainText("1 × $60.00");
    await expect(row).toContainText("$0.06");
    await openQuoteTab(page, "Quote");
    await page.getByLabel("Ink for colour 1").selectOption("stock");
    await openQuoteTab(page, "Board and costing");
    await expect(page.getByRole("row").filter({ hasText: "Set-up charge" })).toBeVisible();
    await expect(row).toHaveCount(0);
  } finally {
    await rpc(request, "setQuotingRates", {
      ratesKey: "boxes",
      value: setup.rates.boxes ?? {},
    });
    release();
    await retirePriceBook(request, book);
  }
});
