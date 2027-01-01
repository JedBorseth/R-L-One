import { expect, layer } from "@effect/vitest";
import { type IsoDate, OutworkRpcs, ProductionRpcs, PurchasingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { OutworkHandlers } from "../src/outwork/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer, testUser, zz } from "./support.ts";

/**
 * The buyer's part of a job (docs/quote-to-invoice-gaps.md, section 3): board top-ups, jobs
 * whose spec names no board, cancelling a PO, recording that it was sent, and cancelling a
 * goods receipt booked by mistake.
 */

const TestLive = testLayer(Layer.mergeAll(PurchasingHandlers, OutworkHandlers, ProductionHandlers));

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );
const decodeQuantities = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ quantity: Schema.Number })),
);

/** A grade sold by a new supplier at $100/MSF; returns the supplier and its supplier material. */
const boardGrade = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const supplierCode = yield* fixtures.supplier();
  const materialId = yield* firstId(sql`
    INSERT INTO materials (grade, flute_code, description)
    VALUES (${`${zz("G")} ECT 32 C`}, NULL, 'Test board') RETURNING id
  `);
  const supplierMaterialId = yield* firstId(sql`
    INSERT INTO supplier_materials (material_id, supplier_code)
    VALUES (${materialId}, ${supplierCode}) RETURNING id
  `);
  yield* sql`
    INSERT INTO supplier_material_price_bands
      (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
    VALUES (${supplierMaterialId}, 1, 0, 99999, 100)
  `.pipe(Effect.orDie);
  return { supplierCode, supplierMaterialId };
});

/**
 * An open job of `quantity`; its spec makes two a sheet on the grade bought from
 * `supplierMaterialId`, or names no board when that is null.
 */
const openJob = (supplierMaterialId: number | null, quantity: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const { specVersionId, specNo } = yield* fixtures.spec(customerCode);
    yield* sql`
      UPDATE spec_versions
      SET supplier_material_id = ${supplierMaterialId}, number_out_deckle = 2,
          trim_deckle_16ths = 16
      WHERE id = ${specVersionId}
    `.pipe(Effect.orDie);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const woNo = yield* firstId(sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, ${quantity}, current_date + 14)
      RETURNING wo_no AS id
    `);
    return { woNo, specNo };
  });

const palletQuantity = (palletId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows =
      yield* sql`SELECT quantity::float8 AS quantity FROM pallets WHERE id = ${palletId}`.pipe(
        Effect.flatMap(decodeQuantities),
        Effect.orDie,
      );
    return rows[0]!.quantity;
  });

layer(TestLive)("the buyer's part of a job", (it) => {
  it.effect("proposes a top-up for a job short of board, counting what is on order and held", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const { supplierCode, supplierMaterialId } = yield* boardGrade;
      // 700 off, two a sheet: 350 sheets.
      const job = yield* openJob(supplierMaterialId, 700);
      const proposalOf = client
        .listJobBoardProposals({})
        .pipe(Effect.map((all) => all.find((p) => p.worksOrderNo === job.woNo)));

      const full = (yield* proposalOf)!;
      expect(full).toMatchObject({ neededSheets: 350, orderedSheets: 0, sheets: 350 });

      // A hundred ordered by hand: the job is short of 250.
      const [first] = yield* client.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: job.woNo, supplierCode, quantity: 100 }],
      });
      expect((yield* proposalOf)!).toMatchObject({
        neededSheets: 350,
        orderedSheets: 100,
        heldSheets: 0,
        sheets: 250,
      });

      // They arrive and are held for the job: still 250 short.
      yield* client.receiveGoods({
        poNo: first!.poNo,
        lines: [{ poLineId: first!.lines[0]!.id, quantity: 100 }],
      });
      expect((yield* proposalOf)!).toMatchObject({
        orderedSheets: 0,
        heldSheets: 100,
        sheets: 250,
      });
    }),
  );

  it.effect("asks nobody to buy board for an order that has shipped", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const { supplierMaterialId } = yield* boardGrade;
      const short = yield* openJob(supplierMaterialId, 700);
      const noBoard = yield* openJob(null, 500);
      const jobs = [short.woNo, noBoard.woNo];
      const customerCode = yield* fixtures.customer();
      const orderNo = yield* firstId(sql`
        INSERT INTO sales_orders (order_no, customer_code)
        VALUES (next_number('sales_order'), ${customerCode}) RETURNING order_no AS id
      `);
      for (const [index, woNo] of jobs.entries()) {
        yield* sql`
          WITH line AS (
            INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                           due_on)
            SELECT ${orderNo}, ${index + 1}, part_id, 'sales_and_works', quantity, 1, due_on
            FROM works_orders WHERE wo_no = ${woNo} RETURNING id)
          UPDATE works_orders SET sales_order_line_id = line.id FROM line WHERE wo_no = ${woNo}
        `.pipe(Effect.orDie);
      }
      const listed = Effect.gen(function* () {
        const toBuy = yield* client.listJobBoardProposals({});
        const without = yield* client.listJobsWithoutBoard({});
        return [...toBuy, ...without].map((j) => j.worksOrderNo).filter((n) => jobs.includes(n));
      });
      expect(yield* listed).toEqual(jobs);
      yield* sql`UPDATE sales_order_lines SET status = 'complete' WHERE order_no = ${orderNo}`;
      expect(yield* listed).toEqual([]);
    }),
  );

  it.effect("lists open jobs whose item names no board until board is ordered for them", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const job = yield* openJob(null, 500);
      const listed = (yield* client.listJobsWithoutBoard({})).find(
        (j) => j.worksOrderNo === job.woNo,
      );
      expect(listed).toMatchObject({ specNo: job.specNo, jobQuantity: 500, versionNo: 1 });
      expect((yield* client.listJobBoardProposals({})).map((p) => p.worksOrderNo)).not.toContain(
        job.woNo,
      );

      const { partId, materialId } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, materialId);
      yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId, quantity: 250, worksOrderNo: job.woNo }],
      });
      expect((yield* client.listJobsWithoutBoard({})).map((j) => j.worksOrderNo)).not.toContain(
        job.woNo,
      );
    }),
  );

  it.effect("tags received board with its job and sheets, until the receipt is cancelled", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const job = yield* openJob(null, 500);
      const { partId, materialId } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, materialId);
      const po = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [
          { partId, quantity: 250, worksOrderNo: job.woNo },
          { partId, quantity: 100 },
        ],
      });
      const { grnNo } = yield* client.receiveGoods({
        poNo: po.poNo,
        lines: po.lines.map((l) => ({ poLineId: l.id, quantity: l.quantity })),
      });
      const { lines } = yield* client.goodsReceiptTags({ grnNo });
      expect(lines).toMatchObject([
        { woNo: job.woNo, sheets: 250, pallets: [] },
        { woNo: null, forPartNo: null, sheets: 100, pallets: [] },
      ]);
      expect(lines[0]!.forPartNo).toBeTruthy();

      yield* client.cancelGoodsReceipt({ grnNo, reason: "ZZ booked twice" });
      expect((yield* client.goodsReceiptTags({ grnNo })).lines).toEqual([]);
    }),
  );

  it.effect("cancels a whole PO until something is received on it", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const { partId, materialId } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, materialId);
      const po = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [
          { partId, quantity: 100 },
          { partId, quantity: 50 },
        ],
      });
      const cancelled = yield* client.cancelPurchaseOrder({ poNo: po.poNo });
      expect(cancelled.status).toBe("cancelled");
      expect(cancelled.lines.map((l) => l.status)).toEqual(["cancelled", "cancelled"]);
      const twice = yield* client.cancelPurchaseOrder({ poNo: po.poNo }).pipe(Effect.flip);
      expect(twice._tag).toBe("InvalidState");

      const received = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [
          { partId, quantity: 100 },
          { partId, quantity: 50 },
        ],
      });
      yield* client.receiveGoods({
        poNo: received.poNo,
        lines: [{ poLineId: received.lines[1]!.id, quantity: 20 }],
      });
      const refused = yield* client.cancelPurchaseOrder({ poNo: received.poNo }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect((refused as { message: string }).message).toContain("received on line 2");
      const after = yield* client.getPurchaseOrder({ poNo: received.poNo });
      expect(after.lines.map((l) => l.status)).toEqual(["open", "part_received"]);
    }),
  );

  it.effect("records who raised a PO and each time it was sent", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const po = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ tape", quantity: 2 }],
      });
      expect(po.createdByName).toBe(testUser.name);
      expect(po.sends).toEqual([]);

      const sent = yield* client.recordPurchaseOrderSent({
        poNo: po.poNo,
        method: "email",
        sentTo: " orders@zz.example ",
        note: "Confirmed by phone",
      });
      expect(sent.sends).toHaveLength(1);
      expect(sent.sends[0]).toMatchObject({
        method: "email",
        sentTo: "orders@zz.example",
        note: "Confirmed by phone",
        sentByName: testUser.name,
      });
      const resent = yield* client.recordPurchaseOrderSent({ poNo: po.poNo, method: "phone" });
      expect(resent.sends.map((s) => s.method)).toEqual(["email", "phone"]);

      yield* client.cancelPurchaseOrder({ poNo: po.poNo });
      const refused = yield* client
        .recordPurchaseOrderSent({ poNo: po.poNo, method: "email" })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
    }),
  );

  it.effect("cancels a goods receipt whose stock is untouched, and refuses once it is used", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const ledger = yield* StockLedger;
      const { supplierCode, supplierMaterialId } = yield* boardGrade;
      const job = yield* openJob(supplierMaterialId, 700);
      const [po] = yield* client.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: job.woNo, supplierCode, quantity: 350 }],
      });
      const lineId = po!.lines[0]!.id;

      // Booked complete and short, with damage: a follow-up to take up with the supplier.
      const grn = yield* client.receiveGoods({
        poNo: po!.poNo,
        lines: [
          { poLineId: lineId, quantity: 200, markComplete: true, damagedQty: 5, damageNote: "Wet" },
        ],
      });
      const palletId = grn.lines[0]!.palletIds[0]!;
      expect((yield* client.getPurchaseOrder({ poNo: po!.poNo })).status).toBe("complete");
      expect(
        (yield* client.listPurchaseFollowUps({ poNo: po!.poNo, openOnly: true })).length,
      ).toBeGreaterThan(0);

      const cancelled = yield* client.cancelGoodsReceipt({
        grnNo: grn.grnNo,
        reason: "Booked to the wrong PO",
      });
      expect(cancelled.cancelledAt).not.toBeNull();
      expect(cancelled.cancelledByName).toBe(testUser.name);
      expect(cancelled.cancelReason).toBe("Booked to the wrong PO");
      const reopened = yield* client.getPurchaseOrder({ poNo: po!.poNo });
      expect(reopened.status).toBe("open");
      expect(reopened.lines[0]).toMatchObject({ status: "open", receivedQty: 0 });
      expect(reopened.receipts[0]!.cancelledAt).not.toBeNull();
      expect(yield* palletQuantity(palletId)).toBe(0);
      expect(yield* client.listPurchaseFollowUps({ poNo: po!.poNo, openOnly: true })).toEqual([]);
      const twice = yield* client.cancelGoodsReceipt({ grnNo: grn.grnNo }).pipe(Effect.flip);
      expect(twice._tag).toBe("InvalidState");

      // Received again, and the pallet freed from the job: the receipt stays.
      const second = yield* client.receiveGoods({
        poNo: po!.poNo,
        lines: [{ poLineId: lineId, quantity: 350 }],
      });
      const secondPallet = second.lines[0]!.palletIds[0]!;
      yield* ledger.allocate(secondPallet, null, "ZZ freed");
      const refused = yield* client.cancelGoodsReceipt({ grnNo: second.grnNo }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect((refused as { message: string }).message).toContain(`Pallet ${secondPallet}`);
      expect(yield* palletQuantity(secondPallet)).toBe(350);
      expect((yield* client.getPurchaseOrder({ poNo: po!.poNo })).lines[0]!.receivedQty).toBe(350);
    }),
  );

  it.effect(
    "cancelling a receipt leaves a line the buyer had reopened open for what is still to come",
    () =>
      Effect.gen(function* () {
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const po = yield* purchasing.createPurchaseOrder({
          type: "sundry",
          supplierCode: yield* fixtures.supplier(),
          lines: [{ description: "ZZ tape", quantity: 1000, price: 1 }],
        });
        const id = po.lines[0]!.id;
        const line = purchasing
          .getPurchaseOrder({ poNo: po.poNo })
          .pipe(Effect.map(({ lines: [l] }) => [l!.status, l!.receivedQty, l!.outstandingQty]));
        const receive = (quantity: number, markComplete = false) =>
          purchasing.receiveGoods({
            poNo: po.poNo,
            lines: [{ poLineId: id, quantity, markComplete }],
          });

        // 600 of the 1,000 came and the line was closed; then the buyer reopened it for 1,200.
        yield* receive(600, true);
        expect(yield* line).toEqual(["complete", 600, 0]);
        yield* purchasing.updatePurchaseOrderLine({ id, quantity: 1200, reopen: true });
        expect(yield* line).toEqual(["part_received", 600, 600]);

        // 300 more booked in by mistake, and cancelled.
        const { grnNo } = yield* receive(300);
        expect(yield* line).toEqual(["part_received", 900, 300]);
        yield* purchasing.cancelGoodsReceipt({ grnNo });
        expect(yield* line).toEqual(["part_received", 600, 600]);
      }),
  );

  it.effect("cancelling an outwork receipt takes the work off the step and reopens it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const outwork = yield* RpcTest.makeClient(OutworkRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const supplierCode = yield* fixtures.supplier();
      const m1 = yield* fixtures.machine();
      const m2 = yield* fixtures.machine();
      const job = yield* openJob(null, 1000);
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty, setup_minutes,
                                    run_speed, operators)
        VALUES (${job.woNo}, 20, ${m1}, 1000, 30, 1000, 2), (${job.woNo}, 30, ${m2}, 1000, 30, 1000, 2)
      `.pipe(Effect.orDie);
      const ops = (yield* production.getWorksOrder({ woNo: job.woNo })).operations;
      const stepOf = (machine: string) => ops.find((o) => o.machineCode === machine)!.id;
      const day = (s: string) => s as IsoDate;

      const first = yield* outwork.raiseOutworkOrder({
        operationId: stepOf(m1),
        outsideProcessCode: "PRINT",
        supplierCode,
        quantity: 1000,
        price: 0.2,
        dueOn: day("2033-03-10"),
      });
      const grn = yield* purchasing.receiveGoods({
        poNo: first.poNo,
        lines: [{ poLineId: first.lines[0]!.id, quantity: 1000 }],
      });
      const done = (yield* production.getWorksOrder({ woNo: job.woNo })).operations[0]!;
      expect(done.bookedQty).toBe(1000);
      expect(done.completedAt).not.toBeNull();

      yield* purchasing.cancelGoodsReceipt({ grnNo: grn.grnNo });
      const undone = (yield* production.getWorksOrder({ woNo: job.woNo })).operations[0]!;
      expect(undone.bookedQty).toBe(0);
      expect(undone.completedAt).toBeNull();
      expect((yield* purchasing.getPurchaseOrder({ poNo: first.poNo })).lines[0]!.status).toBe(
        "open",
      );

      // The last step back completes the job: reopening it is not the receipt's to do.
      const last = yield* outwork.raiseOutworkOrder({
        operationId: stepOf(m2),
        outsideProcessCode: "PRINT",
        supplierCode,
        quantity: 1000,
        price: 0.2,
        dueOn: day("2033-03-20"),
      });
      yield* purchasing.receiveGoods({
        poNo: first.poNo,
        lines: [{ poLineId: first.lines[0]!.id, quantity: 1000 }],
      });
      const lastGrn = yield* purchasing.receiveGoods({
        poNo: last.poNo,
        lines: [{ poLineId: last.lines[0]!.id, quantity: 1000 }],
      });
      expect((yield* production.getWorksOrder({ woNo: job.woNo })).status).toBe("complete");
      const refused = yield* purchasing
        .cancelGoodsReceipt({ grnNo: lastGrn.grnNo })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect((refused as { message: string }).message).toContain(`Job ${job.woNo} is complete`);
    }),
  );
});
