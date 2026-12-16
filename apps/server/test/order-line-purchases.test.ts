import { expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionRpcs, PurchasingRpcs, SalesOrderRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, testLayer } from "./support.ts";

/**
 * What cancelling a job or an order line, or changing a line's quantity, does to what is on
 * order for it (quote-to-invoice "not built yet"): board held for a cancelled job is freed,
 * board on order is cancelled or kept, and a back-to-back PO line changes or is cancelled
 * with its order line only when staff confirm it, never when received on or locked.
 */

const day = (s: string) => s as IsoDate;
const DUE = day("2033-05-02");

const rows = <A extends object>(query: Effect.Effect<ReadonlyArray<A>, unknown, unknown>) =>
  query as Effect.Effect<ReadonlyArray<A>>;

const TestLive = testLayer(
  Layer.mergeAll(SalesOrderHandlers, ProductionHandlers, PurchasingHandlers),
);

/** A board PO for `woNo` with one line of `quantity` sheets, printed (locked) if asked. */
const boardOnOrder = (input: {
  readonly supplierCode: string;
  readonly partId: number;
  readonly woNo: number;
  readonly quantity: number;
  readonly received?: number;
  readonly printed?: boolean;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const received = input.received ?? 0;
    const [po] = yield* rows(sql<{ poNo: number }>`
      INSERT INTO purchase_orders (po_no, type, category, supplier_code, printed_at)
      VALUES (next_number('purchase'), 'board', 'raw_material', ${input.supplierCode},
              ${input.printed ? "2033-04-01" : null})
      RETURNING po_no AS "poNo"
    `);
    const [line] = yield* rows(sql<{ id: number }>`
      INSERT INTO purchase_order_lines (po_no, line_no, part_id, description, quantity,
                                        works_order_no, received_qty, status)
      VALUES (${po!.poNo}, 1, ${input.partId}, 'Board', ${input.quantity}, ${input.woNo},
              ${received}, ${received > 0 ? "part_received" : "open"})
      RETURNING id
    `);
    return { poNo: po!.poNo, poLineId: line!.id };
  });

const poLine = (id: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [line] = yield* rows(sql<{ status: string; woNo: number | null; quantity: number }>`
      SELECT status, works_order_no AS "woNo", quantity::float8 AS quantity
      FROM purchase_order_lines WHERE id = ${id}
    `);
    return line!;
  });

/** A bought-in item packed 100 to a pallet, ordered back-to-back: the order line and PO line. */
const backToBack = (quantity: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
    const sales = yield* RpcTest.makeClient(SalesOrderRpcs);
    const customerCode = yield* fixtures.customer();
    const supplierCode = yield* fixtures.supplier();
    const spec = yield* fixtures.spec(customerCode, { boughtIn: true });
    yield* sql`UPDATE spec_versions SET pallet_qty = 100 WHERE id = ${spec.specVersionId}`;
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    yield* purchasing.upsertSupplierPartPrice({ supplierCode, partId, price: 0.8 });
    const made = yield* purchasing.enterBackToBackOrder({
      customerCode,
      supplierCode,
      lines: [{ specNo: spec.specNo, quantity, sellPrice: 2, dueOn: DUE }],
    });
    const order = yield* sales.getSalesOrder({ orderNo: made.salesOrderNo });
    return {
      line: order.lines[0]!,
      poNo: made.purchaseOrder.poNo,
      poLineId: made.purchaseOrder.lines[0]!.id,
    };
  }).pipe(Effect.orDie);

layer(TestLive)("what is on order when a job or order line changes", (it) => {
  it.effect("cancelling a job frees its board and cancels or keeps board on order", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sales = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const ledger = yield* StockLedger;
      const supplierCode = yield* fixtures.supplier();
      const board = yield* fixtures.boardPart();
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { machines: [yield* fixtures.machine()] });
      const { line } = yield* sales.createOrderFromSpec({
        specNo: spec.specNo,
        quantity: 500,
        dueOn: DUE,
      });
      const woNo = line.worksOrderNo!;

      // 40 sheets held for the job, 300 still to come, and 200 on a PO already printed.
      const palletId = yield* ledger.receive({
        type: "goods_receipt",
        partId: board.partId,
        quantity: 40,
        unitCost: 3,
        worksOrderNo: woNo,
        reference: "test board",
      });
      const open = yield* boardOnOrder({ supplierCode, partId: board.partId, woNo, quantity: 300 });
      const locked = yield* boardOnOrder({
        supplierCode,
        partId: board.partId,
        woNo,
        quantity: 200,
        printed: true,
      });
      expect((yield* production.getWorksOrder({ woNo })).heldBoardQty).toBe(40);

      // Board on order needs a decision, and nothing changes until it is made.
      const refused = yield* production.cancelWorksOrder({ woNo }).pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "BoardOnOrder",
        worksOrderNo: woNo,
        lines: [
          { poNo: open.poNo, quantity: 300, receivedQty: 0, printedOn: null },
          { poNo: locked.poNo, quantity: 200, printedOn: "2033-04-01" },
        ],
      });
      // Production staff may cancel the job but not the board on order.
      const forbidden = yield* production
        .cancelWorksOrder({ woNo, boardPo: "cancel" })
        .pipe(asRoles(["production"]), Effect.flip);
      expect(forbidden).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });
      expect((yield* production.getWorksOrder({ woNo })).status).toBe("open");

      // Cancelled: the open board line goes; the locked PO is left as printed, its board
      // coming in as free stock; the board held for the job is free again, on the record.
      const cancelled = yield* production.cancelWorksOrder({ woNo, boardPo: "cancel" });
      expect(cancelled.status).toBe("cancelled");
      expect(cancelled.heldBoardQty).toBe(0);
      expect(yield* poLine(open.poLineId)).toMatchObject({ status: "cancelled" });
      expect(yield* poLine(locked.poLineId)).toEqual({ status: "open", woNo: null, quantity: 200 });
      const [freed] = yield* rows(sql<{ woNo: number | null; moves: number }>`
        SELECT pa.works_order_no AS "woNo",
               (SELECT count(*)::int FROM stock_movements m
                WHERE m.pallet_id = pa.id AND m.type = 'allocation'
                  AND m.reference = ${`WO ${woNo} cancelled`}) AS moves
        FROM pallets pa WHERE pa.id = ${palletId}
      `);
      expect(freed).toEqual({ woNo: null, moves: 1 });
    }),
  );

  it.effect("a job without board on order cancels at once, keeping is free stock", () =>
    Effect.gen(function* () {
      const sales = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const supplierCode = yield* fixtures.supplier();
      const board = yield* fixtures.boardPart();
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { machines: [yield* fixtures.machine()] });
      const place = () =>
        sales.createOrderFromSpec({ specNo: spec.specNo, quantity: 500, dueOn: DUE });

      const plain = (yield* place()).line.worksOrderNo!;
      expect((yield* production.cancelWorksOrder({ woNo: plain })).status).toBe("cancelled");

      const kept = (yield* place()).line.worksOrderNo!;
      const onOrder = yield* boardOnOrder({
        supplierCode,
        partId: board.partId,
        woNo: kept,
        quantity: 300,
      });
      // Keeping needs no purchasing permission.
      yield* production
        .cancelWorksOrder({ woNo: kept, boardPo: "keep" })
        .pipe(asRoles(["production"]));
      expect(yield* poLine(onOrder.poLineId)).toEqual({
        status: "open",
        woNo: null,
        quantity: 300,
      });
    }),
  );

  it.effect("a back-to-back PO line changes with its order line only as confirmed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sales = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { line, poNo, poLineId } = yield* backToBack(250);

      // The preview offers the PO line at the new quantity.
      const preview = yield* sales.previewOrderLineAmendment({ lineId: line.id, quantity: 400 });
      expect(preview.purchaseLines).toEqual([
        expect.objectContaining({
          id: poLineId,
          poNo,
          kind: "bought_in",
          quantity: 250,
          locked: null,
          proposedQuantity: 400,
        }),
      ]);

      // Confirmed: the PO line changes in the same action.
      yield* sales.amendOrderLine({
        lineId: line.id,
        quantity: 400,
        purchaseLines: [{ id: poLineId, quantity: 400 }],
      });
      expect((yield* poLine(poLineId)).quantity).toBe(400);
      // Left unticked: only the order line changes.
      yield* sales.amendOrderLine({ lineId: line.id, quantity: 450, purchaseLines: [] });
      expect((yield* poLine(poLineId)).quantity).toBe(400);

      // Changing a PO needs purchasing.edit.
      const forbidden = yield* sales
        .amendOrderLine({
          lineId: line.id,
          quantity: 500,
          purchaseLines: [{ id: poLineId, quantity: 500 }],
        })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(forbidden).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });

      // A printed PO is locked: explained, and neither line changes.
      yield* sql`UPDATE purchase_orders SET printed_at = '2033-04-02' WHERE po_no = ${poNo}`;
      const lockedPreview = yield* sales.previewOrderLineAmendment({
        lineId: line.id,
        quantity: 500,
      });
      expect(lockedPreview.purchaseLines[0]).toMatchObject({
        proposedQuantity: null,
        locked: `PO ${poNo} was printed on 2033-04-02 and is locked: unlock it to change it`,
      });
      const refused = yield* sales
        .amendOrderLine({
          lineId: line.id,
          quantity: 500,
          purchaseLines: [{ id: poLineId, quantity: 500 }],
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect((yield* sales.getSalesOrder({ orderNo: line.orderNo })).lines[0]!.quantity).toBe(450);
      // Nor does the automatic follow touch a locked PO.
      yield* sales.updateOrderLine({ lineId: line.id, quantity: 400 });
      expect((yield* poLine(poLineId)).quantity).toBe(400);
      yield* sql`UPDATE purchase_orders SET printed_at = NULL WHERE po_no = ${poNo}`;

      // Part received: explained, and left for purchasing.
      yield* sql`
        UPDATE purchase_order_lines SET received_qty = 100, status = 'part_received'
        WHERE id = ${poLineId}
      `;
      const received = yield* sales.previewOrderLineAmendment({ lineId: line.id, quantity: 300 });
      expect(received.purchaseLines[0]!.locked).toContain("100 received");
      yield* sales.updateOrderLine({ lineId: line.id, quantity: 300 });
      expect((yield* poLine(poLineId)).quantity).toBe(400);
    }),
  );

  it.effect("cancelling a back-to-back order line cancels its PO line only when asked", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sales = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { line, poNo, poLineId } = yield* backToBack(250);

      // Without a decision the line stays, naming the PO line.
      const refused = yield* sales.cancelOrderLine({ lineId: line.id }).pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "InvalidState",
        message: `the item is bought in on PO ${poNo} line 1: cancel the PO line with it`,
      });
      const forbidden = yield* sales
        .cancelOrderLine({ lineId: line.id, boughtInPo: "cancel" })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(forbidden).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });

      // A locked PO is not cancelled from under the supplier.
      yield* sql`UPDATE purchase_orders SET printed_at = '2033-04-02' WHERE po_no = ${poNo}`;
      const locked = yield* sales
        .cancelOrderLine({ lineId: line.id, boughtInPo: "cancel" })
        .pipe(Effect.flip);
      expect(locked).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining("is locked"),
      });
      expect(yield* poLine(poLineId)).toMatchObject({ status: "open" });
      yield* sql`UPDATE purchase_orders SET printed_at = NULL WHERE po_no = ${poNo}`;

      // Asked: both go, and the PO with its last line.
      const cancelled = yield* sales.cancelOrderLine({ lineId: line.id, boughtInPo: "cancel" });
      expect(cancelled.status).toBe("cancelled");
      expect(yield* poLine(poLineId)).toMatchObject({ status: "cancelled" });
      const [po] = yield* rows(
        sql<{ status: string }>`SELECT status FROM purchase_orders WHERE po_no = ${poNo}`,
      );
      expect(po!.status).toBe("cancelled");

      // Goods already in: the line cannot be cancelled.
      const other = yield* backToBack(250);
      yield* sql`
        UPDATE purchase_order_lines SET received_qty = 50, status = 'part_received'
        WHERE id = ${other.poLineId}
      `;
      const receivedOn = yield* sales
        .cancelOrderLine({ lineId: other.line.id, boughtInPo: "cancel" })
        .pipe(Effect.flip);
      expect(receivedOn).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining("50 received"),
      });
    }),
  );

  it.effect("board on order for a line's job is offered at the job's new quantity", () =>
    Effect.gen(function* () {
      const sales = yield* RpcTest.makeClient(SalesOrderRpcs);
      const supplierCode = yield* fixtures.supplier();
      const board = yield* fixtures.boardPart();
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { machines: [yield* fixtures.machine()] });
      const { line } = yield* sales.createOrderFromSpec({
        specNo: spec.specNo,
        quantity: 1000,
        dueOn: DUE,
      });
      const onOrder = yield* boardOnOrder({
        supplierCode,
        partId: board.partId,
        woNo: line.worksOrderNo!,
        quantity: 250,
      });

      const preview = yield* sales.previewOrderLineAmendment({ lineId: line.id, quantity: 1500 });
      expect(preview.purchaseLines).toEqual([
        expect.objectContaining({ id: onOrder.poLineId, kind: "board", proposedQuantity: 375 }),
      ]);
      yield* sales.amendOrderLine({
        lineId: line.id,
        quantity: 1500,
        purchaseLines: [{ id: onOrder.poLineId, quantity: 375 }],
      });
      expect(yield* poLine(onOrder.poLineId)).toMatchObject({ status: "open", quantity: 375 });
      // A PO line bought for another line is refused.
      const other = yield* backToBack(100);
      const stranger = yield* sales
        .amendOrderLine({
          lineId: line.id,
          quantity: 1600,
          purchaseLines: [{ id: other.poLineId, quantity: 5 }],
        })
        .pipe(Effect.flip);
      expect(stranger._tag).toBe("ValidationFailed");
    }),
  );
});
