import { expect, layer } from "@effect/vitest";
import {
  BoardLotRpcs,
  type IsoDate,
  ProductionRpcs,
  RollStockRpcs,
  StockRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { BoardLotHandlers } from "../src/stock/boardLotHandlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { RollStockHandlers } from "../src/stock/rollStockHandlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Board issued costs the job (PCKt011; go-live questionnaire P7, 2026-12-14): finished stock
 * goes in at the order line's cost price plus, for each box, its sheets times what the board
 * issued cost a sheet less the planned cost (docs/departures.md).
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/**
 * An order job for 1000 at a cost price of 4.00 each, two up on a ZZ stock sheet whose register
 * cost is `registerCost`: 500 sheets.
 */
const newJob = (registerCost = 3.22) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const client = yield* RpcTest.makeClient(ProductionRpcs);
    const customerCode = yield* fixtures.customer();
    const m1 = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [m1] });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const board = yield* fixtures.boardPart();
    yield* sql`UPDATE parts SET sheet_cost = ${registerCost} WHERE id = ${board.partId}`;
    yield* sql`
      UPDATE spec_versions SET stock_board_part_id = ${board.partId}, number_out_deckle = 2,
                               number_out_chop = 1
      WHERE id = ${spec.specVersionId}
    `;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ1')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 6, 'EAC', 4, '2033-03-03'::date)
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    const woNo = orderNo * 100 + 1;
    yield* sql`
      INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
      VALUES (${woNo}, ${line!.id}, ${partId}, 1000, '2033-03-03')
    `;
    yield* sql`
      INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
      VALUES (${woNo}, 20, ${m1}, 1000)
    `;
    return { client, woNo, board };
  }).pipe(Effect.orDie);

/** A pallet of `partId` at `unitCost` a sheet, held for `worksOrderNo` when given. */
const pallet = (
  partId: number,
  unitCost: number,
  quantity = 600,
  worksOrderNo: number | null = null,
) =>
  Effect.gen(function* () {
    return yield* (yield* StockLedger).receive({
      type: "adjustment",
      partId,
      quantity,
      unitCost,
      reference: "ZZ test board",
      worksOrderNo,
    });
  });

/**
 * A job for stock, at the test item's cost of $1.00 each from 1000, 1 up on the stock sheet
 * `sheet` or on mill board of the grade `mill`; `spec` sets anything else on the item.
 */
const stockJob = (
  board: { readonly sheet: number } | { readonly mill: number },
  spec: Record<string, number> = {},
  quantity = 1000,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const client = yield* RpcTest.makeClient(ProductionRpcs);
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode, {
      machines: [yield* fixtures.machine()],
    });
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    yield* sql`
      UPDATE spec_versions SET ${sql.update({
        number_out_deckle: 1,
        number_out_chop: 1,
        ...("sheet" in board
          ? { stock_board_part_id: board.sheet }
          : {
              // Bought at the size of the test board.
              sheet_deckle_16ths: 768,
              sheet_chop_16ths: 1280,
              supplier_material_id: yield* fixtures.supplies(
                yield* fixtures.supplier(),
                board.mill,
              ),
            }),
        ...spec,
      })} WHERE id = ${specVersionId}
    `;
    const job = yield* client.createStockWorksOrder({
      partId,
      quantity,
      dueOn: "2033-03-03" as IsoDate,
    });
    return { client, woNo: job.woNo, operationId: job.operations[0]!.id };
  }).pipe(Effect.orDie);

const registerCost = (partId: number, cost: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE parts SET sheet_cost = ${cost} WHERE id = ${partId}`;
  }).pipe(Effect.orDie);

/** The office puts job `woNo` on `sheets` of the stock sheet `partId`, `up` blanks out of each. */
const putOnStock = (woNo: number, partId: number, sheets: number, up: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO board_decisions (wo_no, status, choice, stock_part_id, sheets, number_up,
                                   sheet_deckle_16ths, sheet_chop_16ths, decided_at)
      SELECT ${woNo}, 'decided', 'stock', id, ${sheets}, ${up}, deckle_16ths, chop_16ths, now()
      FROM parts WHERE id = ${partId}
    `;
  }).pipe(Effect.orDie);

const Few = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

layer(
  testLayer(Layer.mergeAll(ProductionHandlers, StockHandlers, BoardLotHandlers, RollStockHandlers)),
)("job board costing", (it) => {
  it.effect("says how many of the sheets issued came from stock with no cost", () =>
    Effect.gen(function* () {
      // Nothing says what the sheet costs, its register included.
      const { client, woNo, board } = yield* newJob(0);
      const free = yield* pallet(board.partId, 0);
      const [issue] = yield* client.issueMaterial({ woNo, palletId: free, quantity: 300 });
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(board.partId, 3.22),
        quantity: 100,
      });
      const costing = client.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.costs?.board));
      expect(yield* costing).toMatchObject({ issuedSheets: 400, uncostedSheets: 300 });
      yield* client.reverseMaterialIssue({ issueId: issue!.id });
      expect(yield* costing).toMatchObject({ issuedSheets: 100, uncostedSheets: 0 });
    }),
  );

  it.effect("costs the job's stock with a substitute board at its own pallet cost", () =>
    Effect.gen(function* () {
      const { client, woNo, board } = yield* newJob();
      let job = yield* client.getWorksOrder({ woNo });
      // Nothing issued: stock would go in at the cost price.
      expect(job.costs?.board).toMatchObject({
        plannedSheets: 500,
        plannedSheetCost: 3.22,
        plannedFrom: "register",
        issuedSheets: 0,
        issuedCost: 0,
        baseUnitCost: 4,
        adjustmentEach: 0,
        stockUnitCost: 4,
      });

      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(board.partId, 3.22),
        quantity: 300,
      });
      const other = yield* fixtures.boardPart();
      const [substitute] = yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(other.partId, 4.1),
        quantity: 200,
        substitute: true,
      });
      job = yield* client.getWorksOrder({ woNo });
      // (300 x 3.22 + 200 x 4.10) / 500 = 3.572 a sheet, 0.352 over plan, half a sheet a box.
      expect(job.costs?.board).toMatchObject({
        issuedSheets: 500,
        issuedCost: 1786,
        uncostedSheets: 0,
        adjustmentEach: 0.176,
        stockUnitCost: 4.176,
      });
      expect(job.costs?.material).toBe(1786);

      const receipt = yield* client.bookToStock({ woNo, quantity: 1100 });
      expect(receipt.unitCost).toBe(4.176);
      const stock = yield* (yield* StockLedger).lockPallet(receipt.palletIds[0]!);
      expect(stock.unitCost).toBe(4.176);

      // Completing short of the order's need is consistent: the 100 over the line go to
      // waste at the cost the stock carries (P11).
      const completed = yield* client.completeWorksOrder({ woNo, leftover: "waste" });
      expect(completed.leftovers).toMatchObject([{ quantity: 100, unitCost: 4.176 }]);

      // Returning the substitute takes its cost back off stock booked after.
      yield* client.reverseMaterialIssue({ issueId: substitute!.id });
      job = yield* client.getWorksOrder({ woNo });
      expect(job.costs?.board).toMatchObject({
        issuedSheets: 300,
        adjustmentEach: 0,
        stockUnitCost: 4,
      });
      // Stock already booked keeps the cost it went in at.
      expect((yield* client.getWorksOrder({ woNo })).receipts[0]?.unitCost).toBe(4.176);
    }),
  );

  it.effect("costs the spec's own board at a pallet cost other than its register cost", () =>
    Effect.gen(function* () {
      const { client, woNo, board } = yield* newJob();
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(board.partId, 3.02),
        quantity: 250,
      });
      const job = yield* client.getWorksOrder({ woNo });
      // 0.20 a sheet under plan, half a sheet a box. Issuing only part of the board does
      // not lower the cost: it is the cost a sheet that counts.
      expect(job.costs?.board).toMatchObject({ adjustmentEach: -0.1, stockUnitCost: 3.9 });
      expect((yield* client.bookToStock({ woNo, quantity: 10 })).unitCost).toBe(3.9);
    }),
  );

  it.effect("costs stock board picked with no pallet cost at what the picker was shown", () =>
    Effect.gen(function* () {
      const { client, woNo, board } = yield* newJob();
      const costing = client.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.costs?.board));
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(board.partId, 0),
        quantity: 250,
      });
      // Its register cost: $0.00 would have made the boxes look free of board.
      expect(yield* costing).toMatchObject({ issuedSheets: 250, issuedCost: 805 });
      // Now some of the free sheets say what they cost.
      yield* pallet(board.partId, 3.5, 100);
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(board.partId, 0, 10),
        quantity: 10,
      });
      expect(yield* costing).toMatchObject({ issuedSheets: 260, issuedCost: 840 });
    }),
  );

  it.effect("plans from the spec's own board when the sheet has no register cost", () =>
    Effect.gen(function* () {
      const { client, woNo, board } = yield* newJob(0);
      const other = yield* fixtures.boardPart();
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(other.partId, 5),
        quantity: 100,
        substitute: true,
      });
      // Only a substitute issued and none of the own board held: the plan is not known.
      let job = yield* client.getWorksOrder({ woNo });
      expect(job.costs?.board).toMatchObject({
        plannedSheetCost: null,
        plannedFrom: null,
        adjustmentEach: 0,
        stockUnitCost: 4,
      });

      // Own board held for the job sets the plan.
      const held = yield* pallet(board.partId, 3);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE pallets SET works_order_no = ${woNo} WHERE id = ${held}`;
      job = yield* client.getWorksOrder({ woNo });
      expect(job.costs?.board).toMatchObject({
        plannedSheetCost: 3,
        plannedFrom: "held",
        adjustmentEach: 1,
        stockUnitCost: 5,
      });

      // Once the own board is issued, it is the plan.
      yield* client.issueMaterial({ woNo, palletId: held, quantity: 300 });
      job = yield* client.getWorksOrder({ woNo });
      // (100 x 5 + 300 x 3) / 400 = 3.5 a sheet, 0.50 over plan, half a sheet a box.
      expect(job.costs?.board).toMatchObject({
        plannedSheetCost: 3,
        plannedFrom: "issued",
        adjustmentEach: 0.25,
        stockUnitCost: 4.25,
      });
    }),
  );

  it.effect("plans a job cut from bigger stock sheets on those sheets, not the item's", () =>
    Effect.gen(function* () {
      const small = yield* fixtures.boardPart();
      const sameGrade = yield* fixtures.boardPart(zz("G"), 1280, 1920);
      const otherGrade = yield* fixtures.boardPart(zz("G"), 1280, 1920);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE parts SET material_id = ${small.materialId} WHERE id = ${sameGrade.partId}`;
      for (const chosen of [sameGrade, otherGrade]) {
        yield* registerCost(chosen.partId, 6.5);
        const { client, woNo } = yield* stockJob(
          { mill: small.materialId },
          { number_out_deckle: 9 },
        );
        const costing = client.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.costs?.board));
        // 1,000 at 9 up: 112 of the item's sheet, which nothing says the cost of.
        expect(yield* costing).toMatchObject({ plannedSheets: 112, plannedSheetCost: null });

        yield* putOnStock(woNo, chosen.partId, 44, 23);
        expect(yield* costing).toMatchObject({
          plannedSheets: 44,
          plannedSheetCost: 6.5,
          plannedFrom: "stock",
        });
        // Three over the 44, at what the pallet cost: the boxes still take 44 at that cost.
        yield* client.issueMaterial({
          woNo,
          palletId: yield* pallet(chosen.partId, 6.68, 100),
          quantity: 47,
        });
        expect(yield* costing).toMatchObject({
          plannedSheets: 44,
          plannedSheetCost: 6.68,
          issuedSheets: 47,
          issuedCost: 313.96,
          adjustmentEach: 0,
          stockUnitCost: 1,
        });
      }
    }),
  );

  it.effect("plans the item's own board for what the stock sheets chosen leave", () =>
    Effect.gen(function* () {
      const small = yield* fixtures.boardPart();
      const big = yield* fixtures.boardPart(undefined, 1536, 2560);
      yield* registerCost(big.partId, 6);
      const { client, woNo } = yield* stockJob(
        { mill: small.materialId },
        { number_out_deckle: 5 },
      );
      const costing = client.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.costs?.board));
      // 20 sheets at 25 up make 500; the other 500 take 100 of the item's own sheet.
      yield* putOnStock(woNo, big.partId, 20, 25);
      expect(yield* costing).toMatchObject({ plannedSheets: 120, plannedSheetCost: null });
      const issue = (partId: number, unitCost: number, quantity: number) =>
        pallet(partId, unitCost, quantity).pipe(
          Effect.flatMap((palletId) => client.issueMaterial({ woNo, palletId, quantity })),
        );
      yield* issue(big.partId, 6, 20);
      expect(yield* costing).toMatchObject({ adjustmentEach: 0 });
      yield* issue(small.partId, 1.2, 50);
      yield* issue(small.partId, 1.2, 50);
      // 20 x 6.00 + 100 x 1.20 = 240, over 120 sheets.
      expect(yield* costing).toMatchObject({
        plannedSheets: 120,
        plannedSheetCost: 2,
        issuedSheets: 120,
        issuedCost: 240,
        adjustmentEach: 0,
        stockUnitCost: 1,
      });
    }),
  );

  it.effect("compares a sheet of another size with the plan by its area", () =>
    Effect.gen(function* () {
      const small = yield* fixtures.boardPart();
      const big = yield* fixtures.boardPart(undefined, 1536, 2560);
      const { client, woNo } = yield* stockJob({ mill: small.materialId });
      const costing = client.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.costs?.board));
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(small.partId, 0.4, 600, woNo),
        quantity: 600,
      });
      // Four times the item's sheet, at four times its cost: 100 stand in for the last 400.
      const stand = yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(big.partId, 1.6, 100),
        quantity: 100,
        substitute: true,
      });
      expect(yield* costing).toMatchObject({
        plannedSheets: 1000,
        plannedSheetCost: 0.4,
        issuedSheets: 700,
        issuedCost: 400,
        adjustmentEach: 0,
      });
      // At $2.00 each they cost $40 more than planned, over 1,000 boxes.
      yield* client.reverseMaterialIssue({ issueId: stand[0]!.id });
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(big.partId, 2, 100),
        quantity: 100,
        substitute: true,
      });
      expect(yield* costing).toMatchObject({ adjustmentEach: 0.04, stockUnitCost: 1.04 });
    }),
  );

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
        const { client, woNo } = yield* stockJob(
          { mill: board.materialId },
          {
            number_out_deckle: up,
            order_across: across,
            order_along: along,
            // The test board is the order sheet, so the press sheet is a part of it.
            sheet_deckle_16ths: 768 / across,
            sheet_chop_16ths: 1280 / along,
          },
          quantity,
        );
        const sheets = Math.ceil(quantity / (up * across * along));
        const own = yield* pallet(board.partId, 0.4, sheets / 2, woNo);
        yield* client.issueMaterial({ woNo, palletId: own, quantity: sheets / 2 });
        yield* client.issueMaterial({
          woNo,
          palletId: yield* pallet(other.partId, 0.5, sheets / 2),
          quantity: sheets / 2,
          substitute: true,
        });
        const job = yield* client.getWorksOrder({ woNo });
        expect(job.boardRequiredQty).toBe(sheets);
        expect(job.costs?.board).toMatchObject({ plannedSheets: sheets, issuedSheets: sheets });
        expect(job.costs!.board!.adjustmentEach).toBeCloseTo((sheets * 0.05) / quantity, 3);
      }),
    { arbitrary: { runs: 6 }, timeout: 60_000 },
  );

  it.effect("costs board sheeted off a roll by the sheet, not the pound", () =>
    Effect.gen(function* () {
      const rolls = yield* RpcTest.makeClient(RollStockRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const grade = zz("R");
      yield* rolls.upsertRollGrade({
        code: grade,
        lbPerMsf: 125,
        widths: [{ widthIn: 48, minRolls: 0, rollLbs: 2000 }],
      });
      const roll = yield* stock.createPart({
        kind: "roll",
        grade,
        rollWidthIn: 48,
        lbPerMsf: 125,
      });
      const sheet = yield* fixtures.boardPart(grade, 640, 768);
      yield* registerCost(sheet.partId, 0.7);
      const operatorCode = yield* fixtures.referenceCode("operator", zz("OP"));
      const costOffRoll = (perLb: number) =>
        Effect.gen(function* () {
          const { client, woNo, operationId } = yield* stockJob({ sheet: sheet.partId });
          yield* rolls.planJobRoll({ woNo, palletId: yield* pallet(roll.id, perLb, 2000) });
          // Booking the run takes the planned feet off the roll, in pounds.
          yield* client.bookProduction({ operationId, goodQty: 1000, operatorCode });
          return (yield* client.getWorksOrder({ woNo })).costs!.board!;
        });
      // 1,000 sheets 40 x 48 are 13,333 sq ft: 1,666.65 lb, $700 at $0.42 a pound, as planned.
      const planned = yield* costOffRoll(0.42);
      expect(planned.issuedSheets).toBeCloseTo(1000, 1);
      expect(planned).toMatchObject({ issuedCost: 699.99, stockUnitCost: 1 });
      // $750 at $0.45: 5 cents a sheet over, 1 sheet a box.
      expect(yield* costOffRoll(0.45)).toMatchObject({ issuedCost: 749.99, stockUnitCost: 1.05 });
    }),
  );

  it.effect("costs a tray and lid as planned on their own planned sheets", () =>
    Effect.gen(function* () {
      const tray = yield* fixtures.boardPart();
      yield* registerCost(tray.partId, 0.5);
      const lid = yield* fixtures.boardPart(undefined, 200, 300);
      const { client, woNo } = yield* stockJob(
        { sheet: tray.partId },
        { blank2_width_16ths: 200, blank2_length_16ths: 300 },
      );
      const stockCost = client
        .getWorksOrder({ woNo })
        .pipe(Effect.map((job) => job.costs?.board?.stockUnitCost));
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(tray.partId, 0.5, 1000),
        quantity: 1000,
      });
      expect(yield* stockCost).toBe(1);
      yield* client.issueMaterial({
        woNo,
        palletId: yield* pallet(lid.partId, 0.2, 1000),
        quantity: 1000,
        substitute: true,
      });
      expect(yield* stockCost).toBe(1);
      expect((yield* client.getWorksOrder({ woNo })).costs?.material).toBe(700);
    }),
  );

  it.effect("takes the board $0 trim saves off a stock-sheet job and a mill-board job alike", () =>
    Effect.gen(function* () {
      const lots = yield* RpcTest.makeClient(BoardLotRpcs);
      const board = yield* fixtures.boardPart();
      yield* registerCost(board.partId, 0.4);
      yield* pallet(board.partId, 0.4, 1000);
      const trim = yield* lots.moveToTrim({
        source: "stock",
        fromPartId: board.partId,
        materialId: board.materialId,
        width16ths: 768,
        length16ths: 1280,
        quantity: 1000,
        reason: "ZZ excess",
      });
      for (const on of [{ sheet: board.partId }, { mill: board.materialId }]) {
        const { client, woNo } = yield* stockJob(on);
        const bought = yield* pallet(board.partId, 0.4, 500, woNo);
        yield* client.issueMaterial({ woNo, palletId: bought, quantity: 500 });
        yield* client.issueMaterial({
          woNo,
          partId: trim.partId,
          quantity: 500,
          substitute: true,
        });
        // $200 of board where the cost price has $400: 20 cents a box less.
        expect((yield* client.bookToStock({ woNo, quantity: 1000 })).unitCost).toBe(0.8);
      }
    }),
  );

  // The test item costs $1.30 each at 500 and $1.00 each from 1,000.
  it.effect("keeps a stock job at the item's cost for its quantity when that changes", () =>
    Effect.gen(function* () {
      const board = yield* fixtures.boardPart();
      const costOf = (raised: number, quantity: number) =>
        Effect.gen(function* () {
          const { client, woNo } = yield* stockJob({ sheet: board.partId }, {}, raised);
          yield* client.updateWorksOrder({ woNo, quantity });
          return (yield* client.getWorksOrder({ woNo })).costs?.board?.stockUnitCost;
        });
      expect(yield* costOf(500, 500)).toBe(1.3);
      expect(yield* costOf(500, 1000)).toBe(1);
      expect(yield* costOf(1000, 500)).toBe(1.3);
    }),
  );
});
