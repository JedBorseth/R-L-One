import { expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer } from "./support.ts";

/**
 * Shop-floor loading (PCKt024, PCKt003, PCKt036): the loaded quantity and the bookable flag
 * of each operation, a machine's list of outstanding jobs with arrears, the board a job
 * needs against what was issued (PCKt011), issue dates, and where booked pallets go.
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** An order's job for 1000 over two machines (m1 at seq 20, m2 at seq 30). */
const newJob = (options: { board?: boolean; mill?: boolean } = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const client = yield* RpcTest.makeClient(ProductionRpcs);
    const customerCode = yield* fixtures.customer();
    const m1 = yield* fixtures.machine();
    const m2 = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
    yield* sql`UPDATE spec_versions SET customer_ref = 'ZZ-REF-9' WHERE id = ${spec.specVersionId}`;
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const board = yield* fixtures.boardPart();
    if (options.board) {
      yield* sql`
        UPDATE spec_versions
        SET stock_board_part_id = ${board.partId}, number_out_deckle = 2, number_out_chop = 1
        WHERE id = ${spec.specVersionId}
      `;
    }
    if (options.mill) {
      // Board bought for the job: the spec names a grade from a supplier, not a stock sheet.
      const supplierCode = yield* fixtures.supplier();
      const supplierMaterialId = yield* fixtures.supplies(supplierCode, board.materialId);
      yield* sql`
        UPDATE spec_versions
        SET supplier_material_id = ${supplierMaterialId}, number_out_deckle = 2,
            number_out_chop = 1
        WHERE id = ${spec.specVersionId}
      `;
    }
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'ZZPO-77')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1200, 1.5, 'EAC', 0.5,
              '2033-03-03'::date)
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    const woNo = orderNo * 100 + 1;
    yield* sql`
      INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
      VALUES (${woNo}, ${line!.id}, ${partId}, 1000, '2033-03-03')
    `;
    yield* sql`
      INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty, planned_on)
      VALUES (${woNo}, 20, ${m1}, 1000, '2026-01-05'), (${woNo}, 30, ${m2}, 1000, '2033-02-01')
    `;
    const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
    const ops = Effect.map(client.getWorksOrder({ woNo }), (job) => ({
      job,
      first: job.operations.find((o) => o.seq === 20)!,
      second: job.operations.find((o) => o.seq === 30)!,
    }));
    return { client, woNo, m1, m2, partId, board, operatorCode, ops };
  }).pipe(Effect.orDie);

layer(testLayer(ProductionHandlers))("shop-floor loading", (it) => {
  it.effect("printing loads the first operation and each booking loads the next", () =>
    Effect.gen(function* () {
      const { client, woNo, operatorCode, ops } = yield* newJob();
      const before = yield* ops;
      expect([before.first.loadedQty, before.first.bookable]).toEqual([0, false]);
      expect([before.second.loadedQty, before.second.bookable]).toEqual([0, false]);

      yield* client.markJobSheetPrinted({ woNo });
      const printed = yield* ops;
      expect([printed.first.loadedQty, printed.first.bookable]).toEqual([1000, true]);
      expect([printed.second.loadedQty, printed.second.bookable]).toEqual([0, false]);

      yield* client.bookProduction({ operationId: printed.first.id, goodQty: 400, operatorCode });
      const booked = yield* ops;
      expect([booked.second.loadedQty, booked.second.bookable]).toEqual([400, true]);

      // A step ticked complete is no longer bookable, whatever is loaded on it.
      yield* client.completeOperation({ operationId: booked.first.id });
      const ticked = yield* ops;
      expect([ticked.first.loadedQty, ticked.first.bookable]).toEqual([1000, false]);
    }),
  );

  it.effect("refuses a booking before the sheet is printed or on a step not loaded", () =>
    Effect.gen(function* () {
      const { client, woNo, operatorCode, ops } = yield* newJob();
      const { first, second } = yield* ops;
      const refused = (operationId: number) =>
        client.bookProduction({ operationId, goodQty: 5, operatorCode }).pipe(Effect.flip);
      expect(yield* refused(first.id)).toMatchObject({
        _tag: "NotBookable",
        reason: "sheet_not_printed",
      });
      yield* client.markJobSheetPrinted({ woNo });
      expect(yield* refused(second.id)).toMatchObject({
        _tag: "NotBookable",
        reason: "not_loaded",
      });
      expect((yield* ops).job.bookings).toEqual([]);
    }),
  );

  it.effect("lists a machine's outstanding jobs through a day, arrears included", () =>
    Effect.gen(function* () {
      const { client, woNo, m1, m2, operatorCode, ops } = yield* newJob();
      yield* client.markJobSheetPrinted({ woNo });
      const today = "2026-12-15" as IsoDate;

      const onFirst = yield* client.machineJobs({ machineCode: m1, through: today });
      expect(onFirst).toHaveLength(1);
      expect(onFirst[0]).toMatchObject({
        woNo,
        seq: 20,
        plannedOn: "2026-01-05",
        customerPo: "ZZPO-77",
        customerRef: "ZZ-REF-9",
        orderQty: 1200,
        plannedQty: 1000,
        loadedQty: 1000,
        bookedQty: 0,
        bookable: true,
        jobSheetPrinted: true,
      });

      // The second machine's step is planned later: off the list until the day reaches it.
      expect(yield* client.machineJobs({ machineCode: m2, through: today })).toEqual([]);
      const later = yield* client.machineJobs({
        machineCode: m2,
        through: "2033-02-01" as IsoDate,
      });
      expect(later.map((j) => [j.seq, j.loadedQty, j.bookable])).toEqual([[30, 0, false]]);

      // Fully booked, it drops off the list.
      const { first } = yield* ops;
      yield* client.bookProduction({
        operationId: first.id,
        goodQty: 1000,
        operatorCode,
        completeOperation: false,
      });
      expect(yield* client.machineJobs({ machineCode: m1, through: today })).toEqual([]);

      const unknown = yield* client
        .machineJobs({ machineCode: "ZZNONE", through: today })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("NotFound");
    }),
  );

  it.effect("gives the sheets a job needs against the board issued, on a chosen date", () =>
    Effect.gen(function* () {
      const { client, woNo, board, ops } = yield* newJob({ board: true });
      const { job } = yield* ops;
      // 1000 boxes, two up: 500 sheets, no overs.
      expect([job.boardRequiredQty, job.boardIssuedQty]).toEqual([500, 0]);

      const palletId = yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId: board.partId,
        quantity: 600,
        unitCost: 3.22,
        reference: "test board",
      });
      const issuedAt = new Date("2026-12-10T14:00:00Z");
      const [issue] = yield* client.issueMaterial({ woNo, palletId, quantity: 300, issuedAt });
      expect(issue!.issuedAt.toISOString()).toBe(issuedAt.toISOString());
      const after = yield* client.getWorksOrder({ woNo });
      expect([after.boardRequiredQty, after.boardIssuedQty]).toEqual([500, 300]);

      const future = yield* client
        .issueMaterial({
          woNo,
          palletId,
          quantity: 10,
          issuedAt: new Date(Date.now() + 86_400_000),
        })
        .pipe(Effect.flip);
      expect(future._tag).toBe("ValidationFailed");

      // A job whose spec names no board needs none.
      const plain = yield* newJob();
      expect((yield* plain.ops).job.boardRequiredQty).toBeNull();
    }),
  );

  it.effect("issues stock board with 5% more than needed, added once over part issues", () =>
    Effect.gen(function* () {
      const { client, woNo, board, ops } = yield* newJob({ board: true });
      const { job } = yield* ops;
      // 500 sheets needed; stock board goes out with 5% more: 525.
      expect(job).toMatchObject({
        boardRequiredQty: 500,
        stockBoardOveragePct: 5,
        boardOveragePct: 5,
        boardTargetQty: 525,
      });
      yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId: board.partId,
        quantity: 2000,
        unitCost: 3.22,
        reference: "test board",
      });

      // Issued in parts, the overage is added once: 300, then the 225 left.
      yield* client.issueMaterial({ woNo, partId: board.partId, quantity: 300, overagePct: 5 });
      const part = yield* client.getWorksOrder({ woNo });
      expect([part.boardTargetQty, part.boardIssuedQty]).toEqual([525, 300]);
      yield* client.issueMaterial({ woNo, partId: board.partId, quantity: 225, overagePct: 5 });
      const all = yield* client.getWorksOrder({ woNo });
      expect([all.boardTargetQty, all.boardIssuedQty]).toEqual([525, 525]);
      // The extra sheets cost the job: they left stock for it.
      expect(all.costs?.material).toBeCloseTo(525 * 3.22, 2);
    }),
  );

  it.effect("issues exactly what stock board needs once the overage is turned off", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // Turned off at issue, the job needs only its 500 (an issue omitting it keeps that).
      const other = yield* newJob({ board: true });
      yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId: other.board.partId,
        quantity: 600,
        unitCost: 3.22,
        reference: "test board",
      });
      yield* other.client.issueMaterial({
        woNo: other.woNo,
        partId: other.board.partId,
        quantity: 500,
        overagePct: 0,
      });
      yield* other.client.issueMaterial({
        woNo: other.woNo,
        partId: other.board.partId,
        quantity: 1,
      });
      expect(yield* other.client.getWorksOrder({ woNo: other.woNo })).toMatchObject({
        stockBoardOveragePct: 5,
        boardOveragePct: 0,
        boardTargetQty: 500,
        boardIssuedQty: 501,
      });

      // The percentage is the company's (Setup > Company); 0 turns it off for every job.
      yield* sql`UPDATE company_settings SET stock_board_overage_pct = 10 WHERE id`;
      const ten = yield* newJob({ board: true }).pipe(
        Effect.flatMap((j) => j.ops),
        Effect.ensuring(
          sql`UPDATE company_settings SET stock_board_overage_pct = 5 WHERE id`.pipe(Effect.orDie),
        ),
      );
      expect(ten.job.boardTargetQty).toBe(550);
    }),
  );

  it.effect("remembers the percent chosen at issue, 0 to 10", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, woNo, board } = yield* newJob({ board: true });
      yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId: board.partId,
        quantity: 2000,
        unitCost: 3.22,
        reference: "test board",
      });
      const issue = { woNo, partId: board.partId, quantity: 100 };
      // 500 needed with 7.5% is 537.5: 538 to issue, on the job and its sheet.
      yield* client.issueMaterial({ ...issue, overagePct: 7.5 });
      expect(yield* client.getWorksOrder({ woNo })).toMatchObject({
        stockBoardOveragePct: 5,
        boardOveragePct: 7.5,
        boardTargetQty: 538,
      });
      expect((yield* client.getJobSheet({ woNo })).boardOveragePct).toBe(7.5);

      // An issue that doesn't say keeps it, and so does a change of the company's standard.
      yield* client.issueMaterial(issue);
      yield* sql`UPDATE company_settings SET stock_board_overage_pct = 3 WHERE id`;
      const kept = yield* client
        .getWorksOrder({ woNo })
        .pipe(
          Effect.ensuring(
            sql`UPDATE company_settings SET stock_board_overage_pct = 5 WHERE id`.pipe(
              Effect.orDie,
            ),
          ),
        );
      expect([kept.stockBoardOveragePct, kept.boardOveragePct]).toEqual([3, 7.5]);

      // 10% is the most that can be chosen; nothing is issued when it is more, or negative.
      for (const overagePct of [10.01, -1]) {
        const refused = yield* client.issueMaterial({ ...issue, overagePct }).pipe(Effect.exit);
        expect(refused._tag).toBe("Failure");
      }
      // The sheets typed are not held to it: 1,000 go out on a job for 550.
      yield* client.issueMaterial({ ...issue, quantity: 1000, overagePct: 10 });
      expect(yield* client.getWorksOrder({ woNo })).toMatchObject({
        boardOveragePct: 10,
        boardTargetQty: 550,
        boardIssuedQty: 1200,
      });
    }),
  );

  it.effect("says how the job's blank lies on board, and on the stock sheet decided for it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // A 24 x 40 inch blank on the test sheet of 48 x 80 inches, two up on the item.
      const own = yield* newJob({ board: true });
      yield* sql`
        UPDATE spec_versions SET blank_width_16ths = 384, blank_length_16ths = 640, die_cut = true
        WHERE id = (SELECT spec_version_id FROM parts WHERE id = ${own.partId})
      `;
      const job = (yield* own.ops).job;
      expect(job.boardLayout).toEqual({
        blankWidth16ths: 384,
        blankLength16ths: 640,
        rotate: true,
        blanks: 1000,
        sheetWidth16ths: 768,
        sheetLength16ths: 1280,
        numberUp: 2,
        otherSheets: 0,
      });

      // A board decision's stock sheet is the sheet the job is counted on.
      const mill = yield* newJob({ mill: true });
      yield* sql`
        INSERT INTO board_decisions (wo_no, status, choice, stock_part_id, sheets, number_up,
                                     sheet_deckle_16ths, sheet_chop_16ths, decided_at)
        VALUES (${mill.woNo}, 'decided', 'stock', ${mill.board.partId}, 250, 4, 768, 1280, now())
      `;
      const decided = (yield* mill.ops).job;
      expect(decided.boardRequiredQty).toBe(250);
      expect(decided.boardLayout).toMatchObject({
        sheetWidth16ths: 768,
        sheetLength16ths: 1280,
        numberUp: 4,
      });

      // A job that needs no board has none.
      expect((yield* (yield* newJob()).ops).job.boardLayout).toBeNull();
    }),
  );

  it.effect("adds no overage to board bought for the job, unless it is cut from stock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      // Board bought for the job is ordered at what it needs: no overage...
      const mill = yield* newJob({ mill: true });
      expect((yield* mill.ops).job).toMatchObject({
        boardRequiredQty: 500,
        stockBoardOveragePct: null,
        boardOveragePct: 0,
        boardTargetQty: 500,
      });
      // ...unless a board decision cuts it from stock sheets instead.
      yield* sql`
        INSERT INTO board_decisions (wo_no, status, choice, stock_part_id, sheets, decided_at)
        VALUES (${mill.woNo}, 'decided', 'stock', ${mill.board.partId}, 500, now())
      `;
      expect((yield* mill.ops).job).toMatchObject({
        stockBoardOveragePct: 5,
        boardOveragePct: 5,
        boardTargetQty: 525,
      });
      // The job sheet keeps the exact sheets and says what goes out at issue.
      const sheet = yield* mill.client.getJobSheet({ woNo: mill.woNo });
      expect([sheet.board?.sheetsRequired, sheet.boardOveragePct]).toEqual([500, 5]);
    }),
  );

  it.effect("books finished pallets to the stock location given", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, woNo, operatorCode, ops } = yield* newJob();
      const location = yield* fixtures.referenceCode("location", "ZZBAY2");
      yield* client.markJobSheetPrinted({ woNo });
      const { first, second } = yield* ops;
      yield* client.bookProduction({ operationId: first.id, goodQty: 300, operatorCode });
      yield* client.bookProduction({ operationId: second.id, goodQty: 300, operatorCode });
      const receipt = yield* client.bookToStock({
        woNo,
        quantity: 300,
        pallets: [{ quantity: 200 }, { quantity: 100 }],
        locationCode: location,
      });
      const rows = yield* sql<{ location: string }>`
        SELECT location_code AS location FROM pallets WHERE source_job_receipt_id = ${receipt.id}
      `;
      expect(rows.map((r) => r.location)).toEqual(["ZZBAY2", "ZZBAY2"]);

      const unknown = yield* client
        .bookToStock({ woNo, quantity: 1, locationCode: "ZZNOWHERE" })
        .pipe(Effect.flip);
      expect(unknown).toMatchObject({ _tag: "UnknownReference", field: "locationCode" });
    }),
  );
});
