import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newQuote, openQuote, openQuoteTab, rpc, testCode } from "./quotes-helpers.ts";

/**
 * The Stock sheets card on quotes (docs/quoting.md, "Stock sheets"; rl-erp round 21). Each test
 * stocks made-up sheets of its own made-up grade (an edge-crush number no real board has), so
 * the card lists only them, and deactivates them afterwards.
 */

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

const partsToRetire: Array<number> = [];

test.afterEach(async ({ request }) => {
  while (partsToRetire.length > 0) {
    const id = partsToRetire.pop();
    if (id !== undefined) await rpc(request, "updatePart", { id, active: false });
  }
});

/** The board material for a made-up grade, created on first use. */
async function material(request: APIRequestContext, grade: string) {
  const list = await rpc<Array<{ id: number; grade: string }>>(request, "listMaterials", {
    includeInactive: true,
  });
  const found = list.find((m) => m.grade === grade);
  if (found) return found.id;
  const created = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e stock sheets board",
  });
  return created.id;
}

/** A stock sheet W × L (inches) of `grade` with `onHand` free on a pallet; returns its part number. */
async function stockSheet(
  request: APIRequestContext,
  grade: string,
  w: number,
  l: number,
  onHand: number,
  sheetCost?: number,
) {
  const materialId = await material(request, grade);
  const partNo = `ZZE2E-${testCode(8)}`;
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    partNo,
    description: "ZZ e2e stock sheet",
    materialId,
    deckle16ths: w * 16,
    chop16ths: l * 16,
    isStockBoard: true,
    ...(sheetCost === undefined ? {} : { sheetCost }),
  });
  partsToRetire.push(part.id);
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: onHand,
    reasonText: "ZZ e2e stock sheets",
  });
  return partNo;
}

const board = (ect: number) => ({
  wall: "SW",
  flute: "C",
  grade: `ECT${ect}`,
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
});

const card = (page: Page) => page.getByRole("region", { name: "Stock sheets" });
/** A sheet in a list of them, which names it by its size and not its part number. */
const sheetIn = (list: Locator, partNo: string) => list.getByTestId(`stock-sheet-${partNo}`);
const row = (page: Page, partNo: string) => sheetIn(card(page), partNo);

test("pads: lists matching stock sheets least trim first, and Use cuts from one", async ({
  page,
  request,
}) => {
  const grade = "ECT 87 C";
  const big = await stockSheet(request, grade, 48, 96, 300);
  const exact = await stockSheet(request, grade, 40, 60, 120);
  const quote = await newQuote(request, {
    quoteType: "pad",
    title: `ZZ stock pads ${testCode()}`,
  });
  // 10 × 30 pads: 8 up with no trim on 40 × 60; 12 up (21.9% trim) on 48 × 96.
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { ...(await quoteInputs(request, quote.quoteNo)), board: board(87), W: 10, L: 30 },
  });
  await openQuote(page, quote);
  await openQuoteTab(page, "Board and costing");

  await expect(card(page)).toContainText("87 ECT C flute kraft");
  await expect(row(page, exact)).toContainText("40 × 60");
  await expect(row(page, exact)).toContainText("120 on hand");
  await expect(row(page, exact)).toContainText("8 up");
  await expect(row(page, exact)).toContainText("trim 0.0%");
  await expect(row(page, big)).toContainText("12 up");
  await expect(row(page, big)).toContainText("trim 21.9%");
  // Least trim first.
  const items = card(page).getByRole("listitem");
  await expect(items.first()).toHaveAttribute("data-testid", `stock-sheet-${exact}`);

  await row(page, exact).getByRole("button", { name: "Use 40 × 60" }).click();
  await openQuoteTab(page, "Quote");
  await expect(page.getByLabel("Stock sheet W")).toHaveValue("40");
  await expect(page.getByLabel("Stock sheet L")).toHaveValue("60");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
});

test("pads: picking Stock sheet opens the stock sheets with the board used, to choose one there", async ({
  page,
  request,
}) => {
  const grade = "ECT 86 C";
  const big = await stockSheet(request, grade, 48, 96, 300);
  const exact = await stockSheet(request, grade, 40, 60, 120);
  const quote = await newQuote(request, {
    quoteType: "pad",
    title: `ZZ stock pick pads ${testCode()}`,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { ...(await quoteInputs(request, quote.quoteNo)), board: board(86), W: 10, L: 30 },
  });
  await openQuote(page, quote);

  // New pads start on a custom sheet.
  const cutFrom = page.getByRole("group", { name: "Sheet to cut from" });
  await expect(cutFrom.getByRole("button", { name: "Custom sheet" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await cutFrom.getByRole("button", { name: "Stock sheet" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a stock sheet" });
  await expect(dialog).toContainText("86 ECT C flute kraft");
  const pick = (partNo: string) => sheetIn(dialog, partNo);
  // 10 × 30 pads: 8 up on 40 × 60 uses all of it; 12 up on 48 × 96 uses 78.1%.
  await expect(pick(exact)).toContainText("8 up");
  await expect(pick(exact)).toContainText("100.0% board used");
  await expect(pick(big)).toContainText("12 up");
  await expect(pick(big)).toContainText("78.1% board used");
  await expect(dialog.getByRole("listitem").first()).toHaveAttribute(
    "data-testid",
    `stock-sheet-${exact}`,
  );

  await pick(exact).getByRole("button", { name: "Use 40 × 60" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(cutFrom.getByRole("button", { name: "Stock sheet" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByLabel("Stock sheet W")).toHaveValue("40");
  await expect(page.getByLabel("Stock sheet L")).toHaveValue("60");

  // Choose from stock opens it again; closing it keeps the sheet.
  await page.getByRole("button", { name: "Choose from stock…" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Type a size instead" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Stock sheet W")).toHaveValue("40");
});

test("slotted boxes: Use orders the stock sheet at its number up; upgrades get a note", async ({
  page,
  request,
}) => {
  const sheet = await stockSheet(request, "ECT 88 C", 48, 96, 200);
  const quote = await newQuote(request, {
    quoteType: "slotted",
    title: `ZZ stock slotted ${testCode()}`,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...(await quoteInputs(request, quote.quoteNo)),
      board: { ...board(88), upgrades: { medium33: true } },
    },
  });
  await openQuote(page, quote);
  await openQuoteTab(page, "Board and costing");

  await expect(card(page)).toContainText("Stock sheets are plain board: this quote has upgrades.");
  await expect(row(page, sheet)).toContainText("48 × 96");
  await row(page, sheet).getByRole("button", { name: "Use 48 × 96" }).click();
  await openQuoteTab(page, "Quote");
  await expect(page.getByRole("combobox", { name: "Order as" })).toHaveValue("stock");
  await expect(page.getByLabel("Sheet width")).toHaveValue("48");
  await expect(page.getByLabel("Sheet length")).toHaveValue("96");
});

test("slotted boxes: Order as a stock sheet opens the stock sheets to choose one there", async ({
  page,
  request,
}) => {
  const sheet = await stockSheet(request, "ECT 85 C", 48, 96, 200);
  const quote = await newQuote(request, {
    quoteType: "slotted",
    title: `ZZ stock pick slotted ${testCode()}`,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { ...(await quoteInputs(request, quote.quoteNo)), board: board(85) },
  });
  await openQuote(page, quote);

  const orderAs = page.getByRole("combobox", { name: "Order as" });
  await expect(orderAs).toHaveValue("blank");
  await orderAs.selectOption({ label: "A stock sheet" });
  const dialog = page.getByRole("dialog", { name: "Choose a stock sheet" });
  await expect(sheetIn(dialog, sheet)).toContainText(/\d+ up · trim [\d.]+% · [\d.]+% board used/);
  await dialog.getByRole("button", { name: "Use 48 × 96" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(orderAs).toHaveValue("stock");
  await expect(page.getByLabel("Sheet width")).toHaveValue("48");
  await expect(page.getByLabel("Sheet length")).toHaveValue("96");
  await expect(page.getByRole("button", { name: "Choose from stock…" })).toBeVisible();

  await orderAs.selectOption({ label: "The blank, 1 up" });
  await expect(page.getByLabel("Sheet width")).toHaveCount(0);
});

test("custom quotes: a board line is cut from a stock sheet", async ({ page, request }) => {
  const sheet = await stockSheet(request, "ECT 84 C", 48, 96, 60);
  const quote = await newQuote(request, {
    quoteType: "custom",
    title: `ZZ stock custom ${testCode()}`,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...(await quoteInputs(request, quote.quoteNo)),
      style: "RSC",
      dims: { L: 12, W: 10, D: 8 },
      blank: { w: 18.375, l: 45.75 },
      board: [
        {
          desc: "Box",
          sheetW: 0,
          sheetL: 0,
          outs: 1,
          piecesPerUnit: 1,
          costPerSheet: null,
          board: board(84),
          msfOverride: null,
        },
      ],
    },
  });
  await openQuote(page, quote);

  await page.getByRole("button", { name: "Choose from stock…" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a stock sheet" });
  await expect(sheetIn(dialog, sheet)).toContainText("60 on hand");
  // Turned it would give 5, with the flutes round the box.
  await expect(sheetIn(dialog, sheet)).toContainText("4 up");
  await dialog.getByRole("button", { name: "Use 48 × 96" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Sheet width")).toHaveValue("48");
  await expect(page.getByLabel("Sheet length")).toHaveValue("96");
  await expect(page.getByLabel("Outs / sheet")).toHaveValue("4");
});

test("corrugated partitions: long and short pieces, and Use sets the stock sheet", async ({
  page,
  request,
}) => {
  const sheet = await stockSheet(request, "ECT 89 C", 40, 60, 75);
  const quote = await newQuote(request, {
    quoteType: "partition",
    title: `ZZ stock partitions ${testCode()}`,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...(await quoteInputs(request, quote.quoteNo)),
      material: "board",
      board: board(89),
    },
  });
  await openQuote(page, quote);
  await openQuoteTab(page, "Board and costing");

  await expect(row(page, sheet)).toContainText(/Long \d+ up · Short \d+ up · trim/);
  await row(page, sheet).getByRole("button", { name: "Use 40 × 60" }).click();
  await openQuoteTab(page, "Quote");
  await expect(page.getByLabel("Stock sheet width")).toHaveValue("40");
  await expect(page.getByLabel("Stock sheet length")).toHaveValue("60");

  // Picking Stock sheet on the quote opens the same sheets in a popup.
  const cutFrom = page.getByRole("group", { name: "Cut from" });
  await cutFrom.getByRole("button", { name: "Custom sheet" }).click();
  await cutFrom.getByRole("button", { name: "Stock sheet" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a stock sheet" });
  await expect(sheetIn(dialog, sheet)).toContainText(
    /Long \d+ up · Short \d+ up · trim [\d.]+% · [\d.]+% board used/,
  );
  await dialog.getByRole("button", { name: "Use 40 × 60" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Stock sheet width")).toHaveValue("40");

  // Chipboard comes off the roll: no card.
  await page
    .getByRole("group", { name: "Material" })
    .getByRole("button", { name: "40pt chipboard" })
    .click();
  await openQuoteTab(page, "Board and costing");
  await expect(page.getByRole("heading", { name: "Cost breakdown" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test("laminated: a piece can be cut from a stock sheet, its blank ordered until then", async ({
  page,
  request,
}) => {
  const sheet = await stockSheet(request, "ECT 83 B", 48, 96, 80);
  const quote = await newQuote(request, {
    quoteType: "lamination",
    title: `ZZ stock laminated ${testCode()}`,
  });
  const inputs = await quoteInputs(request, quote.quoteNo);
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...inputs,
      inner: { ...(inputs.inner as object), board: { ...board(83), flute: "B" } },
    },
  });
  await openQuote(page, quote);

  const inner = page.getByRole("region", { name: "Inner piece" });
  await expect(inner.getByText("Cut from stock sheet")).toHaveCount(0);
  await inner.getByRole("button", { name: "Cut from a stock sheet, Inner piece" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a stock sheet" });
  await expect(sheetIn(dialog, sheet)).toContainText(/\d+ up/);
  await dialog.getByRole("button", { name: "Use 48 × 96" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(inner.getByText(/Cut from stock sheet 48 × 96, \d+ up · trim/)).toBeVisible();
  await expect(inner.getByTestId("inner-sheet")).toContainText("Sheet 48 × 96 in");

  await inner.getByRole("button", { name: "Order the blank instead, Inner piece" }).click();
  await expect(inner.getByText("Cut from stock sheet")).toHaveCount(0);
  await expect(inner.getByTestId("inner-sheet")).not.toContainText("48 × 96");
});

test("hex: a pad is cut from a hex stock sheet and priced at what the sheet cost", async ({
  page,
  request,
}) => {
  // 48 × 96 is 32 sq ft: $16 a sheet is $500/MSF. A thickness no real hex has.
  const sheet = await stockSheet(request, "HEX 7.5 Kraft", 48, 96, 90, 16);
  const quote = await newQuote(request, {
    quoteType: "pad",
    title: `ZZ hex pads ${testCode()}`,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { ...(await quoteInputs(request, quote.quoteNo)), W: 16, L: 24 },
  });
  await openQuote(page, quote);

  const pickHex = page.getByRole("button", { name: "Hex", exact: true });
  await pickHex.click();
  const hex = page.getByRole("region", { name: "Hex board" });
  await hex.getByLabel("Hex thickness").selectOption({ label: '7.5"' });
  await expect(hex).toContainText("choose the stock sheet it is cut from");

  await hex.getByRole("button", { name: "Choose a hex sheet…" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a stock sheet" });
  const listed = sheetIn(dialog, sheet);
  await expect(listed).toContainText("12 up");
  await expect(listed).toContainText("$16.00 a sheet");
  await listed.getByRole("button", { name: "Use 48 × 96" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(hex).toContainText(`$500.00/MSF · stock sheet cost, ${sheet}`);
  await expect(page.getByLabel("Stock sheet W")).toHaveValue("48");
  await expect(page.getByLabel("Stock sheet L")).toHaveValue("96");
  await expect(page.getByLabel("Your $/MSF")).toHaveCount(0);

  // Another way: no sheet's cost, a typed price.
  await hex.getByRole("button", { name: "Type a price instead" }).click();
  await expect(page.getByLabel("Your $/MSF")).toBeVisible();
  await hex.getByRole("button", { name: "Use corrugated board" }).click();
  await expect(hex).toHaveCount(0);
  await expect(pickHex).toBeVisible();
});

/** A quote's stored inputs (the engine's defaults for a new quote). */
async function quoteInputs(request: APIRequestContext, quoteNo: number) {
  const q = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", { quoteNo });
  return q.inputs;
}
