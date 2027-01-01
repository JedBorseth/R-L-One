import { expect, layer } from "@effect/vitest";
import {
  BoardDecisionRpcs,
  BoardLotRpcs,
  type IsoDate,
  ProductionRpcs,
  PurchasingRpcs,
  SalesOrderRpcs,
  StockBoardRpcs,
  StockReportRpcs,
  StockRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { BoardDecisionHandlers } from "../src/purchasing/boardDecisionHandlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { StockBoardHandlers } from "../src/purchasing/stockBoardHandlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { BoardLotHandlers } from "../src/stock/boardLotHandlers.ts";
import { StockHandlers, StockReportHandlers } from "../src/stock/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

const TestLive = testLayer(
  Layer.mergeAll(
    BoardDecisionHandlers,
    BoardLotHandlers,
    ProductionHandlers,
    PurchasingHandlers,
    SalesOrderHandlers,
    StockBoardHandlers,
    StockHandlers,
    StockReportHandlers,
  ),
);

/**
 * The sheets open jobs still need of a stock sheet, and so what is left to promise, on the
 * Material stock list and Board stock.
 */

/** 600 free sheets of a stock sheet, and what the Material stock list says of it. */
const sheetInStock = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ledger = yield* StockLedger;
  const stock = yield* RpcTest.makeClient(StockRpcs);
  const reports = yield* RpcTest.makeClient(StockReportRpcs);
  const jobs = yield* RpcTest.makeClient(ProductionRpcs);
  const sheet = yield* fixtures.boardPart();
  const receive = (partId: number, quantity: number) =>
    ledger.receive({ type: "adjustment", partId, quantity, unitCost: 1, reference: "ZZ" });
  yield* receive(sheet.partId, 600);
  const { partNo } = yield* stock.getPart({ id: sheet.partId });
  const figures = reports.materialStockList({ search: partNo, show: "all" }).pipe(
    Effect.map(([line]) => ({
      physical: line!.physical,
      required: line!.required,
      available: line!.available,
    })),
  );
  /** An open job for 1,000 boxes, two up: 500 sheets of the spec's board. */
  const newJob = (board: { stockSheet: number } | { millBoard: number }) =>
    Effect.gen(function* () {
      const customerCode = yield* fixtures.customer();
      const machine = yield* fixtures.machine();
      const { specVersionId } = yield* fixtures.spec(customerCode, { machines: [machine] });
      yield* sql`
        UPDATE spec_versions SET number_out_deckle = 2,
          stock_board_part_id = ${"stockSheet" in board ? board.stockSheet : null},
          supplier_material_id = ${"millBoard" in board ? board.millBoard : null}
        WHERE id = ${specVersionId}
      `;
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      const [job] = yield* sql<{ woNo: number }>`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
        VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
        RETURNING wo_no AS "woNo"
      `;
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
        VALUES (${job!.woNo}, 20, ${machine}, 1000)
      `;
      return job!.woNo;
    }).pipe(Effect.orDie);
  return { sheet, figures, newJob, receive, jobs };
});

const NEEDS_500 = { physical: 600, required: 500, available: 100 };

layer(TestLive)("sheets open jobs still need", (it) => {
  it.effect("counts the sheets a board decision put a job on", () =>
    Effect.gen(function* () {
      const { sheet, figures, newJob } = yield* sheetInStock;
      const decisions = yield* RpcTest.makeClient(BoardDecisionRpcs);
      const mill = yield* fixtures.boardPart();
      const woNo = yield* newJob({
        millBoard: yield* fixtures.supplies(yield* fixtures.supplier(), mill.materialId),
      });
      yield* decisions.useStockBoardForJob({ woNo, stockPartId: sheet.partId, sheets: 500 });
      expect(yield* figures).toEqual(NEEDS_500);
    }),
  );

  it.effect("stops counting a job that ran on rack trim", () =>
    Effect.gen(function* () {
      const { sheet, figures, newJob } = yield* sheetInStock;
      const lots = yield* RpcTest.makeClient(BoardLotRpcs);
      const woNo = yield* newJob({ stockSheet: sheet.partId });
      expect(yield* figures).toEqual(NEEDS_500);
      yield* lots.markRackTrim({ woNo, poRef: null });
      expect(yield* figures).toEqual({ physical: 600, required: 0, available: 600 });
    }),
  );

  it.effect("stops counting a job given all its sheets on a substitute board", () =>
    Effect.gen(function* () {
      const { sheet, figures, newJob, receive, jobs } = yield* sheetInStock;
      const woNo = yield* newJob({ stockSheet: sheet.partId });
      expect(yield* figures).toEqual(NEEDS_500);
      const other = yield* fixtures.boardPart();
      yield* jobs.issueMaterial({
        woNo,
        palletId: yield* receive(other.partId, 500),
        quantity: 500,
        substitute: true,
      });
      const job = yield* jobs.getWorksOrder({ woNo });
      expect([job.boardRequiredQty, job.boardIssuedQty]).toEqual([500, 500]);
      expect(yield* figures).toEqual({ physical: 600, required: 0, available: 600 });
    }),
  );

  it.effect("keeps the second component's sheets when only the first component's are issued", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      const { sheet, figures, newJob, receive, jobs } = yield* sheetInStock;
      const woNo = yield* newJob({ stockSheet: sheet.partId });
      // The lid: 20" x 30", one up on a sheet of its own size in the same grade.
      const [lid] = yield* sql<{ id: number; partNo: string }>`
        INSERT INTO parts (part_no, kind, material_id, deckle_16ths, chop_16ths, is_stock_board)
        VALUES (${zz("LID")}, 'board', ${sheet.materialId}, 320, 480, true)
        RETURNING id, part_no AS "partNo"
      `;
      yield* sql`
        UPDATE spec_versions SET blank2_width_16ths = 320, blank2_length_16ths = 480,
          number_out_deckle2 = 1, number_out_chop2 = 1
        WHERE id = (SELECT p.spec_version_id FROM works_orders w JOIN parts p ON p.id = w.part_id
                    WHERE w.wo_no = ${woNo})
      `;
      const lids = reports
        .materialStockList({ search: lid!.partNo, show: "all" })
        .pipe(Effect.map(([line]) => line!.required));
      expect([(yield* figures).required, yield* lids]).toEqual([500, 1000]);
      // The boxes' sheets with overage, then a substitute for some of the lids.
      yield* jobs.issueMaterial({ woNo, partId: sheet.partId, quantity: 525 });
      expect([(yield* figures).required, yield* lids]).toEqual([0, 1000]);
      const other = yield* fixtures.boardPart();
      yield* jobs.issueMaterial({
        woNo,
        palletId: yield* receive(other.partId, 300),
        quantity: 300,
        substitute: true,
      });
      expect([(yield* figures).required, yield* lids]).toEqual([0, 700]);
    }),
  );

  it.effect("stops counting a job once its material issue is marked complete", () =>
    Effect.gen(function* () {
      const { sheet, figures, newJob, jobs } = yield* sheetInStock;
      const woNo = yield* newJob({ stockSheet: sheet.partId });
      yield* jobs.issueMaterial({ woNo, partId: sheet.partId, quantity: 480 });
      expect(yield* figures).toEqual({ physical: 120, required: 20, available: 100 });
      const job = yield* jobs.getWorksOrder({ woNo });
      yield* jobs.bookProduction({
        operationId: job.operations[0]!.id,
        goodQty: 960,
        operatorCode: yield* fixtures.referenceCode("operator", "ZZOP1"),
        materialIssueComplete: true,
      });
      expect((yield* jobs.getWorksOrder({ woNo })).status).toBe("in_progress");
      expect(yield* figures).toEqual({ physical: 120, required: 0, available: 120 });
    }),
  );
});

/** An open job for `quantity` boxes cut one up from the stock sheet `boardPartId`. */
const jobOnSheet = (boardPartId: number, quantity: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode);
    yield* sql`
      UPDATE spec_versions SET stock_board_part_id = ${boardPartId} WHERE id = ${specVersionId}
    `;
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const [job] = yield* sql<{ woNo: number }>`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, ${quantity}, current_date + 14)
      RETURNING wo_no AS "woNo"
    `;
    return job!.woNo;
  }).pipe(Effect.orDie);

layer(TestLive)("minimum stock list", (it) => {
  it.effect("stock already held for an order is not taken off again as that order's need", () =>
    Effect.gen(function* () {
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const jobs = yield* RpcTest.makeClient(ProductionRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { machines: [yield* fixtures.machine()] });
      const { line } = yield* orders.createOrderFromSpec({
        specNo: spec.specNo,
        quantity: 1000,
        dueOn: "2033-03-04" as IsoDate,
      });
      const partId = line.partId!;
      // The order's 1,000 are made and held for it; 300 more are free, 100 over the minimum.
      yield* jobs.bookToStock({ woNo: line.worksOrderNo!, quantity: 1000 });
      yield* stock.adjustStock({ partId, quantityDelta: 300, reasonText: "ZZ found" });
      yield* stock.updatePart({ id: partId, minStock: 200 });
      const lines = yield* stock.minimumStockList({ mode: "availableLessOrders", customerCode });
      expect(lines.map((l) => ({ free: l.free, shortfall: l.shortfall }))).toEqual([]);
      // Free stock under the minimum is still listed, by what it is short.
      yield* stock.updatePart({ id: partId, minStock: 350 });
      const short = yield* stock.minimumStockList({ mode: "availableLessOrders", customerCode });
      expect(short.map((l) => l.shortfall)).toEqual([50]);
    }),
  );

  it.effect("board held for a job is not taken off again as that job's need", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      const { partId } = yield* fixtures.boardPart();
      const { partNo } = yield* stock.updatePart({ id: partId, minStock: 100 });
      const woNo = yield* jobOnSheet(partId, 500);
      const receive = (quantity: number, worksOrderNo: number | null) =>
        ledger.receive({
          type: "adjustment",
          partId,
          quantity,
          unitCost: 1,
          reference: "ZZ",
          worksOrderNo,
        });
      yield* receive(500, woNo);
      yield* receive(200, null);
      // The Material stock list has it right: 700 less the job's 500 leaves 200.
      const [material] = yield* reports.materialStockList({ search: partNo });
      expect(material!.available).toBe(200);
      const lines = yield* stock.minimumStockList({
        mode: "availableLessOrders",
        partFrom: partNo,
        partTo: partNo,
      });
      expect(lines.map((l) => ({ free: l.free, shortfall: l.shortfall }))).toEqual([]);
    }),
  );

  it.effect("board on order for a job does not cover a stock sheet's minimum", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const boards = yield* RpcTest.makeClient(StockBoardRpcs);
      const { partId, materialId } = yield* fixtures.boardPart();
      const { partNo } = yield* stock.updatePart({ id: partId, minStock: 100 });
      const supplierCode = yield* fixtures.supplier();
      yield* fixtures.supplies(supplierCode, materialId);
      const woNo = yield* jobOnSheet(partId, 500);
      yield* purchasing.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId, quantity: 500, price: 1, worksOrderNo: woNo }],
      });
      const board = (yield* boards.listStockBoard({})).find((l) => l.partId === partId)!;
      expect([board.onOrder, board.level, board.reorderSheets]).toEqual([500, "below_min", 100]);
      const short = () =>
        stock
          .minimumStockList({ partFrom: partNo, partTo: partNo })
          .pipe(Effect.map((lines) => lines.map((l) => l.shortfall)));
      expect(yield* short()).toEqual([100]);
      // Board on order for stock does cover it.
      yield* purchasing.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId, quantity: 100, price: 1 }],
      });
      expect(yield* short()).toEqual([]);
    }),
  );

  it.effect("a bought-in part open kits still need comes off what is available", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ledger = yield* StockLedger;
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      const partNo = zz("TAPE");
      const tape = yield* stock.createPart({ kind: "other", partNo, minStock: 100 });
      const customerCode = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customerCode);
      const kitPart = yield* fixtures.finishedPart(specVersionId, customerCode);
      const [kit] = yield* sql<{ woNo: number }>`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
        VALUES (next_number('sales_order'), ${kitPart}, 200, current_date + 14)
        RETURNING wo_no AS "woNo"
      `;
      yield* sql`
        INSERT INTO kit_job_components (kit_wo_no, seq, part_id, qty_per_kit)
        VALUES (${kit!.woNo}, 1, ${tape.id}, 2)
      `;
      const receive = (quantity: number, worksOrderNo: number | null) =>
        ledger.receive({
          type: "adjustment",
          partId: tape.id,
          quantity,
          unitCost: 1,
          reference: "ZZ",
          worksOrderNo,
        });
      // 400 needed: 150 held for the kits, so 250 are still to come off the 300 free.
      yield* receive(150, kit!.woNo);
      yield* receive(300, null);
      const [material] = yield* reports.materialStockList({ search: partNo });
      expect([material!.required, material!.available]).toEqual([400, 50]);
      const lines = yield* stock.minimumStockList({
        mode: "availableLessOrders",
        partFrom: partNo,
        partTo: partNo,
      });
      expect(lines.map((l) => l.shortfall)).toEqual([50]);
    }),
  );
});
