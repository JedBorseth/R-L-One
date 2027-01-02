import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import {
  newCustomer,
  newQuote,
  openQuote,
  openQuoteTab,
  retirePriceBook,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

/**
 * The quote editor's Board prices panel (docs/quoting.md, "Board prices by supplier"): every
 * supplier's tier ladder for the quote's board, the price breaks a few more sheets would
 * reach, and what each upgrade adds at each supplier. Each test prices a made-up grade (an
 * edge-crush number no real board has) from its own made-up books, so only they can make it,
 * and retires them afterwards.
 */

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

const booksToRetire: Array<string> = [];

test.afterEach(async ({ request }) => {
  while (booksToRetire.length > 0) {
    const code = booksToRetire.pop();
    if (code) await retirePriceBook(request, code);
  }
});

const board = (ect: number) => ({
  wall: "SW",
  flute: "C",
  grade: `ECT${ect}`,
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
});

type Tier = { key: string; label: string; minMsf: number };
type Adder = {
  id: string;
  label: string;
  on: string;
  perMSF: number;
  from?: string;
  to?: string;
  pos?: "any";
};

/** A made-up book for one grade: `prices` per tier, in `currency`; returns its code and name. */
async function book(
  request: APIRequestContext,
  ect: number,
  currency: "CAD" | "USD",
  tiers: ReadonlyArray<Tier>,
  prices: ReadonlyArray<number>,
  wall: "SW" | "DW" = "SW",
  adders: ReadonlyArray<Adder> = [],
  insertCharge?: { pct: number; min: number },
  combo?: string,
) {
  const code = testCode(10);
  const name = `ZZ Board ${code}`;
  await rpc(request, "upsertPriceBook", {
    code,
    name,
    currency,
    effectiveDate: businessToday(),
    active: true,
    body: {
      tiers,
      grades: [
        {
          id: "g1",
          key: `ECT${ect}`,
          label: `ZZ ${ect}`,
          wall,
          flutes: wall === "SW" ? ["C"] : ["BC"],
          liner: "kraft",
          mediums: wall === "SW" ? 1 : 2,
          prices,
          ...(combo ? { combo } : {}),
        },
      ],
      adders,
      surcharges: [],
      sizeAdders: [],
      setup: [],
      ...(insertCharge ? { insertCharge } : {}),
    },
  });
  booksToRetire.push(code);
  return { code, name };
}

/** A quote's stored inputs (the engine's defaults for a new quote). */
async function quoteInputs(request: APIRequestContext, quoteNo: number) {
  const q = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", { quoteNo });
  return q.inputs;
}

/** The sheets the quote's first column orders, as the server priced it. */
async function firstOrder(request: APIRequestContext, quoteNo: number) {
  const q = await rpc<{
    results: {
      columns: Array<{ orderSheets: Array<{ sheets: number; sheetW: number; sheetL: number }> }>;
    };
  }>(request, "getQuote", { quoteNo });
  const s = q.results.columns[0]?.orderSheets[0];
  if (!s) throw new Error("The quote orders no sheet");
  const sqft = (s.sheetW * s.sheetL) / 144;
  return { sheets: s.sheets, sqft, msf: (s.sheets * sqft) / 1000 };
}

const int = (n: number) => n.toLocaleString("en-CA", { maximumFractionDigits: 0 });

const panel = (page: Page) => page.getByRole("region", { name: "Board prices", exact: true });
const supplier = (page: Page, name: string) =>
  panel(page).getByRole("region", { name, exact: true });

test("shows every supplier's tiers and the break worth ordering, and Use picks a supplier", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, {
    quoteType: "slotted",
    title: `ZZ board prices ${testCode()}`,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...(await quoteInputs(request, quote.quoteNo)),
      board: board(73),
      columns: { mode: "qty", values: [1000] },
    },
  });
  // The board the 1,000 column orders, and a break 2% above it.
  const order = await firstOrder(request, quote.quoteNo);
  const breakMsf = Math.ceil(order.msf * 1.02 * 1000) / 1000;
  const breakSheets = Math.ceil((breakMsf * 1000) / order.sqft - 1e-9);
  const extra = breakSheets - order.sheets;
  expect(extra).toBeGreaterThan(0);

  // $200/MSF below the break, $150 from it (so the extra board pays for itself), $140 far off.
  const cheap = await book(
    request,
    73,
    "CAD",
    [
      { key: "t1", label: "Below break", minMsf: 0 },
      { key: "t2", label: "From break", minMsf: breakMsf },
      { key: "t3", label: "Truckload", minMsf: Math.ceil(order.msf * 10) },
    ],
    [200, 150, 140],
  );
  // US$250/MSF: dearer than $200 at any exchange rate over 1.
  const usd = await book(
    request,
    73,
    "USD",
    [{ key: "u1", label: "Any quantity", minMsf: 0 }],
    [250],
  );
  // Lists the grade in double wall only.
  const dw = await book(request, 73, "CAD", [{ key: "d1", label: "All", minMsf: 0 }], [90], "DW");

  await openQuote(page, quote);
  // Board and costing replaces the board picker's own comparison; the facts link to it.
  await expect(page.getByRole("combobox", { name: "Supplier" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Compare suppliers" })).toHaveCount(0);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page).toHaveURL(/tab=costing/);
  await expect(panel(page)).toBeVisible();

  const breaks = panel(page).getByRole("region", { name: "Price breaks", exact: true });
  await expect(breaks).toContainText(`1,000 boxes: ${int(order.sheets)} sheets`);
  await expect(breaks).toContainText(
    `${cheap.name}'s From break price starts at ${int(breakSheets)} sheets (+${int(extra)}): $200.00/MSF → $150.00/MSF`,
  );
  await expect(breaks).toContainText(
    `Order the extra ${int(extra)} ${extra === 1 ? "sheet" : "sheets"} and save`,
  );
  // A far-off tier is in the ladder, not the advice.
  await expect(breaks).not.toContainText("Truckload");

  const cheapLadder = supplier(page, cheap.name);
  await expect(cheapLadder).toContainText("Cheapest");
  await expect(cheapLadder.getByRole("row").filter({ hasText: "Below break" })).toContainText(
    "$200.00",
  );
  await expect(cheapLadder.getByRole("row").filter({ hasText: "Below break" })).toContainText(
    "1,000",
  );
  await expect(cheapLadder.getByRole("row").filter({ hasText: "From break" })).toContainText(
    "$150.00",
  );
  await expect(cheapLadder.getByRole("row").filter({ hasText: "Truckload" })).toContainText(
    "$140.00",
  );

  const usdLadder = supplier(page, usd.name);
  await expect(usdLadder).toContainText("USD");
  await expect(usdLadder.getByRole("row").filter({ hasText: "Any quantity" })).toContainText(
    "US$250.00",
  );

  const cannot = panel(page).getByRole("region", {
    name: "Suppliers that can't make it",
    exact: true,
  });
  await expect(cannot).toContainText(`${dw.name}: ${dw.name} doesn’t list 73 ECT single wall.`);

  // Use the dearer supplier: the board's supplier changes, and the cheap book's break is now
  // advice to switch back.
  await usdLadder.getByRole("button", { name: `Use ${usd.name}` }).click();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await expect(usdLadder).toContainText("In use");
  await openQuoteTab(page, "Quote");
  await expect(page.getByRole("combobox", { name: "Supplier" })).toHaveValue(usd.code);
  await openQuoteTab(page, "Board and costing");
  await expect(usdLadder.getByRole("button", { name: `Use ${usd.name}` })).toHaveCount(0);
  await expect(breaks).toContainText(`Use ${cheap.name} and order the extra ${int(extra)}`);
});

test("a sent quote shows the prices without Use, and staff without costs see no panel", async ({
  page,
  browser,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "slotted",
    customerCode: customer.code,
    title: `ZZ board prices sent ${testCode()}`,
  });
  const only = await book(
    request,
    74,
    "CAD",
    [{ key: "t1", label: "Every order", minMsf: 0 }],
    [180],
  );
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...(await quoteInputs(request, quote.quoteNo)),
      board: { ...board(74), supplier: only.code },
      columns: { mode: "qty", values: [500] },
    },
  });
  await rpc(request, "sendQuote", { quoteNo: quote.quoteNo, recipients: [] });

  await openQuote(page, quote);
  await openQuoteTab(page, "Board and costing");
  const ladder = supplier(page, only.name);
  await expect(ladder).toContainText("In use");
  await expect(ladder.getByRole("row").filter({ hasText: "Every order" })).toContainText("$180.00");
  await expect(
    panel(page).getByRole("region", { name: "Price breaks", exact: true }),
  ).toContainText("No price break within");
  await expect(panel(page).getByRole("button", { name: /^Use / })).toHaveCount(0);

  // Supplier prices are costs: sales (selling prices, no costs) don't get the panel.
  const sales = await pageAs(browser, ["sales"]);
  try {
    await openQuote(sales, quote);
    await openQuoteTab(sales, "Board and costing");
    await expect(sales.getByRole("heading", { name: "Cost breakdown" })).toBeVisible();
    await expect(panel(sales)).toHaveCount(0);
  } finally {
    await sales.context().close();
  }
});

test("a laminated quote has a panel for each piece, and Use changes that piece's supplier only", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, {
    quoteType: "lamination",
    title: `ZZ laminated board prices ${testCode()}`,
  });
  const only = await book(
    request,
    76,
    "CAD",
    [{ key: "t1", label: "Every order", minMsf: 0 }],
    [180],
  );
  const inputs = await quoteInputs(request, quote.quoteNo);
  const piece = (key: "outer" | "inner") => ({ ...(inputs[key] as object), board: board(76) });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { ...inputs, outer: piece("outer"), inner: piece("inner") },
  });

  await openQuote(page, quote);
  await openQuoteTab(page, "Board and costing");
  const of = (name: string) => page.getByRole("region", { name, exact: true });
  const [outer, inner] = [of("Board prices: Outer piece"), of("Board prices: Inner piece")];
  await expect(outer.getByRole("region", { name: only.name, exact: true })).toContainText(
    "$180.00",
  );
  await inner.getByRole("button", { name: `Use ${only.name}` }).click();
  await expect(inner.getByRole("region", { name: only.name, exact: true })).toContainText("In use");
  await expect(outer.getByRole("button", { name: `Use ${only.name}` })).toBeVisible();
});

test("the supplier's insert charge is added when ticked, and stays on the saved quote", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, {
    quoteType: "slotted",
    title: `ZZ insert charge ${testCode()}`,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...(await quoteInputs(request, quote.quoteNo)),
      board: board(77),
      columns: { mode: "qty", values: [1000] },
    },
  });
  // A minimum far over 5% of the board, so the charge is $500 an order: $0.50 a box.
  const only = await book(
    request,
    77,
    "CAD",
    [{ key: "t1", label: "Every order", minMsf: 0 }],
    [180],
    "SW",
    [],
    { pct: 5, min: 500 },
  );

  await openQuote(page, quote);
  await openQuoteTab(page, "Board and costing");
  const tick = panel(page).getByRole("checkbox", { name: "Add the supplier's insert charge" });
  await expect(tick).not.toBeChecked();
  await expect(panel(page)).toContainText(`${only.name}: 5%, at least $500.00`);
  const row = page.getByRole("row").filter({ hasText: "Supplier's insert charge" });
  await expect(row).toHaveCount(0);

  await tick.click();
  await expect(tick).toBeChecked();
  await expect(row).toContainText("$0.50");

  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  await expect(tick).toBeChecked();
  await expect(row).toContainText("$0.50");
});

test("lists every supplier's upgrade options, and Add puts one on the quote", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, {
    quoteType: "slotted",
    title: `ZZ board upgrades ${testCode()}`,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...(await quoteInputs(request, quote.quoteNo)),
      board: board(75),
      columns: { mode: "qty", values: [1000] },
    },
  });
  const all = [{ key: "t1", label: "Every order", minMsf: 0 }];
  // $200/MSF: white top +$10, WRA +$4.
  const a = await book(request, 75, "CAD", all, [200], "SW", [
    { id: "zz-white", label: "ZZ white top", on: "white", perMSF: 10 },
    { id: "zz-wra", label: "ZZ WRA", on: "wra", perMSF: 4 },
  ]);
  // US$250/MSF: white top +US$8, no WRA.
  const b = await book(request, 75, "USD", all, [250], "SW", [
    { id: "zz-white", label: "ZZ white", on: "white", perMSF: 8 },
  ]);

  await openQuote(page, quote);
  await openQuoteTab(page, "Board and costing");
  const upgrades = panel(page).getByRole("region", { name: "Upgrades by supplier", exact: true });
  await expect(upgrades.getByRole("columnheader", { name: a.name })).toBeVisible();
  await expect(upgrades.getByRole("columnheader", { name: b.name })).toBeVisible();
  const row = (text: string) => upgrades.getByRole("row").filter({ hasText: text });
  await expect(row("Plain board")).toContainText("$200.00");
  await expect(row("Plain board")).toContainText("US$250.00");
  // White top at both: +$10.00 at the CAD book, US$8.00 (and its CAD figure) at the USD one.
  await expect(row("White top")).toContainText("+$10.00");
  await expect(row("White top")).toContainText("US$8.00");
  // WRA only at the first.
  const wra = row("Water-resistant adhesive (WRA)");
  await expect(wra).toContainText("+$4.00");
  await expect(wra).toContainText("not listed");

  // Add WRA: it goes on the quote's board, and only the first supplier can still make it.
  await wra.getByRole("button", { name: "Add Water-resistant adhesive (WRA)" }).click();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await expect(wra).toContainText("On this quote");
  await expect(wra.getByRole("button", { name: /^Add / })).toHaveCount(0);
  await expect(
    panel(page).getByRole("region", { name: "Suppliers that can't make it", exact: true }),
  ).toContainText(b.name);
  // The prices are still over the plain board, so the table keeps both suppliers.
  await expect(row("White top")).toContainText("US$8.00");
});

test("the board picker's upgrade list starts with the common upgrades, in bold", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, {
    quoteType: "slotted",
    title: `ZZ common upgrades ${testCode()}`,
  });
  const all = [{ key: "t1", label: "Every order", minMsf: 0 }];
  // WRA, 33# medium and a 35# white top, plus wax medium (not common). The 56# white top is
  // for a 52K outside liner, which this grade doesn't have, so it isn't offered.
  const a = await book(request, 76, "CAD", all, [200], "SW", [
    { id: "zz-wax", label: "ZZ wax medium", on: "waxMedium", perMSF: 6 },
    { id: "zz-wra", label: "ZZ WRA", on: "wra", perMSF: 4 },
    { id: "zz-m33", label: "ZZ 33# medium", on: "medium33", perMSF: 5 },
    { id: "zz-w35", label: "ZZ white top #35", on: "white", perMSF: 10 },
    { id: "zz-w56", label: "ZZ white 52K to 56W", on: "white", perMSF: 16, from: "52K", to: "56W" },
  ]);
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...(await quoteInputs(request, quote.quoteNo)),
      board: { ...board(76), supplier: a.code },
      columns: { mode: "qty", values: [1000] },
    },
  });

  await openQuote(page, quote);
  const upgrades = page.getByRole("combobox", { name: "Upgrades" });
  await upgrades.click();
  const list = page.getByRole("listbox");
  const groups = list.getByRole("group");
  await expect(groups).toHaveCount(2);
  await expect(groups.first()).toHaveAccessibleName("Common upgrades");
  const common = groups.first().getByRole("option");
  await expect(common).toHaveText([
    "ZZ WRA — +$4.00/MSF",
    "ZZ 33# medium — +$5.00/MSF",
    "35# white top — +$10.00/MSF",
  ]);
  await expect(common.first()).toHaveCSS("font-weight", "700");
  // The rest follow as before, without repeating the common ones.
  await expect(groups.nth(1)).toHaveAccessibleName(`${a.name} upgrades`);
  await expect(groups.nth(1).getByRole("option")).toHaveText(["ZZ wax medium — +$6.00/MSF"]);
  await expect(groups.nth(1).getByRole("option").first()).toHaveCSS("font-weight", "400");
  await expect(list.getByRole("option", { name: /WRA/ })).toHaveCount(1);

  // 35# white top makes the liner white, as a chip with its price.
  await list.getByRole("option", { name: "35# white top — +$10.00/MSF" }).click();
  const chosen = page.getByRole("list", { name: "Chosen upgrades" });
  await expect(chosen).toContainText("35# white top");
  await expect(chosen).toContainText("+$10.00/MSF");
  await expect(
    page.getByRole("group", { name: "Outside liner" }).getByRole("button", { name: "White" }),
  ).toHaveAttribute("aria-pressed", "true");

  // By keyboard: open the list and take the first common upgrade.
  await upgrades.focus();
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("option").first()).toHaveText("ZZ WRA — +$4.00/MSF");
  await page.keyboard.press("Enter");
  await expect(chosen).toContainText("ZZ WRA");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
});

test("Enter on the way through a quote passes the upgrades by, and Space opens them", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, {
    quoteType: "slotted",
    title: `ZZ passed upgrades ${testCode()}`,
  });
  const all = [{ key: "t1", label: "Every order", minMsf: 0 }];
  const a = await book(request, 76, "CAD", all, [200], "SW", [
    { id: "zz-wra", label: "ZZ WRA", on: "wra", perMSF: 4 },
  ]);
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...(await quoteInputs(request, quote.quoteNo)),
      board: { ...board(76), supplier: a.code },
      columns: { mode: "qty", values: [1000] },
    },
  });
  await openQuote(page, quote);
  const upgrades = page.getByRole("combobox", { name: "Upgrades" });
  await expect(upgrades).toBeEnabled();
  await upgrades.press("Enter");
  await expect(upgrades).not.toBeFocused();
  await expect(page.locator("body")).not.toBeFocused();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Chosen upgrades" })).toHaveCount(0);
  await upgrades.press("Space");
  await expect(page.getByRole("listbox").getByRole("option").first()).toContainText("ZZ WRA");
});

test("an upgrade priced per liner goes on one liner or both, and a white top leaves it the inside one", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, {
    quoteType: "slotted",
    title: `ZZ liner upgrades ${testCode()}`,
  });
  const label = "ZZ kraft 35K → 42K (per liner)";
  const a = await book(
    request,
    78,
    "CAD",
    [{ key: "t1", label: "Every order", minMsf: 0 }],
    [200],
    "SW",
    [
      { id: "zz-white", label: "ZZ white top", on: "white", perMSF: 10 },
      { id: "zz-k42", label, on: "extra", perMSF: 3, from: "35K", to: "42K", pos: "any" },
    ],
    undefined,
    "35K-23M-35K",
  );
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...(await quoteInputs(request, quote.quoteNo)),
      // Picked before the liners were asked: one liner, at one liner's price.
      board: { ...board(78), supplier: a.code, extras: ["zz-k42"] },
      columns: { mode: "qty", values: [1000] },
    },
  });

  await openQuote(page, quote);
  const line = page.getByRole("status").filter({ hasText: "/MSF" });
  await expect(line).toContainText("$203.00/MSF");
  const liners = page.getByRole("combobox", { name: `Liners for ${label}` });
  await expect(liners.locator("option")).toHaveText([
    "One liner",
    "Outside liner",
    "Inside liner",
    "Both liners",
  ]);
  await expect(liners.locator("option:checked")).toHaveText("One liner");

  await liners.selectOption({ label: "Both liners" });
  await expect(line).toContainText("6.00 ZZ kraft 35K → 42K, both liners (2 × 3.00)");
  await expect(line).toContainText("$206.00/MSF");
  await expect(line).toContainText("42K-23M-42K");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  await expect(liners.locator("option:checked")).toHaveText("Both liners");

  // A white outside liner leaves one kraft liner: the upgrade comes down to it, and says so.
  await page
    .getByRole("group", { name: "Outside liner" })
    .getByRole("button", { name: "White" })
    .click();
  await expect(page.getByTestId("liner-upgrades-lowered")).toContainText(
    "is now on the inside liner only",
  );
  await expect(page.getByRole("list", { name: "Chosen upgrades" })).toContainText("Inside liner");
  await expect(liners).toHaveCount(0);
  await expect(line).toContainText("$213.00/MSF");
});

test("the price line opens the price book at the grade that priced the board", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, { quoteType: "slotted", title: `ZZ book ${testCode()}` });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { ...(await quoteInputs(request, quote.quoteNo)), board: board(79) },
  });
  const { code, name } = await book(
    request,
    79,
    "CAD",
    [{ key: "t1", label: "Any quantity", minMsf: 0 }],
    [180],
  );
  await openQuote(page, quote);
  const opened = page.waitForEvent("popup");
  await page.getByRole("status").getByRole("link", { name, exact: true }).click();
  const setup = await opened;
  await expect(setup).toHaveURL(new RegExp(`/setup/board-prices\\?.*${code}`));
  await expect(setup.locator("tr[aria-current]").getByRole("textbox").first()).toHaveValue("ZZ 79");
});
