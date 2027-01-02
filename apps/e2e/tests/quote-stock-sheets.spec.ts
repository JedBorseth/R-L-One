import type { Locator, Page } from "@playwright/test";
import { expect, type Rpc } from "./fixtures.ts";
import {
  boardOf,
  isPressed,
  newQuote,
  openQuote,
  openQuoteTab,
  saveInputs,
  test,
  testCode,
} from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { openDialog, press, says } from "./screen.ts";

test.describe.configure({ timeout: 90_000 });

/** The board material for a made-up grade, created on first use. */
async function material(rpc: Rpc, grade: string) {
  const list = await rpc.listMaterials({ includeInactive: true });
  const found = list.find((m) => m.grade === grade);
  if (found) return found.id;
  const created = await rpc.createMaterial({ grade, description: "ZZ e2e stock sheets board" });
  return created.id;
}

/** A stock sheet W × L (inches) of `grade` with `onHand` free on a pallet; returns its part number. */
async function stockSheet(
  rpc: Rpc,
  retireLater: (partId: number) => void,
  grade: string,
  [w, l]: readonly [number, number],
  onHand: number,
  sheetCost?: number,
) {
  const materialId = await material(rpc, grade);
  const partNo = `ZZE2E-${testCode(8)}`;
  const part = await rpc.createPart({
    kind: "board",
    partNo,
    description: "ZZ e2e stock sheet",
    materialId,
    deckle16ths: w * 16,
    chop16ths: l * 16,
    isStockBoard: true,
    ...(sheetCost === undefined ? {} : { sheetCost }),
  });
  retireLater(part.id);
  await rpc.adjustStock({
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: onHand,
    reasonText: "ZZ e2e stock sheets",
  });
  return partNo;
}

const board = (ect: number) => boardOf(`ECT${ect}`);

/** Opens a new quote of this type with these inputs. */
async function openNew(
  page: Page,
  rpc: Rpc,
  quoteType: string,
  title: string,
  inputs: Readonly<Record<string, unknown>>,
) {
  const quote = await newQuote(rpc, { quoteType, title: `${title} ${testCode()}`, inputs });
  await openQuote(page, quote);
  return quote;
}

/** The sheet's width and length, in the boxes with these labels. */
async function sizeIs(
  page: Page,
  [width, length]: readonly [string, string],
  w: string,
  l: string,
) {
  await expect(page.getByLabel(width)).toHaveValue(w);
  await expect(page.getByLabel(length)).toHaveValue(l);
}

const card = (page: Page) => page.getByRole("region", { name: "Stock sheets" });
/** A sheet in a list of them, which names it by its size and not its part number. */
const sheetIn = (list: Locator, partNo: string) => list.getByTestId(`stock-sheet-${partNo}`);
const row = (page: Page, partNo: string) => sheetIn(card(page), partNo);

test("pads: lists matching stock sheets least trim first, and Use cuts from one", async ({
  page,
  rpc,
  retirePartLater,
}) => {
  const grade = "ECT 87 C";
  const big = await stockSheet(rpc, retirePartLater, grade, [48, 96], 300);
  const exact = await stockSheet(rpc, retirePartLater, grade, [40, 60], 120);
  // 10 × 30 pads: 8 up with no trim on 40 × 60; 12 up (21.9% trim) on 48 × 96.
  await openNew(page, rpc, "pad", "ZZ stock pads", { board: board(87), W: 10, L: 30 });
  await openQuoteTab(page, "Board and costing");

  await expect(card(page)).toContainText("87 ECT C flute kraft");
  await says(row(page, exact), "40 × 60", "120 on hand", "8 up", "trim 0.0%");
  await says(row(page, big), "12 up", "trim 21.9%");
  // Least trim first.
  const items = card(page).getByRole("listitem");
  await expect(items.first()).toHaveAttribute("data-testid", `stock-sheet-${exact}`);

  await press(row(page, exact), "Use 40 × 60");
  await openQuoteTab(page, "Quote");
  await sizeIs(page, ["Stock sheet W", "Stock sheet L"], "40", "60");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
});

test("pads: picking Stock sheet opens the stock sheets with the board used, to choose one there", async ({
  page,
  rpc,
  retirePartLater,
}) => {
  const grade = "ECT 86 C";
  const big = await stockSheet(rpc, retirePartLater, grade, [48, 96], 300);
  const exact = await stockSheet(rpc, retirePartLater, grade, [40, 60], 120);
  await openNew(page, rpc, "pad", "ZZ stock pick pads", { board: board(86), W: 10, L: 30 });

  // New pads start on a custom sheet.
  const cutFrom = page.getByRole("group", { name: "Sheet to cut from" });
  await isPressed(cutFrom, "Custom sheet");

  const dialog = await openDialog(cutFrom, "Stock sheet", "Choose a stock sheet");
  await expect(dialog).toContainText("86 ECT C flute kraft");
  const pick = (partNo: string) => sheetIn(dialog, partNo);
  // 10 × 30 pads: 8 up on 40 × 60 uses all of it; 12 up on 48 × 96 uses 78.1%.
  await says(pick(exact), "8 up", "100.0% board used");
  await says(pick(big), "12 up", "78.1% board used");
  await expect(dialog.getByRole("listitem").first()).toHaveAttribute(
    "data-testid",
    `stock-sheet-${exact}`,
  );

  await press(pick(exact), "Use 40 × 60");
  await expect(dialog).toHaveCount(0);
  await isPressed(cutFrom, "Stock sheet");
  await sizeIs(page, ["Stock sheet W", "Stock sheet L"], "40", "60");

  // Choose from stock opens it again; closing it keeps the sheet.
  await press(page, "Choose from stock…");
  await expect(dialog).toBeVisible();
  await closeWith(dialog, "Type a size instead");
  await expect(page.getByLabel("Stock sheet W")).toHaveValue("40");
});

test("slotted boxes: Use orders the stock sheet at its number up; upgrades get a note", async ({
  page,
  rpc,
  retirePartLater,
}) => {
  const sheet = await stockSheet(rpc, retirePartLater, "ECT 88 C", [48, 96], 200);
  await openNew(page, rpc, "slotted", "ZZ stock slotted", {
    board: { ...board(88), upgrades: { medium33: true } },
  });
  await openQuoteTab(page, "Board and costing");

  await expect(card(page)).toContainText("Stock sheets are plain board: this quote has upgrades.");
  await expect(row(page, sheet)).toContainText("48 × 96");
  await press(row(page, sheet), "Use 48 × 96");
  await openQuoteTab(page, "Quote");
  await expect(page.getByRole("combobox", { name: "Order as" })).toHaveValue("stock");
  await sizeIs(page, ["Sheet width", "Sheet length"], "48", "96");
});

test("slotted boxes: Order as a stock sheet opens the stock sheets to choose one there", async ({
  page,
  rpc,
  retirePartLater,
}) => {
  const sheet = await stockSheet(rpc, retirePartLater, "ECT 85 C", [48, 96], 200);
  await openNew(page, rpc, "slotted", "ZZ stock pick slotted", { board: board(85) });

  const orderAs = page.getByRole("combobox", { name: "Order as" });
  await expect(orderAs).toHaveValue("blank");
  await orderAs.selectOption({ label: "A stock sheet" });
  const dialog = page.getByRole("dialog", { name: "Choose a stock sheet" });
  await expect(sheetIn(dialog, sheet)).toContainText(/\d+ up · trim [\d.]+% · [\d.]+% board used/);
  await closeWith(dialog, "Use 48 × 96");
  await expect(orderAs).toHaveValue("stock");
  await sizeIs(page, ["Sheet width", "Sheet length"], "48", "96");
  await expect(page.getByRole("button", { name: "Choose from stock…" })).toBeVisible();

  await orderAs.selectOption({ label: "The blank, 1 up" });
  await expect(page.getByLabel("Sheet width")).toHaveCount(0);
});

test("custom quotes: a board line is cut from a stock sheet", async ({
  page,
  rpc,
  retirePartLater,
}) => {
  const sheet = await stockSheet(rpc, retirePartLater, "ECT 84 C", [48, 96], 60);
  await openNew(page, rpc, "custom", "ZZ stock custom", {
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
  });

  const dialog = await openDialog(page, "Choose from stock…", "Choose a stock sheet");
  await expect(sheetIn(dialog, sheet)).toContainText("60 on hand");
  // Turned it would give 5, with the flutes round the box.
  await expect(sheetIn(dialog, sheet)).toContainText("4 up");
  await closeWith(dialog, "Use 48 × 96");
  await sizeIs(page, ["Sheet width", "Sheet length"], "48", "96");
  await expect(page.getByLabel("Outs / sheet")).toHaveValue("4");
});

test("corrugated partitions: long and short pieces, and Use sets the stock sheet", async ({
  page,
  rpc,
  retirePartLater,
}) => {
  const sheet = await stockSheet(rpc, retirePartLater, "ECT 89 C", [40, 60], 75);
  await openNew(page, rpc, "partition", "ZZ stock partitions", {
    material: "board",
    board: board(89),
  });
  await openQuoteTab(page, "Board and costing");

  await expect(row(page, sheet)).toContainText(/Long \d+ up · Short \d+ up · trim/);
  await press(row(page, sheet), "Use 40 × 60");
  await openQuoteTab(page, "Quote");
  await sizeIs(page, ["Stock sheet width", "Stock sheet length"], "40", "60");

  // Picking Stock sheet on the quote opens the same sheets in a popup.
  const cutFrom = page.getByRole("group", { name: "Cut from" });
  await press(cutFrom, "Custom sheet");
  const dialog = await openDialog(cutFrom, "Stock sheet", "Choose a stock sheet");
  await says(
    sheetIn(dialog, sheet),
    /Long \d+ up · Short \d+ up · trim [\d.]+% · [\d.]+% board used/,
  );
  await closeWith(dialog, "Use 40 × 60");
  await expect(page.getByLabel("Stock sheet width")).toHaveValue("40");

  // Chipboard comes off the roll: no card.
  await press(page.getByRole("group", { name: "Material" }), "40pt chipboard");
  await openQuoteTab(page, "Board and costing");
  await expect(page.getByRole("heading", { name: "Cost breakdown" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test("laminated: a piece can be cut from a stock sheet, its blank ordered until then", async ({
  page,
  rpc,
  retirePartLater,
}) => {
  const sheet = await stockSheet(rpc, retirePartLater, "ECT 83 B", [48, 96], 80);
  const quote = await newQuote(rpc, {
    quoteType: "lamination",
    title: `ZZ stock laminated ${testCode()}`,
  });
  const { inputs } = await rpc.getQuote({ quoteNo: quote.quoteNo });
  await saveInputs(rpc, quote, {
    inner: { ...inputs.inner, board: { ...board(83), flute: "B" } },
  });
  await openQuote(page, quote);

  const inner = page.getByRole("region", { name: "Inner piece" });
  await expect(inner.getByText("Cut from stock sheet")).toHaveCount(0);
  const dialog = await openDialog(
    inner,
    "Cut from a stock sheet, Inner piece",
    "Choose a stock sheet",
  );
  await expect(sheetIn(dialog, sheet)).toContainText(/\d+ up/);
  await closeWith(dialog, "Use 48 × 96");
  await expect(inner.getByText(/Cut from stock sheet 48 × 96, \d+ up · trim/)).toBeVisible();
  await expect(inner.getByTestId("inner-sheet")).toContainText("Sheet 48 × 96 in");

  await press(inner, "Order the blank instead, Inner piece");
  await expect(inner.getByText("Cut from stock sheet")).toHaveCount(0);
  await expect(inner.getByTestId("inner-sheet")).not.toContainText("48 × 96");
});

test("hex: a pad is cut from a hex stock sheet and priced at what the sheet cost", async ({
  page,
  rpc,
  retirePartLater,
}) => {
  // 48 × 96 is 32 sq ft: $16 a sheet is $500/MSF. A thickness no real hex has.
  const sheet = await stockSheet(rpc, retirePartLater, "HEX 7.5 Kraft", [48, 96], 90, 16);
  await openNew(page, rpc, "pad", "ZZ hex pads", { W: 16, L: 24 });

  const pickHex = page.getByRole("button", { name: "Hex", exact: true });
  await pickHex.click();
  const hex = page.getByRole("region", { name: "Hex board" });
  await hex.getByLabel("Hex thickness").selectOption({ label: '7.5"' });
  await expect(hex).toContainText("choose the stock sheet it is cut from");

  const dialog = await openDialog(hex, "Choose a hex sheet…", "Choose a stock sheet");
  const listed = sheetIn(dialog, sheet);
  await says(listed, "12 up", "$16.00 a sheet");
  await press(listed, "Use 48 × 96");
  await expect(dialog).toHaveCount(0);

  await expect(hex).toContainText(`$500.00/MSF · stock sheet cost, ${sheet}`);
  await sizeIs(page, ["Stock sheet W", "Stock sheet L"], "48", "96");
  await expect(page.getByLabel("Your $/MSF")).toHaveCount(0);

  // Another way: no sheet's cost, a typed price.
  await press(hex, "Type a price instead");
  await expect(page.getByLabel("Your $/MSF")).toBeVisible();
  await closeWith(hex, "Use corrugated board");
  await expect(pickHex).toBeVisible();
});
