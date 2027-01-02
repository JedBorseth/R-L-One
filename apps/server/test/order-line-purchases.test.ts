import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { boardIntoStock, newItem, newOrder, purchaseOrder } from "./records.ts";
import { asRoles, day, fixtures, refusedAs, rpc, sql, suite, update } from "./support.ts";

/**
 * What cancelling a job or an order line, or changing a line's quantity, does to what is on
 * order for it (quote-to-invoice "not built yet"): board held for a cancelled job is freed,
 * board on order is cancelled or kept, and a back-to-back PO line changes or is cancelled
 * with its order line only when staff confirm it, never when received on or locked.
 */

const DUE = day("2033-05-02");

/** A board PO for job `worksOrderNo` of `quantity` sheets, printed (and so locked) if asked. */
const boardOnOrder = (worksOrderNo: number, quantity: number, printedAt: string | null = null) =>
  Effect.gen(function* () {
    const { partId } = yield* fixtures.boardPart();
    const line = { partId, quantity, worksOrderNo };
    return yield* purchaseOrder(yield* fixtures.supplier(), [line], { printedAt });
  });

const poLine = (id: number) =>
  Effect.map(
    sql<{ status: string; woNo: number | null; quantity: number }>`
      SELECT status, works_order_no AS "woNo", quantity::float8 AS quantity
      FROM purchase_order_lines WHERE id = ${id}
    `,
    ([line]) => line!,
  );

/** A bought-in item packed 100 to a pallet, ordered back-to-back: the order line and PO line. */
const backToBack = (quantity: number) =>
  Effect.gen(function* () {
    const { customerCode, specNo, partId } = yield* newItem({
      boughtIn: true,
      version: { palletQty: 100 },
    });
    const supplierCode = yield* fixtures.supplier();
    yield* rpc.upsertSupplierPartPrice({ supplierCode, partId, price: 0.8 });
    const made = yield* rpc.enterBackToBackOrder({
      customerCode,
      supplierCode,
      lines: [{ specNo, quantity, sellPrice: 2, dueOn: DUE }],
    });
    const order = yield* rpc.getSalesOrder({ orderNo: made.salesOrderNo });
    const { poNo, lines } = made.purchaseOrder;
    const line = order.lines[0]!;
    return { line, lineId: line.id, poNo, poLineId: lines[0]!.id };
  });

const printed = (poNo: number, printedAt: string | null) =>
  update("purchase_orders", { poNo }, { printedAt });
const receivedOn = (poLineId: number, receivedQty: number) =>
  update("purchase_order_lines", { id: poLineId }, { receivedQty, status: "part_received" });

suite("what is on order when a job or order line changes", (it) => {
  it("cancelling a job frees its board and cancels or keeps board on order", function* () {
    const { woNo } = yield* newOrder({ quantity: 500 });

    // 40 sheets held for the job, 300 still to come, and 200 on a PO already printed.
    const board = yield* fixtures.boardPart();
    const palletId = yield* boardIntoStock(board.partId, 40, { worksOrderNo: woNo });
    const open = yield* boardOnOrder(woNo, 300);
    const locked = yield* boardOnOrder(woNo, 200, "2033-04-01");
    expect((yield* rpc.getWorksOrder({ woNo })).heldBoardQty).toBe(40);

    // Board on order needs a decision, and nothing changes until it is made.
    yield* rpc.cancelWorksOrder({ woNo }).pipe(
      refusedAs("BoardOnOrder", {
        worksOrderNo: woNo,
        lines: [
          { poNo: open.poNo, quantity: 300, receivedQty: 0, printedOn: null },
          { poNo: locked.poNo, quantity: 200, printedOn: "2033-04-01" },
        ],
      }),
    );
    // Production staff may cancel the job but not the board on order.
    yield* rpc
      .cancelWorksOrder({ woNo, boardPo: "cancel" })
      .pipe(asRoles(["production"]), refusedAs("Forbidden", { permission: "purchasing.edit" }));
    expect((yield* rpc.getWorksOrder({ woNo })).status).toBe("open");

    // Cancelled: the open board line goes; the locked PO is left as printed, its board
    // coming in as free stock; the board held for the job is free again, on the record.
    const cancelled = yield* rpc.cancelWorksOrder({ woNo, boardPo: "cancel" });
    expect(cancelled).toMatchObject({ status: "cancelled", heldBoardQty: 0 });
    expect(yield* poLine(open.lineId)).toMatchObject({ status: "cancelled" });
    expect(yield* poLine(locked.lineId)).toEqual({ status: "open", woNo: null, quantity: 200 });
    const freed = yield* sql`
        SELECT pa.works_order_no AS "woNo",
               (SELECT count(*)::int FROM stock_movements m
                WHERE m.pallet_id = pa.id AND m.type = 'allocation'
                  AND m.reference = ${`WO ${woNo} cancelled`}) AS moves
        FROM pallets pa WHERE pa.id = ${palletId}
      `;
    expect(freed).toEqual([{ woNo: null, moves: 1 }]);
  });

  it("keeping the board on a cancelled job leaves it as free stock", function* () {
    const { woNo } = yield* newOrder({ quantity: 500 });
    const onOrder = yield* boardOnOrder(woNo, 300);
    // Keeping needs no purchasing permission.
    yield* rpc.cancelWorksOrder({ woNo, boardPo: "keep" }).pipe(asRoles(["production"]));
    expect(yield* poLine(onOrder.lineId)).toEqual({ status: "open", woNo: null, quantity: 300 });
  });

  it("a back-to-back PO line changes with its order line only as confirmed", function* () {
    const { line, lineId, poNo, poLineId } = yield* backToBack(250);
    /** The order line and its PO line, both at a new quantity. */
    const both = (quantity: number) =>
      rpc.amendOrderLine({ lineId, quantity, purchaseLines: [{ id: poLineId, quantity }] });

    // The preview offers the PO line at the new quantity.
    const preview = yield* rpc.previewOrderLineAmendment({ lineId, quantity: 400 });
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
    yield* both(400);
    expect((yield* poLine(poLineId)).quantity).toBe(400);
    // Left unticked: only the order line changes.
    yield* rpc.amendOrderLine({ lineId, quantity: 450, purchaseLines: [] });
    expect((yield* poLine(poLineId)).quantity).toBe(400);

    // Changing a PO needs purchasing.edit.
    yield* both(500).pipe(
      asRoles(["sales"]),
      refusedAs("Forbidden", { permission: "purchasing.edit" }),
    );

    // A printed PO is locked: explained, and neither line changes.
    yield* printed(poNo, "2033-04-02");
    const lockedPreview = yield* rpc.previewOrderLineAmendment({ lineId, quantity: 500 });
    expect(lockedPreview.purchaseLines[0]).toMatchObject({
      proposedQuantity: null,
      locked: `PO ${poNo} was printed on 04/02/33 and is locked: unlock it to change it`,
    });
    yield* both(500).pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getSalesOrder({ orderNo: line.orderNo })).lines[0]!.quantity).toBe(450);
    // Nor does the automatic follow touch a locked PO.
    yield* rpc.updateOrderLine({ lineId, quantity: 400 });
    expect((yield* poLine(poLineId)).quantity).toBe(400);
    yield* printed(poNo, null);

    // Part received: explained, and left for purchasing.
    yield* receivedOn(poLineId, 100);
    const received = yield* rpc.previewOrderLineAmendment({ lineId, quantity: 300 });
    expect(received.purchaseLines[0]!.locked).toContain("100 received");
    yield* rpc.updateOrderLine({ lineId, quantity: 300 });
    expect((yield* poLine(poLineId)).quantity).toBe(400);
  });

  it("cancelling a back-to-back order line cancels its PO line only when asked", function* () {
    const { lineId, poNo, poLineId } = yield* backToBack(250);
    const cancelBoth = rpc.cancelOrderLine({ lineId, boughtInPo: "cancel" });

    // Without a decision the line stays, naming the PO line.
    yield* rpc.cancelOrderLine({ lineId }).pipe(
      refusedAs("InvalidState", {
        message: `the item is bought in on PO ${poNo} line 1: cancel the PO line with it`,
      }),
    );
    yield* cancelBoth.pipe(
      asRoles(["sales"]),
      refusedAs("Forbidden", { permission: "purchasing.edit" }),
    );

    // A locked PO is not cancelled from under the supplier.
    yield* printed(poNo, "2033-04-02");
    yield* cancelBoth.pipe(refusedAs("InvalidState", "is locked"));
    expect(yield* poLine(poLineId)).toMatchObject({ status: "open" });
    yield* printed(poNo, null);

    // Asked: both go, and the PO with its last line.
    expect((yield* cancelBoth).status).toBe("cancelled");
    expect(yield* poLine(poLineId)).toMatchObject({ status: "cancelled" });
    expect((yield* rpc.getPurchaseOrder({ poNo })).status).toBe("cancelled");

    // Goods already in: the line cannot be cancelled.
    const other = yield* backToBack(250);
    yield* receivedOn(other.poLineId, 50);
    yield* rpc
      .cancelOrderLine({ lineId: other.lineId, boughtInPo: "cancel" })
      .pipe(refusedAs("InvalidState", "50 received"));
  });

  it("board on order for a line's job is offered at the job's new quantity", function* () {
    const { lineId, woNo } = yield* newOrder({ quantity: 1000 });
    const onOrder = yield* boardOnOrder(woNo, 250);

    const preview = yield* rpc.previewOrderLineAmendment({ lineId, quantity: 1500 });
    expect(preview.purchaseLines).toMatchObject([
      { id: onOrder.lineId, kind: "board", proposedQuantity: 375 },
    ]);
    const purchaseLines = [{ id: onOrder.lineId, quantity: 375 }];
    yield* rpc.amendOrderLine({ lineId, quantity: 1500, purchaseLines });
    expect(yield* poLine(onOrder.lineId)).toMatchObject({ status: "open", quantity: 375 });
    // A PO line bought for another line is refused.
    const other = yield* backToBack(100);
    yield* rpc
      .amendOrderLine({
        lineId,
        quantity: 1600,
        purchaseLines: [{ id: other.poLineId, quantity: 5 }],
      })
      .pipe(refusedAs("ValidationFailed"));
  });
});
