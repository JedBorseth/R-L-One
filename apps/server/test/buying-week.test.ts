import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  PurchaseInvoiceRpcs,
  PurchasingRpcs,
  StockReportRpcs,
  SupplierReturnRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import {
  PurchaseInvoiceHandlers,
  SupplierReturnHandlers,
} from "../src/purchasing/invoiceHandlers.ts";
import { StockReportHandlers } from "../src/stock/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * What a week of buying does to a PO line's money: goods billed before they come, sent back and
 * credited, and a PO cancelled part way. The four figures of a line must always agree:
 * received + billed not received = invoiced - credited + received not billed.
 */

const TestLive = testLayer(
  Layer.mergeAll(
    PurchasingHandlers,
    SupplierReturnHandlers,
    PurchaseInvoiceHandlers,
    StockReportHandlers,
  ),
);

const TODAY = businessDate();
const no = (kind: string) => `ZZ${kind}-${zz().slice(2)}`;

/** A stocked sundry PO at 2 each from a new supplier, nothing received. */
const openPo = (quantity: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const client = yield* RpcTest.makeClient(PurchasingRpcs);
    const supplierCode = yield* fixtures.supplier();
    const [part] = yield* sql`
      INSERT INTO parts (part_no, kind, description) VALUES (${zz("O")}, 'other', 'ZZ tape')
      RETURNING id
    `.pipe(Effect.orDie);
    const po = yield* client.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [
        { partId: (part as { id: number }).id, description: "ZZ tape", quantity, price: 2 },
        { description: "ZZ labels", quantity: 5, price: 1 },
      ],
    });
    return { supplierCode, poNo: po.poNo, poLineId: po.lines[0]!.id, otherLineId: po.lines[1]!.id };
  });

const clients = Effect.gen(function* () {
  return {
    purchasing: yield* RpcTest.makeClient(PurchasingRpcs),
    returns: yield* RpcTest.makeClient(SupplierReturnRpcs),
    invoices: yield* RpcTest.makeClient(PurchaseInvoiceRpcs),
  };
});

/** The line in the order book, its figures checked against each other. */
const bookLine = (poNo: number, poLineId: number) =>
  Effect.gen(function* () {
    const { purchasing } = yield* clients;
    const line = (yield* purchasing.listPurchaseOrderLines({ poNo })).find(
      (l) => l.id === poLineId,
    )!;
    expect(line.receivedValue! + line.billedNotReceivedValue!).toBeCloseTo(
      line.invoicedValue! - line.creditedValue! + line.unbilledValue!,
      2,
    );
    return line;
  });

const openReasons = (poNo: number) =>
  Effect.gen(function* () {
    const { purchasing } = yield* clients;
    const open = yield* purchasing.listPurchaseFollowUps({ poNo, openOnly: true });
    return open.map((f) => [f.reason, f.quantity] as const);
  });

layer(TestLive, { timeout: "60 seconds" })("a week of buying", (it) => {
  it.effect("asks once for the credit of damaged goods that go back", () =>
    Effect.gen(function* () {
      const { purchasing, returns, invoices } = yield* clients;
      const po = yield* openPo(10);
      const grn = yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.poLineId, quantity: 10, damagedQty: 6, damageNote: "ZZ wet" }],
      });
      const grnLineId = grn.lines[0]!.id;
      yield* invoices.allocatePurchaseInvoice({
        supplierCode: po.supplierCode,
        invoiceNo: no("INV"),
        invoiceDate: TODAY,
        receipts: [{ grnLineId }],
      });
      expect(yield* openReasons(po.poNo)).toEqual([["damaged", 6]]);

      // 4 of the 6 go back: 2 are still to be credited as damaged.
      const ret = yield* returns.returnToSupplier({ grnLineId, quantity: 4, reason: "ZZ wet" });
      expect((yield* openReasons(po.poNo)).toSorted()).toEqual([
        ["damaged", 2],
        ["returned", 4],
      ]);
      // Recorded by mistake: the first request stands again as it was.
      yield* returns.cancelSupplierReturn({ id: ret.id, reason: "ZZ mistake" });
      const again = yield* openReasons(po.poNo);
      expect(again.reduce((total, [, quantity]) => total + quantity, 0)).toBe(6);
      expect(new Set(again.map(([reason]) => reason))).toEqual(new Set(["damaged"]));

      const back = yield* returns.returnToSupplier({ grnLineId, quantity: 6, reason: "ZZ wet" });
      const waiting = yield* bookLine(po.poNo, po.poLineId);
      expect(waiting).toMatchObject({ receivedValue: 8, invoicedValue: 20, creditedValue: 0 });
      expect(waiting).toMatchObject({ billedNotReceivedQty: 6, billedNotReceivedValue: 12 });
      yield* invoices.recordSupplierCredit({
        supplierCode: po.supplierCode,
        creditNo: no("CN"),
        creditDate: TODAY,
        lines: [{ description: "ZZ wet", value: 12, followUpId: back.creditFollowUpId! }],
      });
      // Credited: nothing is waited for any more, and the money agrees.
      expect(yield* openReasons(po.poNo)).toEqual([]);
      expect(yield* bookLine(po.poNo, po.poLineId)).toMatchObject({
        creditedValue: 12,
        billedNotReceivedQty: 0,
        unbilledQty: 0,
      });
    }),
  );

  it.effect("asks for no second credit when goods credited as damaged go back after", () =>
    Effect.gen(function* () {
      const { purchasing, returns, invoices } = yield* clients;
      const po = yield* openPo(10);
      const grn = yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.poLineId, quantity: 10, damagedQty: 4 }],
      });
      const grnLineId = grn.lines[0]!.id;
      yield* invoices.allocatePurchaseInvoice({
        supplierCode: po.supplierCode,
        invoiceNo: no("INV"),
        invoiceDate: TODAY,
        receipts: [{ grnLineId }],
      });
      const [damaged] = yield* purchasing.listPurchaseFollowUps({ poNo: po.poNo });
      yield* invoices.recordSupplierCredit({
        supplierCode: po.supplierCode,
        creditNo: no("CN"),
        creditDate: TODAY,
        lines: [{ description: "ZZ wet", value: 8, followUpId: damaged!.id }],
      });
      const ret = yield* returns.returnToSupplier({ grnLineId, quantity: 5, reason: "ZZ wet" });
      expect(ret).toMatchObject({ creditedQuantity: 4 });
      expect(yield* openReasons(po.poNo)).toEqual([["returned", 1]]);
    }),
  );

  it.effect("keeps a bill for more than came, until the rest comes", () =>
    Effect.gen(function* () {
      const { purchasing, invoices } = yield* clients;
      const po = yield* openPo(100);
      const receive = (quantity: number) =>
        purchasing.receiveGoods({ poNo: po.poNo, lines: [{ poLineId: po.poLineId, quantity }] });
      const grn = yield* receive(60);
      const bill = {
        supplierCode: po.supplierCode,
        invoiceNo: no("INV"),
        invoiceDate: TODAY,
        receipts: [{ grnLineId: grn.lines[0]!.id, quantity: 100, value: 200 }],
      };
      const refused = yield* invoices.allocatePurchaseInvoice(bill).pipe(Effect.flip);
      expect(refused.message).toContain("the other 40");
      const invoice = yield* invoices.allocatePurchaseInvoice({ ...bill, acceptNotReceived: true });
      expect(invoice).toMatchObject({ total: 200, charges: 0, variance: 0, poNos: [po.poNo] });
      expect(invoice.lines.map((l) => [l.quantity, l.value, l.notReceivedQty])).toEqual([
        [60, 120, null],
        [40, 80, 40],
      ]);
      expect(yield* openReasons(po.poNo)).toEqual([["billed_not_received", 40]]);
      expect(yield* bookLine(po.poNo, po.poLineId)).toMatchObject({
        invoicedValue: 200,
        receivedValue: 120,
        billedNotReceivedQty: 40,
      });
      const report = yield* invoices.billedNotReceived({ supplierCode: po.supplierCode });
      expect(report).toMatchObject({ lineCount: 1, homeTotal: 80 });
      expect(report.lines[0]).toMatchObject({ kind: "not_come", quantity: 40, value: 80 });

      // Part of the rest comes: it is billed already, so there is nothing new to match.
      const second = yield* receive(30);
      expect(yield* openReasons(po.poNo)).toEqual([["billed_not_received", 10]]);
      expect(yield* invoices.listUnallocatedReceipts({ poNo: po.poNo })).toEqual([]);
      const twice = yield* invoices
        .allocatePurchaseInvoice({
          ...bill,
          invoiceNo: no("INV"),
          receipts: [{ grnLineId: second.lines[0]!.id }],
        })
        .pipe(Effect.flip);
      expect(twice.message).toContain("already on supplier invoices");
      // That receipt was a mistake: its goods are waited for again.
      yield* purchasing.cancelGoodsReceipt({ grnNo: second.grnNo });
      expect(yield* openReasons(po.poNo)).toEqual([["billed_not_received", 40]]);
      yield* receive(40);
      expect(yield* openReasons(po.poNo)).toEqual([]);
      expect(yield* bookLine(po.poNo, po.poLineId)).toMatchObject({
        invoiceComplete: true,
        billedNotReceivedQty: 0,
      });
    }),
  );

  it.effect("settles goods billed and never sent with a credit, and keeps the bill behind it", () =>
    Effect.gen(function* () {
      const { purchasing, invoices } = yield* clients;
      const po = yield* openPo(10);
      // Billed before anything came.
      const invoice = yield* invoices.allocatePurchaseInvoice({
        supplierCode: po.supplierCode,
        invoiceNo: no("INV"),
        invoiceDate: TODAY,
        receipts: [],
        orderLines: [{ poLineId: po.poLineId, quantity: 10 }],
      });
      expect(invoice.total).toBe(20);
      const [waiting] = yield* purchasing.listPurchaseFollowUps({ poNo: po.poNo, openOnly: true });
      expect(waiting).toMatchObject({ reason: "billed_not_received", creditValue: 20 });
      const credit = yield* invoices.recordSupplierCredit({
        supplierCode: po.supplierCode,
        creditNo: no("CN"),
        creditDate: TODAY,
        lines: [{ description: "ZZ never sent", value: 20, followUpId: waiting!.id }],
      });
      const settled = yield* invoices.billedNotReceived({ supplierCode: po.supplierCode });
      expect(settled.lineCount).toBe(0);
      const kept = yield* invoices
        .removePurchaseInvoiceLine({ id: invoice.lines[0]!.id })
        .pipe(Effect.flip);
      expect(kept.message).toContain("credited");
      // Goods that come after the credit are billed on their own.
      const grn = yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.poLineId, quantity: 10 }],
      });
      const left = yield* invoices.listUnallocatedReceipts({ poNo: po.poNo });
      expect(left.map((l) => [l.grnNo, l.unallocatedQty])).toEqual([[grn.grnNo, 10]]);
      yield* bookLine(po.poNo, po.poLineId);
      // The credit taken off again: the goods billed ahead are the ones that came.
      yield* invoices.removePurchaseInvoiceLine({ id: credit.lines[0]!.id });
      expect(yield* invoices.listUnallocatedReceipts({ poNo: po.poNo })).toEqual([]);
      expect(yield* openReasons(po.poNo)).toEqual([]);
    }),
  );

  it.effect("cancels a PO with goods in, keeping them or taking their receipts back", () =>
    Effect.gen(function* () {
      const { purchasing } = yield* clients;
      const make = Effect.gen(function* () {
        const po = yield* openPo(100);
        const grn = yield* purchasing.receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: po.poLineId, quantity: 40 }],
        });
        return { ...po, grnNo: grn.grnNo };
      });
      const kept = yield* make;
      const refused = yield* purchasing.cancelPurchaseOrder({ poNo: kept.poNo }).pipe(Effect.flip);
      expect(refused.message).toContain(`GRN ${kept.grnNo}`);
      const closed = yield* purchasing.cancelPurchaseOrder({ poNo: kept.poNo, received: "keep" });
      expect(closed.lines.map((l) => [l.status, l.receivedQty])).toEqual([
        ["complete", 40],
        ["cancelled", 0],
      ]);
      // Nobody is asked to send the 60 that were cancelled.
      expect(closed.openFollowUps).toBe(0);

      const undone = yield* make;
      const denied = yield* purchasing
        .cancelPurchaseOrder({ poNo: undone.poNo, received: "cancel_receipts" })
        .pipe(asRoles(["orderdesk"]), Effect.flip);
      expect(denied._tag).toBe("Forbidden");
      const gone = yield* purchasing.cancelPurchaseOrder({
        poNo: undone.poNo,
        received: "cancel_receipts",
      });
      expect(gone.status).toBe("cancelled");
      expect(gone.receipts.every((r) => r.cancelledAt !== null)).toBe(true);
    }),
  );

  it.effect("asks for the rest of a line closed short only when the buyer wants it", () =>
    Effect.gen(function* () {
      const { purchasing } = yield* clients;
      const po = yield* openPo(100);
      yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.poLineId, quantity: 40 }],
      });
      yield* purchasing.completePurchaseOrderLine({ id: po.poLineId, askForRest: false });
      expect(yield* openReasons(po.poNo)).toEqual([]);

      const asking = yield* openPo(100);
      yield* purchasing.completePurchaseOrderLine({ id: asking.poLineId });
      expect(yield* openReasons(asking.poNo)).toEqual([["short", 100]]);
      // Cancelling the PO takes the question back.
      yield* purchasing.cancelPurchaseOrder({ poNo: asking.poNo });
      expect(yield* openReasons(asking.poNo)).toEqual([]);
    }),
  );

  it.effect("finds a PO by the supplier's order number, the job and what it buys", () =>
    Effect.gen(function* () {
      const { purchasing } = yield* clients;
      const board = yield* fixtures.boardPart(zz("G"), 612, 784);
      const supplierCode = yield* fixtures.supplier();
      yield* fixtures.supplies(supplierCode, board.materialId);
      const po = yield* purchasing.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId: board.partId, quantity: 100, price: 50 }],
      });
      const supplierNo = no("SO");
      yield* purchasing.markPurchaseOrdersPrinted({ poNos: [po.poNo] });
      const saved = yield* purchasing.setPurchaseOrderSupplierNo({
        poNo: po.poNo,
        supplierOrderNo: ` ${supplierNo} `,
      });
      // Ours to look it up by: the order stays printed.
      expect(saved).toMatchObject({ supplierOrderNo: supplierNo });
      expect(saved.printedAt).not.toBeNull();
      for (const search of [supplierNo.toLowerCase(), "38.25 x 49", "38.25x49"]) {
        const found = yield* purchasing.pagePurchaseOrders({ supplierCode, search });
        expect(
          found.rows.map((p) => p.poNo),
          search,
        ).toEqual([po.poNo]);
      }
      const none = yield* purchasing.pagePurchaseOrders({ supplierCode, search: "38.25 x 50" });
      expect(none.rows).toEqual([]);
    }),
  );

  it.effect("counts what jobs need of a sheet bought for them, and no sheets set aside", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      const { purchasing } = yield* clients;
      const supplierCode = yield* fixtures.supplier();
      const customer = yield* fixtures.customer();
      // The sheet the item's blank is ordered as: a custom one, bought for its job.
      const board = yield* fixtures.boardPart(zz("G"), 293, 736);
      yield* sql`UPDATE parts SET is_stock_board = false WHERE id = ${board.partId}`;
      const supplierMaterialId = yield* fixtures.supplies(supplierCode, board.materialId);
      const { specVersionId } = yield* fixtures.spec(customer);
      yield* sql`
        UPDATE spec_versions SET supplier_material_id = ${supplierMaterialId}
        WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const [job] = yield* sql<{ woNo: number }>`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
        VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
        RETURNING wo_no AS "woNo"
      `.pipe(Effect.orDie);
      const line = () =>
        reports
          .materialStockList({ kind: "board", show: "all" })
          .pipe(Effect.map((rows) => rows.find((r) => r.partId === board.partId)!));
      expect(yield* line()).toMatchObject({ required: 1000, available: -1000 });
      // Kept in stock too, the size is not what the job is short of: its board is bought for it,
      // and Board to order lists it.
      yield* sql`UPDATE parts SET is_stock_board = true WHERE id = ${board.partId}`;
      expect(yield* line()).toMatchObject({ required: 0, available: 0 });
      yield* sql`UPDATE parts SET is_stock_board = false WHERE id = ${board.partId}`;

      const po = yield* purchasing.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [
          { partId: board.partId, quantity: 1000, price: 98.25, worksOrderNo: job!.woNo as never },
        ],
      });
      expect(yield* line()).toMatchObject({ onOrder: 1000, required: 1000, available: 0 });
      yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 400, notAsOrdered: "ZZ wrong size" }],
      });
      expect(yield* line()).toMatchObject({
        physical: 400,
        setAside: 400,
        free: 0,
        onOrder: 600,
        available: -400,
      });

      // Short again, and the supplier has no price on file: the top-up is offered what it was
      // last paid.
      yield* purchasing.completePurchaseOrderLine({ id: po.lines[0]!.id, askForRest: false });
      const proposal = (yield* purchasing.listJobBoardProposals({})).find(
        (p) => p.worksOrderNo === job!.woNo,
      );
      expect(proposal?.suppliers[0]).toMatchObject({
        pricePerMsf: null,
        lastPaid: { pricePerMsf: 98.25, poNo: po.poNo },
        // And proposed first, as the one supplying the job.
        supplying: true,
      });
      // The line has a price, so nothing says it has none, and raised with none typed it is used.
      expect(proposal?.hints.map((h) => h.kind)).not.toContain("no_price");
      const [topUp] = yield* purchasing.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: job!.woNo as never, supplierCode, quantity: 100 }],
      });
      expect(topUp!.lines[0]!.price).toBe(98.25);
    }),
  );
});
