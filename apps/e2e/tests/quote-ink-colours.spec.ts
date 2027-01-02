import type { Page } from "@playwright/test";
import { expect } from "./fixtures.ts";
import {
  boardOnFile,
  converted,
  customerQuote,
  openConvert,
  openQuote,
  openQuoteTab,
  type QuoteRef,
  quantities,
  quoteCopy,
  test,
  testCode,
} from "./quotes-helpers.ts";
import { addCode } from "./records.ts";
import { fillIn, panelNamed, press, rowWith, says, shows } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * Which ink colours a quote prints (docs/quoting.md, "Ink colours"): named one by one on the
 * quote, stock or custom, and carried to the customer's copy and the item. Made-up ZZ data only.
 */

const colours = (page: Page) => page.getByRole("list", { name: "Print colours" });
const add = (page: Page) => page.getByRole("button", { name: "Add a colour" });

async function save(page: Page, quote: QuoteRef) {
  await press(page, /^Save\b/);
  await shows(page, `Quote ${quote.reference} saved`);
}

test("colours are named on the quote, and print on the customer's copy and the item", async ({
  page,
  rpc,
  retireLater,
}) => {
  const { board, book } = await boardOnFile(rpc);
  retireLater(book);
  // A stock ink of our own, suggested while typing.
  const stockInk = `ZZ Ink ${testCode()}`;
  const inkCode = testCode(12);
  await addCode(rpc, "ink", inkCode, stockInk);
  try {
    const { quote } = await customerQuote(rpc, "slotted", {
      title: "ZZ named colours",
      inputs: {
        board,
        machines: { gluing: true, jumboprint: true },
        // As every quote saved before colours had names: only how many.
        print: { colours: 2, coverage: 25, plateCost: 0 },
        columns: quantities(1000, 2500),
      },
    });

    await openQuote(page, quote);
    const list = colours(page).getByRole("listitem");
    const colour = (n: number) => page.getByLabel(`Colour ${n}`, { exact: true });
    const ink = (n: number) => page.getByLabel(`Ink for colour ${n}`);
    await expect(list).toHaveCount(2);
    await expect(colour(1)).toHaveValue("");
    // Opening it changes nothing.
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();

    await expect(page.locator(`datalist option[value="${stockInk}"]`)).toHaveCount(1);
    await fillIn(page, { "Colour 1": "Black", "Colour 2": "PMS 186 red" }, { exact: true });
    await ink(2).selectOption("custom");
    // Where each swatch's colour came from is said, never only shown.
    await expect(page.getByLabel("Swatch for colour 2: red, from the name")).toBeAttached();

    await add(page).click();
    const notPicked = page.getByLabel("Swatch for colour 3: no colour picked");
    await expect(colour(3)).toBeFocused();
    await colour(3).fill("ZZ 300");
    await expect(notPicked).toBeAttached();
    await notPicked.fill("#005eb8");
    await expect(page.getByLabel("Swatch for colour 3: picked on this quote")).toHaveValue(
      "#005eb8",
    );
    // Another name drops the colour picked for the old one; a stock ink is marked Stock.
    await ink(3).selectOption("custom");
    await colour(3).fill(stockInk);
    await expect(notPicked).toBeAttached();
    await expect(ink(3)).toHaveValue("stock");
    for (let n = 4; n <= 6; n++) await add(page).click();
    await expect(add(page)).toBeDisabled();
    for (let n = 6; n >= 4; n--) await press(page, `Remove colour ${n}`, { exact: true });
    await expect(list).toHaveCount(3);
    await save(page, quote);

    await page.reload();
    await expect(list).toHaveCount(3);
    await expect(colour(1)).toHaveValue("Black");
    await expect(colour(2)).toHaveValue("PMS 186 red");
    await expect(ink(2)).toHaveValue("custom");
    await expect(colour(3)).toHaveValue(stockInk);

    const named = `3 colours: Black, PMS 186 red, ${stockInk}`;
    const text = await quoteCopy(page, quote);
    expect(text).toContain(`Printed ${named} (25% coverage)`);
    // Once in the description and once in the Printed column.
    expect(text.split(named)).toHaveLength(3);
    // Whether an ink is custom is our cost, not the customer's business.
    expect(text).not.toMatch(/\bcustom\b/i);

    await openQuote(page, quote);
    const dialog = await openConvert(page, quote);
    await press(dialog, "Change", { exact: true });
    await expect(dialog.getByText(`Printed ${named}.`)).toBeVisible();
    await dialog.getByRole("textbox", { name: "Customer PO / reference" }).fill("ZZ-PO-INK");
    await press(dialog, "Create order");
    const { specNo } = await converted(page);

    // The item lists them by name.
    await page.goto(`/specs/${specNo}`);
    await expect(page.locator("dd").filter({ hasText: named })).toBeVisible();
  } finally {
    await rpc.setReferenceCodeActive({ kind: "ink", code: inkCode, active: false });
  }
});

test("a custom ink adds the set-up from Quoting rates, as a line of the costs", async ({
  page,
  rpc,
  retireLater,
  quotingSetup: _putBack,
}) => {
  const { board, book } = await boardOnFile(rpc);
  retireLater(book);
  const { quote } = await customerQuote(rpc, "slotted", {
    inputs: {
      board,
      machines: { jumboprint: true },
      print: { colours: 1, coverage: 25, plateCost: 0 },
      columns: quantities(1000),
    },
  });
  await openQuote(page, quote);
  const row = rowWith(page, "Custom ink set-up");
  await page.getByLabel("Colour 1", { exact: true }).fill("ZZ 300");
  await page.getByLabel("Ink for colour 1").selectOption("custom");
  // With no charge set the row says only that it is a custom ink, and the costs have no line.
  await expect(colours(page).getByText("Custom ink", { exact: true })).toBeVisible();
  await openQuoteTab(page, "Board and costing");
  await expect(rowWith(page, "Set-up charge")).toBeVisible();
  await expect(row).toHaveCount(0);
  await save(page, quote);

  await page.goto("/setup/quoting-rates");
  const panel = panelNamed(page, /Slotted boxes/);
  const rate = panel.getByRole("textbox", { name: "Custom ink set-up, each" });
  await expect(rate).toHaveValue("0");
  await rate.fill("60");
  await press(panel, "Save", { exact: true });
  await expect(page.getByText("rates saved").first()).toBeVisible();

  await openQuote(page, quote);
  await expect(colours(page)).toContainText("$60.00 ink set-up");
  // $60 over 1,000 boxes.
  await openQuoteTab(page, "Board and costing");
  await says(row, "1 × $60.00", "$0.06");
  await openQuoteTab(page, "Quote");
  await page.getByLabel("Ink for colour 1").selectOption("stock");
  await openQuoteTab(page, "Board and costing");
  await expect(rowWith(page, "Set-up charge")).toBeVisible();
  await expect(row).toHaveCount(0);
});
