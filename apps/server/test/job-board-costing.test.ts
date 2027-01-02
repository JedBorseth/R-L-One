import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { StockLedger } from "../src/shared/index.ts";
import { boardIntoStock, newOperator, newOrderJob, newStockJob } from "./records.ts";
import { type Columns, fixtures, rpc, sql, suite, update, zz } from "./support.ts";

/**
 * Board issued costs the job (PCKt011; go-live questionnaire P7, 2026-12-14): finished stock
 * goes in at the order line's cost price plus, for each box, its sheets times what the board
 * issued cost a sheet less the planned cost (docs/departures.md).
 */

/** A new grade's stock sheet, 48" x 80" unless given, that costs so much on its register. */
const sheetAt = (registerCost: number, deckle16ths?: number, chop16ths?: number) =>
  fixtures.boardPart(undefined, deckle16ths, chop16ths, registerCost);

/** What the tests do with job `woNo`. */
const boardOf = (woNo: number) => ({
  woNo,
  /** What its board costs it now. */
  costing: Effect.map(rpc.getWorksOrder({ woNo }), (job) => job.costs?.board),
  /** Issues sheets of a board to it, off a pallet `of` so many that cost `unitCost` a sheet. */
  issue: (
    partId: number,
    unitCost: number,
    quantity: number,
    { of = 600, heldFor = null as number | null, substitute = false } = {},
  ) =>
    Effect.gen(function* () {
      const palletId = yield* boardIntoStock(partId, of, { unitCost, worksOrderNo: heldFor });
      const [issued] = yield* rpc.issueMaterial({ woNo, palletId, quantity, substitute });
      return issued!;
    }),
});

/**
 * An order job for 1000 at a cost price of 4.00 each, two up on a ZZ stock sheet whose register
 * cost is `registerCost`: 500 sheets.
 */
const newJob = (registerCost = 3.22) =>
  Effect.gen(function* () {
    const board = yield* sheetAt(registerCost);
    const { woNo } = yield* newOrderJob(
      { price: 6, costPrice: 4 },
      {
        machines: 1,
        version: { stockBoardPartId: board.partId, numberOutDeckle: 2, numberOutChop: 1 },
      },
    );
    return { ...boardOf(woNo), board };
  });

/**
 * A job for stock, at the test item's cost of $1.00 each from 1000, 1 up on the stock sheet
 * `sheet` or on mill board of the grade `mill`; `spec` sets anything else on the item.
 */
const stockJob = (
  board: { readonly sheet: number } | { readonly mill: number },
  spec: Columns = {},
  quantity = 1000,
) =>
  Effect.gen(function* () {
    const madeOf =
      "sheet" in board
        ? { stockBoardPartId: board.sheet }
        : {
            // Bought at the size of the test board.
            sheetDeckle16ths: 768,
            sheetChop16ths: 1280,
            supplierMaterialId: yield* fixtures.supplies(yield* fixtures.supplier(), board.mill),
          };
    const version = { numberOutDeckle: 1, numberOutChop: 1, ...madeOf, ...spec };
    const { woNo, m1, op } = yield* newStockJob({ quantity }, { machines: 1, version });
    return { ...boardOf(woNo), operationId: op(m1) };
  });

/** The office puts job `woNo` on `sheets` of the stock sheet `partId`, `up` blanks out of each. */
const putOnStock = (woNo: number, partId: number, sheets: number, up: number) =>
  sql`
    INSERT INTO board_decisions (wo_no, status, choice, stock_part_id, sheets, number_up,
                                 sheet_deckle_16ths, sheet_chop_16ths, decided_at)
    SELECT ${woNo}, 'decided', 'stock', id, ${sheets}, ${up}, deckle_16ths, chop_16ths, now()
    FROM parts WHERE id = ${partId}
  `;

const Few = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

suite("job board costing", (it) => {
  it("says how many of the sheets issued came from stock with no cost", function* () {
    // Nothing says what the sheet costs, its register included.
    const { board, issue, costing } = yield* newJob(0);
    const free = yield* issue(board.partId, 0, 300);
    yield* issue(board.partId, 3.22, 100);
    expect(yield* costing).toMatchObject({ issuedSheets: 400, uncostedSheets: 300 });
    yield* rpc.reverseMaterialIssue({ issueId: free.id });
    expect(yield* costing).toMatchObject({ issuedSheets: 100, uncostedSheets: 0 });
  });

  it("costs the job's stock with a substitute board at its own pallet cost", function* () {
    const { woNo, board, issue, costing } = yield* newJob();
    // Nothing issued: stock would go in at the cost price.
    expect(yield* costing).toMatchObject({
      plannedSheets: 500,
      plannedSheetCost: 3.22,
      plannedFrom: "register",
      issuedSheets: 0,
      issuedCost: 0,
      baseUnitCost: 4,
      adjustmentEach: 0,
      stockUnitCost: 4,
    });

    yield* issue(board.partId, 3.22, 300);
    const other = yield* fixtures.boardPart();
    const substitute = yield* issue(other.partId, 4.1, 200, { substitute: true });
    const job = yield* rpc.getWorksOrder({ woNo });
    // (300 x 3.22 + 200 x 4.10) / 500 = 3.572 a sheet, 0.352 over plan, half a sheet a box.
    expect(job.costs?.board).toMatchObject({
      issuedSheets: 500,
      issuedCost: 1786,
      uncostedSheets: 0,
      adjustmentEach: 0.176,
      stockUnitCost: 4.176,
    });
    expect(job.costs?.material).toBe(1786);

    const receipt = yield* rpc.bookToStock({ woNo, quantity: 1100 });
    expect(receipt.unitCost).toBe(4.176);
    const stock = yield* (yield* StockLedger).lockPallet(receipt.palletIds[0]!);
    expect(stock.unitCost).toBe(4.176);

    // Completing short of the order's need is consistent: the 100 over the line go to
    // waste at the cost the stock carries (P11).
    const completed = yield* rpc.completeWorksOrder({ woNo, leftover: "waste" });
    expect(completed.leftovers).toMatchObject([{ quantity: 100, unitCost: 4.176 }]);

    // Returning the substitute takes its cost back off stock booked after.
    yield* rpc.reverseMaterialIssue({ issueId: substitute.id });
    expect(yield* costing).toMatchObject({
      issuedSheets: 300,
      adjustmentEach: 0,
      stockUnitCost: 4,
    });
    // Stock already booked keeps the cost it went in at.
    expect((yield* rpc.getWorksOrder({ woNo })).receipts[0]?.unitCost).toBe(4.176);
  });

  it("costs the spec's own board at a pallet cost other than its register cost", function* () {
    const { woNo, board, issue, costing } = yield* newJob();
    yield* issue(board.partId, 3.02, 250);
    // 0.20 a sheet under plan, half a sheet a box. Issuing only part of the board does
    // not lower the cost: it is the cost a sheet that counts.
    expect(yield* costing).toMatchObject({ adjustmentEach: -0.1, stockUnitCost: 3.9 });
    expect((yield* rpc.bookToStock({ woNo, quantity: 10 })).unitCost).toBe(3.9);
  });

  it("costs stock board picked with no pallet cost at what the picker was shown", function* () {
    const { board, issue, costing } = yield* newJob();
    yield* issue(board.partId, 0, 250);
    // Its register cost: $0.00 would have made the boxes look free of board.
    expect(yield* costing).toMatchObject({ issuedSheets: 250, issuedCost: 805 });
    // Now some of the free sheets say what they cost.
    yield* boardIntoStock(board.partId, 100, { unitCost: 3.5 });
    yield* issue(board.partId, 0, 10, { of: 10 });
    expect(yield* costing).toMatchObject({ issuedSheets: 260, issuedCost: 840 });
  });

  it("plans from the spec's own board when the sheet has no register cost", function* () {
    const { woNo, board, issue, costing } = yield* newJob(0);
    const other = yield* fixtures.boardPart();
    yield* issue(other.partId, 5, 100, { substitute: true });
    // Only a substitute issued and none of the own board held: the plan is not known.
    expect(yield* costing).toMatchObject({
      plannedSheetCost: null,
      plannedFrom: null,
      adjustmentEach: 0,
      stockUnitCost: 4,
    });

    // Own board held for the job sets the plan.
    const held = yield* boardIntoStock(board.partId, 600, { unitCost: 3, worksOrderNo: woNo });
    expect(yield* costing).toMatchObject({
      plannedSheetCost: 3,
      plannedFrom: "held",
      adjustmentEach: 1,
      stockUnitCost: 5,
    });

    // Once the own board is issued, it is the plan.
    yield* rpc.issueMaterial({ woNo, palletId: held, quantity: 300 });
    // (100 x 5 + 300 x 3) / 400 = 3.5 a sheet, 0.50 over plan, half a sheet a box.
    expect(yield* costing).toMatchObject({
      plannedSheetCost: 3,
      plannedFrom: "issued",
      adjustmentEach: 0.25,
      stockUnitCost: 4.25,
    });
  });

  it("plans a job cut from bigger stock sheets on those sheets, not the item's", function* () {
    const small = yield* fixtures.boardPart();
    const sameGrade = yield* sheetAt(6.5, 1280, 1920);
    const otherGrade = yield* sheetAt(6.5, 1280, 1920);
    yield* update("parts", { id: sameGrade.partId }, { materialId: small.materialId });
    for (const chosen of [sameGrade, otherGrade]) {
      const { woNo, issue, costing } = yield* stockJob(
        { mill: small.materialId },
        { numberOutDeckle: 9 },
      );
      // 1,000 at 9 up: 112 of the item's sheet, which nothing says the cost of.
      expect(yield* costing).toMatchObject({ plannedSheets: 112, plannedSheetCost: null });

      yield* putOnStock(woNo, chosen.partId, 44, 23);
      expect(yield* costing).toMatchObject({
        plannedSheets: 44,
        plannedSheetCost: 6.5,
        plannedFrom: "stock",
      });
      // Three over the 44, at what the pallet cost: the boxes still take 44 at that cost.
      yield* issue(chosen.partId, 6.68, 47, { of: 100 });
      expect(yield* costing).toMatchObject({
        plannedSheets: 44,
        plannedSheetCost: 6.68,
        issuedSheets: 47,
        issuedCost: 313.96,
        adjustmentEach: 0,
        stockUnitCost: 1,
      });
    }
  });

  it("plans the item's own board for what the stock sheets chosen leave", function* () {
    const small = yield* fixtures.boardPart();
    const big = yield* sheetAt(6, 1536, 2560);
    const { woNo, issue, costing } = yield* stockJob(
      { mill: small.materialId },
      { numberOutDeckle: 5 },
    );
    // 20 sheets at 25 up make 500; the other 500 take 100 of the item's own sheet.
    yield* putOnStock(woNo, big.partId, 20, 25);
    expect(yield* costing).toMatchObject({ plannedSheets: 120, plannedSheetCost: null });
    yield* issue(big.partId, 6, 20, { of: 20 });
    expect(yield* costing).toMatchObject({ adjustmentEach: 0 });
    yield* issue(small.partId, 1.2, 50, { of: 50 });
    yield* issue(small.partId, 1.2, 50, { of: 50 });
    // 20 x 6.00 + 100 x 1.20 = 240, over 120 sheets.
    expect(yield* costing).toMatchObject({
      plannedSheets: 120,
      plannedSheetCost: 2,
      issuedSheets: 120,
      issuedCost: 240,
      adjustmentEach: 0,
      stockUnitCost: 1,
    });
  });

  it("compares a sheet of another size with the plan by its area", function* () {
    const small = yield* fixtures.boardPart();
    const big = yield* fixtures.boardPart(undefined, 1536, 2560);
    const { woNo, issue, costing } = yield* stockJob({ mill: small.materialId });
    yield* issue(small.partId, 0.4, 600, { heldFor: woNo });
    // Four times the item's sheet, at four times its cost: 100 stand in for the last 400.
    const stand = yield* issue(big.partId, 1.6, 100, { of: 100, substitute: true });
    expect(yield* costing).toMatchObject({
      plannedSheets: 1000,
      plannedSheetCost: 0.4,
      issuedSheets: 700,
      issuedCost: 400,
      adjustmentEach: 0,
    });
    // At $2.00 each they cost $40 more than planned, over 1,000 boxes.
    yield* rpc.reverseMaterialIssue({ issueId: stand.id });
    yield* issue(big.partId, 2, 100, { of: 100, substitute: true });
    expect(yield* costing).toMatchObject({ adjustmentEach: 0.04, stockUnitCost: 1.04 });
  });

  // Half a mill job's board is its own and half a substitute 10 cents a sheet dearer: whatever
  // the layout, its boxes carry the extra spent, no more.
  it.effect.prop(
    "spreads what the board issued cost over plan across the job's boxes",
    { hundreds: Few(1, 50), up: Few(1, 4), across: Few(1, 3), along: Few(1, 2) },
    ({ hundreds, up, across, along }) =>
      Effect.gen(function* () {
        const quantity = hundreds * 100;
        const board = yield* fixtures.boardPart();
        const other = yield* fixtures.boardPart();
        const { woNo, issue } = yield* stockJob(
          { mill: board.materialId },
          {
            numberOutDeckle: up,
            orderAcross: across,
            orderAlong: along,
            // The test board is the order sheet, so the press sheet is a part of it.
            sheetDeckle16ths: 768 / across,
            sheetChop16ths: 1280 / along,
          },
          quantity,
        );
        const sheets = Math.ceil(quantity / (up * across * along));
        const half = sheets / 2;
        yield* issue(board.partId, 0.4, half, { of: half, heldFor: woNo });
        yield* issue(other.partId, 0.5, half, { of: half, substitute: true });
        const job = yield* rpc.getWorksOrder({ woNo });
        expect(job.boardRequiredQty).toBe(sheets);
        expect(job.costs?.board).toMatchObject({ plannedSheets: sheets, issuedSheets: sheets });
        expect(job.costs!.board!.adjustmentEach).toBeCloseTo((sheets * 0.05) / quantity, 3);
      }),
    { arbitrary: { runs: 6 }, timeout: 60_000 },
  );

  it("costs board sheeted off a roll by the sheet, not the pound", function* () {
    const grade = zz("R");
    yield* rpc.upsertRollGrade({
      code: grade,
      lbPerMsf: 125,
      widths: [{ widthIn: 48, minRolls: 0, rollLbs: 2000 }],
    });
    const roll = yield* rpc.createPart({
      kind: "roll",
      grade,
      rollWidthIn: 48,
      lbPerMsf: 125,
    });
    const sheet = yield* fixtures.boardPart(grade, 640, 768, 0.7);
    const operatorCode = yield* newOperator;
    const costOffRoll = (perLb: number) =>
      Effect.gen(function* () {
        const { woNo, operationId, costing } = yield* stockJob({ sheet: sheet.partId });
        const palletId = yield* boardIntoStock(roll.id, 2000, { unitCost: perLb });
        yield* rpc.planJobRoll({ woNo, palletId });
        // Booking the run takes the planned feet off the roll, in pounds.
        yield* rpc.bookProduction({ operationId, goodQty: 1000, operatorCode });
        return (yield* costing)!;
      });
    // 1,000 sheets 40 x 48 are 13,333 sq ft: 1,666.65 lb, $700 at $0.42 a pound, as planned.
    const planned = yield* costOffRoll(0.42);
    expect(planned.issuedSheets).toBeCloseTo(1000, 1);
    expect(planned).toMatchObject({ issuedCost: 699.99, stockUnitCost: 1 });
    // $750 at $0.45: 5 cents a sheet over, 1 sheet a box.
    expect(yield* costOffRoll(0.45)).toMatchObject({ issuedCost: 749.99, stockUnitCost: 1.05 });
  });

  it("costs a tray and lid as planned on their own planned sheets", function* () {
    const tray = yield* sheetAt(0.5);
    const lid = yield* fixtures.boardPart(undefined, 200, 300);
    const { woNo, issue, costing } = yield* stockJob(
      { sheet: tray.partId },
      { blank2Width16ths: 200, blank2Length16ths: 300 },
    );
    yield* issue(tray.partId, 0.5, 1000, { of: 1000 });
    expect((yield* costing)?.stockUnitCost).toBe(1);
    yield* issue(lid.partId, 0.2, 1000, { of: 1000, substitute: true });
    expect((yield* costing)?.stockUnitCost).toBe(1);
    expect((yield* rpc.getWorksOrder({ woNo })).costs?.material).toBe(700);
  });

  it("takes the board $0 trim saves off a stock-sheet job and a mill-board job alike", function* () {
    const board = yield* sheetAt(0.4);
    yield* boardIntoStock(board.partId, 1000, { unitCost: 0.4 });
    const trim = yield* rpc.moveToTrim({
      source: "stock",
      fromPartId: board.partId,
      materialId: board.materialId,
      width16ths: 768,
      length16ths: 1280,
      quantity: 1000,
      reason: "ZZ excess",
    });
    for (const on of [{ sheet: board.partId }, { mill: board.materialId }]) {
      const { woNo, issue } = yield* stockJob(on);
      yield* issue(board.partId, 0.4, 500, { of: 500, heldFor: woNo });
      yield* rpc.issueMaterial({ woNo, partId: trim.partId, quantity: 500, substitute: true });
      // $200 of board where the cost price has $400: 20 cents a box less.
      expect((yield* rpc.bookToStock({ woNo, quantity: 1000 })).unitCost).toBe(0.8);
    }
  });

  // The test item costs $1.30 each at 500 and $1.00 each from 1,000.
  it("keeps a stock job at the item's cost for its quantity when that changes", function* () {
    const board = yield* fixtures.boardPart();
    const costOf = (raised: number, quantity: number) =>
      Effect.gen(function* () {
        const { woNo, costing } = yield* stockJob({ sheet: board.partId }, {}, raised);
        yield* rpc.updateWorksOrder({ woNo, quantity });
        return (yield* costing)?.stockUnitCost;
      });
    expect(yield* costOf(500, 500)).toBe(1.3);
    expect(yield* costOf(500, 1000)).toBe(1);
    expect(yield* costOf(1000, 500)).toBe(1.3);
  });
});
