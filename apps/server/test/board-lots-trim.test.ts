import { expect, layer } from "@effect/vitest";
import {
  BoardLotRpcs,
  CloseOutRpcs,
  ProductionRpcs,
  PurchasingRpcs,
  StockRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CloseOutHandlers } from "../src/production/closeOutHandlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { BoardLotHandlers } from "../src/stock/boardLotHandlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { fixtures, rolledBack, testLayer, testUser, zz } from "./support.ts";

/**
 * Board by the sheet, by PO, and trim at $0 (docs/departures.md, "Board is tracked by the
 * sheet, by PO" and "Trim is reused at $0"): one total of sheets per size, each lot keeping
 * the PO it came in on, recall tracing from a PO to jobs and orders, Move to trim, trim added
 * by hand, rack trim, the trim cut-off, and splitting a finished pallet.
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeQty = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ qty: Schema.Number })));

/** A made-up board PO reference, as on a load tag. */
const poRef = () => zz("P");

/**
 * A job of 1000 on one machine, from a 48" × 80" stock sheet that gives 2 up (500 sheets),
 * on a customer order. `newJob` makes another on the same board.
 */
const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ledger = yield* StockLedger;
  const jobs = yield* RpcTest.makeClient(ProductionRpcs);
  const stock = yield* RpcTest.makeClient(StockRpcs);
  const lots = yield* RpcTest.makeClient(BoardLotRpcs);
  const closeOuts = yield* RpcTest.makeClient(CloseOutRpcs);
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
  const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
  const board = yield* fixtures.boardPart();
  yield* sql`
    UPDATE spec_versions
    SET stock_board_part_id = ${board.partId}, number_out_deckle = 2, number_out_chop = 1,
        pallet_qty = 500
    WHERE id = ${spec.specVersionId}
  `;
  const newJob = Effect.gen(function* () {
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'ZZPO-TRIM')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 1.5, 'EAC', 0.5,
              '2033-03-03'::date)
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    const woNo = orderNo * 100 + 1;
    yield* sql`
      INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
      VALUES (${woNo}, ${line!.id}, ${partId}, 1000, '2033-03-03')
    `;
    yield* sql`
      INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
      VALUES (${woNo}, 20, ${machine}, 1000)
    `;
    return { woNo, orderNo };
  });
  /** A lot of the board on a PO (null = PO unknown). */
  const receiveLot = (quantity: number, unitCost: number, po: string | null, part = board.partId) =>
    ledger.receive({
      type: "adjustment",
      partId: part,
      quantity,
      unitCost,
      reference: "ZZ test board",
      poRef: po,
    });
  const onHand = (id: number) =>
    sql`SELECT coalesce(sum(quantity), 0)::float8 AS qty FROM pallets WHERE part_id = ${id}`.pipe(
      Effect.flatMap(decodeQty),
      Effect.map((rows) => rows[0]!.qty),
    );
  const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
  return {
    sql,
    ledger,
    jobs,
    stock,
    lots,
    closeOuts,
    customerCode,
    partId,
    board,
    newJob,
    receiveLot,
    onHand,
    operatorCode,
  };
}).pipe(Effect.orDie);

/** Sheets issued to a job, by the PO they came from ("" = PO unknown). */
const byPo = (
  issues: ReadonlyArray<{ readonly poRef: string | null; readonly quantity: number }>,
) =>
  issues.reduce<Record<string, number>>((acc, i) => {
    acc[i.poRef ?? ""] = (acc[i.poRef ?? ""] ?? 0) + i.quantity;
    return acc;
  }, {});

layer(
  testLayer(
    Layer.mergeAll(
      ProductionHandlers,
      CloseOutHandlers,
      StockHandlers,
      BoardLotHandlers,
      PurchasingHandlers,
    ),
  ),
)("board by the sheet and trim", (it) => {
  it.effect("receives a board PO as one total of sheets, traced by its PO", () =>
    Effect.gen(function* () {
      const { lots, board } = yield* setup;
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      yield* fixtures.supplies(supplierCode, board.materialId);
      const po = yield* purchasing.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId: board.partId, quantity: 1000, price: 100 }],
      });
      const line = po.lines[0]!;
      // Board has no pallets or locations: two pallets for one line are refused.
      const split = yield* purchasing
        .receiveGoods({
          poNo: po.poNo,
          lines: [
            { poLineId: line.id, quantity: 1000, pallets: [{ quantity: 500 }, { quantity: 500 }] },
          ],
        })
        .pipe(Effect.flip);
      expect(split._tag).toBe("ValidationFailed");

      const grn = yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: line.id, quantity: 1000 }],
      });
      expect(grn.lines[0]!.palletIds).toHaveLength(1);
      const [lot] = yield* lots.listBoardLots({ partId: board.partId });
      expect(lot).toMatchObject({ sheets: 1000, poRef: String(po.poNo), isTrim: false });
    }),
  );

  it.effect("keeps one total across POs and issues the oldest PO first, or the one chosen", () =>
    Effect.gen(function* () {
      const { jobs, stock, lots, board, newJob, receiveLot } = yield* setup;
      const first = poRef();
      const second = poRef();
      yield* receiveLot(300, 3, first);
      yield* receiveLot(300, 3.5, second);
      yield* receiveLot(50, 3, null);
      const part = yield* stock.getPart({ id: board.partId });
      expect(part.physical).toBe(650);
      const all = yield* lots.listBoardLots({ partId: board.partId });
      expect(all.map((l) => [l.poRef, l.sheets])).toEqual([
        [first, 300],
        [second, 300],
        [null, 50],
      ]);

      const { woNo } = yield* newJob;
      // Oldest PO first, running into the next.
      yield* jobs.issueMaterial({ woNo, partId: board.partId, quantity: 400 });
      // Then from the PO chosen, and from PO unknown.
      yield* jobs.issueMaterial({ woNo, partId: board.partId, quantity: 50, fromPoRef: second });
      yield* jobs.issueMaterial({ woNo, partId: board.partId, quantity: 20, fromPoRef: "unknown" });
      const job = yield* jobs.getWorksOrder({ woNo });
      expect(byPo(job.materialIssues)).toEqual({ [first]: 300, [second]: 150, "": 20 });
      expect(job.materialIssues.every((i) => i.isBoard && !i.trim)).toBe(true);

      const short = yield* jobs
        .issueMaterial({ woNo, partId: board.partId, quantity: 500, fromPoRef: second })
        .pipe(Effect.flip);
      expect(short._tag).toBe("InsufficientStock");
    }),
  );

  it.effect("traces a PO to the jobs and customer orders that used it", () =>
    Effect.gen(function* () {
      const { jobs, lots, board, newJob, receiveLot, customerCode } = yield* setup;
      const po = poRef();
      yield* receiveLot(600, 3, po);
      const a = yield* newJob;
      const b = yield* newJob;
      const [spare] = yield* jobs.issueMaterial({
        woNo: a.woNo,
        partId: board.partId,
        quantity: 10,
      });
      // Returned twice with one key, after a lost answer: back in stock once.
      const back = { issueId: spare!.id, quantity: 4, idempotencyKey: `zz-return-${a.woNo}` };
      const returned = yield* jobs.reverseMaterialIssue(back);
      expect((yield* jobs.reverseMaterialIssue(back)).id).toBe(returned.id);
      // So the other 6 can still be returned.
      yield* jobs.reverseMaterialIssue({ issueId: spare!.id, quantity: 6 });
      yield* jobs.issueMaterial({ woNo: a.woNo, partId: board.partId, quantity: 250 });
      yield* jobs.issueMaterial({ woNo: b.woNo, partId: board.partId, quantity: 200 });
      const trace = yield* lots.traceBoardPo({ poRef: po });
      expect(
        trace.jobs.map((j) => [j.woNo, j.use, j.sheets, j.salesOrderNo, j.customerCode]),
      ).toEqual(
        expect.arrayContaining([
          [a.woNo, "sheets", 250, a.orderNo, customerCode],
          [b.woNo, "sheets", 200, b.orderNo, customerCode],
        ]),
      );
      expect(trace.inStock.map((l) => l.sheets)).toEqual([150]);
      // "PO 123" on a load tag finds the same PO.
      const typed = yield* lots.traceBoardPo({ poRef: `PO ${po}` });
      expect(typed.jobs).toHaveLength(2);
    }),
  );

  it.effect("moves a job's leftovers to trim at $0, and another job uses it at $0", () =>
    Effect.gen(function* () {
      const { jobs, lots, board, newJob, receiveLot, onHand } = yield* setup;
      const po = poRef();
      yield* receiveLot(600, 3.22, po);
      const a = yield* newJob;
      yield* jobs.issueMaterial({ woNo: a.woNo, partId: board.partId, quantity: 520 });
      const before = yield* jobs.getWorksOrder({ woNo: a.woNo });

      const move = yield* lots.moveToTrim({
        source: "job",
        woNo: a.woNo,
        materialId: board.materialId,
        width16ths: 480,
        length16ths: 640,
        quantity: 80,
        poRef: po,
      });
      expect(move).toMatchObject({ source: "job", fromWoNo: a.woNo, quantity: 80, poRef: po });
      expect(move.writeOffValue).toBe(0);
      expect(move.partNo).toMatch(/^TRIM /);
      // The job keeps the board and its cost: leftovers moved to trim are not a return.
      const after = yield* jobs.getWorksOrder({ woNo: a.woNo });
      expect(after.boardIssuedQty).toBe(before.boardIssuedQty);
      expect(after.costs).toEqual(before.costs);
      expect(yield* onHand(board.partId)).toBe(80);

      const [trim] = yield* lots.listBoardLots({ trimOnly: true, partId: move.partId });
      expect(trim).toMatchObject({ sheets: 80, poRef: po, unitCost: 0, isTrim: true });
      // The same size and grade again goes to the same trim part (turned round, the flute
      // runs the other way: another size).
      const again = yield* lots.moveToTrim({
        source: "job",
        woNo: a.woNo,
        materialId: board.materialId,
        width16ths: 480,
        length16ths: 640,
        quantity: 60,
        poRef: po,
      });
      expect(again.partId).toBe(move.partId);

      // Another job runs on the trim, at $0, and the PO still traces to both jobs.
      const b = yield* newJob;
      const [issued] = yield* jobs.issueMaterial({
        woNo: b.woNo,
        partId: move.partId,
        quantity: 100,
        substitute: true,
      });
      expect(issued).toMatchObject({ trim: true, poRef: po, unitCost: 0 });
      const trace = yield* lots.traceBoardPo({ poRef: po });
      expect(trace.jobs.map((j) => [j.woNo, j.use])).toEqual(
        expect.arrayContaining([
          [a.woNo, "sheets"],
          [b.woNo, "trim"],
        ]),
      );
      expect(trace.movedToTrim.map((m) => m.quantity).sort()).toEqual([60, 80]);
    }),
  );

  it.effect("moves stock board to trim with a reason, writing its cost off", () =>
    Effect.gen(function* () {
      const { lots, board, receiveLot, onHand } = yield* setup;
      const po = poRef();
      yield* receiveLot(200, 3, po);
      const input = {
        source: "stock" as const,
        fromPartId: board.partId,
        fromQuantity: 100,
        materialId: board.materialId,
        width16ths: 480,
        length16ths: 640,
        quantity: 100,
      };
      const noReason = yield* lots.moveToTrim(input).pipe(Effect.flip);
      expect(noReason._tag).toBe("ValidationFailed");
      // The board is 48 × 80 in: 100 sheets make at most 320 of 30 × 40, none of 50 wide.
      const wrong = (over: Partial<typeof input>) =>
        lots.moveToTrim({ ...input, reason: "ZZ excess", ...over }).pipe(Effect.flip);
      expect(yield* wrong({ width16ths: 800, length16ths: 800 })).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("bigger than the 48 × 80 in sheet"),
      });
      expect(yield* wrong({ quantity: 321 })).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("at most 320"),
      });
      expect((yield* wrong({ fromQuantity: 0.5, quantity: 50 }))._tag).toBe("ValidationFailed");
      expect(yield* onHand(board.partId)).toBe(200);
      const move = yield* lots.moveToTrim({ ...input, reason: "ZZ excess after cancelled order" });
      expect(move).toMatchObject({
        source: "stock",
        fromQuantity: 100,
        poRef: po,
        writeOffValue: 300,
        reason: "ZZ excess after cancelled order",
      });
      expect(yield* onHand(board.partId)).toBe(100);
      const [trim] = yield* lots.listBoardLots({ partId: move.partId });
      expect(trim).toMatchObject({ sheets: 100, unitCost: 0, poRef: po });
    }),
  );

  it.effect("refuses trim under the cut-off unless accepted, and follows a changed cut-off", () =>
    rolledBack(
      Effect.gen(function* () {
        const { lots, board, newJob, jobs, receiveLot } = yield* setup;
        yield* receiveLot(400, 3, poRef());
        const { woNo } = yield* newJob;
        yield* jobs.issueMaterial({ woNo, partId: board.partId, quantity: 400 });
        yield* lots.setTrimSettings({ minSheets: 100, minWidth16ths: 320, minLength16ths: 600 });
        const move = (quantity: number, width16ths: number, accept = false) =>
          lots.moveToTrim({
            source: "job",
            woNo,
            materialId: board.materialId,
            width16ths,
            length16ths: 640,
            quantity,
            poRef: null,
            ...(accept ? { acceptBelowCutOff: true } : {}),
          });
        expect((yield* move(80, 480).pipe(Effect.flip))._tag).toBe("ValidationFailed");
        // Narrower than the minimum sheet both ways round.
        expect((yield* move(120, 300).pipe(Effect.flip))._tag).toBe("ValidationFailed");
        const accepted = yield* move(80, 480, true);
        expect(accepted.belowCutOff).toBe(true);
        expect(accepted.poRef).toBeNull();

        yield* lots.setTrimSettings({ minSheets: 50, minWidth16ths: null, minLength16ths: null });
        const fine = yield* move(80, 300);
        expect(fine.belowCutOff).toBe(false);
      }),
    ),
  );

  it.effect("adds trim by hand at $0, taking nothing from jobs or stock board", () =>
    Effect.gen(function* () {
      const { jobs, stock, lots, board, newJob, receiveLot } = yield* setup;
      const boardPo = poRef();
      yield* receiveLot(600, 3, boardPo);
      const a = yield* newJob;
      yield* jobs.issueMaterial({ woNo: a.woNo, partId: board.partId, quantity: 520 });
      const figures = Effect.gen(function* () {
        const job = yield* jobs.getWorksOrder({ woNo: a.woNo });
        return {
          issued: job.boardIssuedQty,
          costs: job.costs,
          stockBoard: (yield* lots.listBoardLots({ partId: board.partId })).map((l) => [
            l.sheets,
            l.unitCost,
          ]),
        };
      });
      const before = yield* figures;

      const po = poRef();
      const lot = {
        materialId: board.materialId,
        width16ths: 480,
        length16ths: 640,
        quantity: 80,
        poRef: `PO ${po}`,
        reason: " Opening count ",
      };
      const added = yield* lots.addTrimLot(lot);
      expect(added).toMatchObject({
        source: "added",
        fromWoNo: null,
        fromPartNo: null,
        fromQuantity: 0,
        quantity: 80,
        poRef: po,
        writeOffValue: 0,
        reason: "Opening count",
        belowCutOff: false,
        createdByName: testUser.name,
      });
      expect(yield* figures).toEqual(before);
      const unknown = yield* lots.addTrimLot({
        ...lot,
        quantity: 60,
        poRef: "unknown",
        reason: "Found on floor",
      });
      expect(unknown).toMatchObject({ partId: added.partId, poRef: null });
      expect((yield* stock.getPart({ id: added.partId })).free).toBe(140);
      const inTrim = yield* lots.listBoardLots({ trimOnly: true, partId: added.partId });
      expect(inTrim.map((l) => [l.poRef, l.sheets, l.unitCost])).toEqual([
        [po, 80, 0],
        [null, 60, 0],
      ]);

      // Move to trim puts the same grade and size on the same trim part.
      const moved = yield* lots.moveToTrim({
        source: "job",
        woNo: a.woNo,
        materialId: board.materialId,
        width16ths: 480,
        length16ths: 640,
        quantity: 50,
        poRef: boardPo,
      });
      expect(moved.partId).toBe(added.partId);

      // The PO on the load tag traces to the lot added, then to the job that runs on it.
      expect(yield* lots.traceBoardPo({ poRef: po })).toMatchObject({
        jobs: [],
        inStock: [{ sheets: 80, isTrim: true }],
        movedToTrim: [{ id: added.id, source: "added", quantity: 80 }],
      });
      const b = yield* newJob;
      yield* jobs.issueMaterial({
        woNo: b.woNo,
        partId: added.partId,
        quantity: 70,
        fromPoRef: po,
        substitute: true,
      });
      const trace = yield* lots.traceBoardPo({ poRef: po });
      expect(trace.jobs.map((j) => [j.woNo, j.use, j.sheets])).toEqual([[b.woNo, "trim", 70]]);
      expect(trace.movedToTrim.map((m) => m.id)).toEqual([added.id]);
    }),
  );

  it.effect("adds trim under the cut-off only when told to track it anyway", () =>
    Effect.gen(function* () {
      const { sql, stock, lots, board } = yield* setup;
      const lot = {
        materialId: board.materialId,
        width16ths: 480,
        length16ths: 640,
        quantity: 30,
        poRef: null,
        reason: "ZZ found on floor",
      };
      const refused = yield* lots.addTrimLot(lot).pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("30 sheets is under the trim cut-off"),
      });
      const added = yield* lots.addTrimLot({ ...lot, acceptBelowCutOff: true });
      expect(added).toMatchObject({ quantity: 30, belowCutOff: true });
      const noReason = yield* lots
        .addTrimLot({ ...lot, quantity: 80, reason: "  " })
        .pipe(Effect.flip);
      expect(noReason._tag).toBe("ValidationFailed");
      // The refused ones added nothing.
      const [left] = yield* lots.listBoardLots({ partId: added.partId });
      expect(left?.sheets).toBe(30);

      // Sheets put on a trim part made inactive bring it back, or planning never suggests it.
      yield* sql`UPDATE parts SET active = false WHERE id = ${added.partId}`;
      const again = yield* lots.addTrimLot({ ...lot, quantity: 80 });
      expect(again.partId).toBe(added.partId);
      expect((yield* stock.getPart({ id: added.partId })).active).toBe(true);
    }),
  );

  it.effect("marks rack trim used, with a PO or unknown, moving no stock", () =>
    Effect.gen(function* () {
      const { jobs, lots, board, newJob, receiveLot, onHand, operatorCode } = yield* setup;
      const po = poRef();
      yield* receiveLot(100, 3, po);
      const { woNo } = yield* newJob;
      const job = yield* jobs.getWorksOrder({ woNo });
      const op = job.operations[0]!;
      const book = jobs.bookProduction({
        operationId: op.id,
        goodQty: 100,
        scrapQty: 0,
        operatorCode,
        completeOperation: false,
      });
      // No board yet: booking is refused.
      expect((yield* book.pipe(Effect.flip))._tag).toBe("InvalidState");

      yield* lots.markRackTrim({ woNo, poRef: `PO ${po}` });
      yield* lots.markRackTrim({ woNo, poRef: po });
      const marked = yield* lots.markRackTrim({ woNo, poRef: null, note: "ZZ from the rack" });
      expect(marked.rackTrim.map((r) => r.poRef).sort()).toEqual([po, null].sort());
      expect(yield* onHand(board.partId)).toBe(100);
      // Rack trim counts as the job's board.
      yield* book;
      const trace = yield* lots.traceBoardPo({ poRef: po });
      expect(trace.jobs.map((j) => [j.woNo, j.use, j.sheets])).toEqual([[woNo, "rack_trim", null]]);

      const unknown = marked.rackTrim.find((r) => r.poRef === null)!;
      const left = yield* lots.unmarkRackTrim({ id: unknown.id });
      expect(left.rackTrim.map((r) => r.poRef)).toEqual([po]);
    }),
  );

  it.effect("reconciles a job with leftovers to trim and rack trim, not as a return", () =>
    Effect.gen(function* () {
      const { jobs, lots, closeOuts, board, newJob, receiveLot, onHand } = yield* setup;
      const po = poRef();
      yield* receiveLot(600, 3, po);
      const { woNo } = yield* newJob;
      yield* jobs.issueMaterial({ woNo, partId: board.partId, quantity: 600 });
      yield* closeOuts.closeOutJob({
        woNo,
        boardPartId: board.partId,
        sheets: 500,
        goodQty: 0,
        scrapQty: 0,
        pallets: 0,
        reason: "ZZ test",
        toTrim: {
          materialId: board.materialId,
          width16ths: 480,
          length16ths: 640,
          quantity: 60,
          poRef: po,
        },
        rackTrim: { poRef: null },
      });
      // 100 left over: 60 went to trim with the job, 40 back to stock.
      expect(yield* onHand(board.partId)).toBe(40);
      const job = yield* jobs.getWorksOrder({ woNo });
      expect(job.boardIssuedQty).toBe(560);
      const trim = yield* lots.getJobTrim({ woNo });
      expect(trim.movedToTrim.map((m) => [m.quantity, m.poRef])).toEqual([[60, po]]);
      expect(trim.rackTrim.map((r) => r.poRef)).toEqual([null]);
    }),
  );

  // 600 issued at $3 and 500 run: the 100 left over are trim, and the job keeps their cost.
  it.effect("never returns leftovers moved to trim, however the job is reconciled after", () =>
    Effect.gen(function* () {
      const { sql, jobs, lots, closeOuts, board, newJob, receiveLot, onHand } = yield* setup;
      const reconcile = (woNo: number, toTrim?: { quantity: number; fromSheets?: number }) =>
        closeOuts.closeOutJob({
          woNo,
          boardPartId: board.partId,
          sheets: 500,
          goodQty: 0,
          scrapQty: 0,
          pallets: 0,
          reason: "ZZ test",
          ...(toTrim ? { toTrim: { ...trim, ...toTrim } } : {}),
        });
      const trim = {
        materialId: board.materialId,
        width16ths: 480,
        length16ths: 640,
        poRef: null,
      };
      const issuedJob = Effect.gen(function* () {
        yield* receiveLot(600, 3, null);
        const { woNo } = yield* newJob;
        yield* jobs.issueMaterial({ woNo, partId: board.partId, quantity: 600 });
        return woNo;
      });
      const figures = (woNo: number) =>
        Effect.gen(function* () {
          const facts = yield* closeOuts.jobCheckFacts({ woNo });
          return {
            inStock: yield* onHand(board.partId),
            cost: (yield* jobs.getWorksOrder({ woNo })).costs?.material,
            withJob: facts.boards.map((b) => b.sheets),
          };
        });
      const kept = { inStock: 0, cost: 1800, withJob: [500] };

      const again = yield* issuedJob;
      yield* reconcile(again, { quantity: 100 });
      expect(yield* figures(again)).toEqual(kept);
      yield* reconcile(again);
      expect(yield* figures(again)).toEqual(kept);

      // Moved on the job page first, two pieces to a sheet.
      const before = yield* issuedJob;
      yield* lots.moveToTrim({
        source: "job",
        woNo: before,
        ...trim,
        quantity: 200,
        fromQuantity: 100,
      });
      yield* reconcile(before);
      expect(yield* figures(before)).toEqual(kept);

      // A move saved before trim kept the board it was cut from.
      const old = yield* issuedJob;
      yield* lots.moveToTrim({ source: "job", woNo: old, ...trim, quantity: 100 });
      yield* sql`
        UPDATE trim_moves SET from_part_id = NULL, from_quantity = 0 WHERE from_wo_no = ${old}
      `;
      yield* reconcile(old);
      expect(yield* figures(old)).toEqual(kept);
    }),
  );

  it.effect("splits a finished pallet in two, with the split in its history", () =>
    Effect.gen(function* () {
      const { ledger, stock, partId, board, receiveLot } = yield* setup;
      const palletId = yield* ledger.receive({
        type: "adjustment",
        partId,
        quantity: 500,
        unitCost: 0.5,
        reference: "ZZ finished",
      });
      const tooMany = yield* stock.splitPallet({ palletId, quantity: 500 }).pipe(Effect.flip);
      expect(tooMany._tag).toBe("ValidationFailed");
      const result = yield* stock.splitPallet({ palletId, quantity: 200 });
      expect(result.from).toMatchObject({ id: palletId, quantity: 300 });
      expect(result.to.quantity).toBe(200);
      expect(result.to.id).not.toBe(palletId);
      const part = yield* stock.getPart({ id: partId });
      expect(part.pallets.map((p) => p.quantity).sort()).toEqual([200, 300]);
      expect(part.physical).toBe(500);

      // Board is one total of sheets: it is never split into pallets.
      const boardLot = yield* receiveLot(100, 3, poRef());
      const notBoard = yield* stock
        .splitPallet({ palletId: boardLot, quantity: 10 })
        .pipe(Effect.flip);
      expect(notBoard._tag).toBe("InvalidState");
      void board;
    }),
  );
});
