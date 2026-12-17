import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  PurchaseInvoiceRpcs,
  PurchasingRpcs,
  SupplierReturnRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import {
  PurchaseInvoiceHandlers,
  SupplierReturnHandlers,
} from "../src/purchasing/invoiceHandlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * Supplier returns (PCKt001err, PCKp062), supplier invoice matching (PCKt017) and the
 * unallocated receipts it leaves (PCKp066), and the order book's invoice columns (PCKt008).
 */

const TestLive = testLayer(
  Layer.mergeAll(PurchasingHandlers, SupplierReturnHandlers, PurchaseInvoiceHandlers),
);

const decodeNumbers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Number })),
);
const numberOf = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeNumbers),
    Effect.map((r) => r[0]?.value ?? 0),
    Effect.orDie,
  );

/** The business date the server dates receipts and returns by, not the UTC date. */
const TODAY = businessDate();

/** A stocked `other` part, a sundry PO of 10 at 2.50 for it from a new supplier, received. */
const receivedPo = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* RpcTest.makeClient(PurchasingRpcs);
  const supplierCode = yield* fixtures.supplier();
  const [part] = yield* sql`
    INSERT INTO parts (part_no, kind, description) VALUES (${zz("O")}, 'other', 'ZZ glue')
    RETURNING id
  `.pipe(Effect.orDie);
  const partId = (part as { id: number }).id;
  const po = yield* client.createPurchaseOrder({
    type: "sundry",
    supplierCode,
    lines: [{ partId, description: "ZZ glue", quantity: 10, unitCode: "EAC", price: 2.5 }],
  });
  const poLineId = po.lines[0]!.id;
  const grn = yield* client.receiveGoods({
    poNo: po.poNo,
    supplierAdviceNo: "ZZADV-1",
    lines: [{ poLineId, quantity: 10, pallets: [{ quantity: 6 }, { quantity: 4 }] }],
  });
  return { supplierCode, partId, poNo: po.poNo, poLineId, grn, grnLineId: grn.lines[0]!.id };
});

const stockOf = (partId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* numberOf(sql`
      SELECT coalesce(sum(quantity), 0)::float8 AS value FROM pallets WHERE part_id = ${partId}
    `);
  });

layer(TestLive)("supplier returns and invoices", (it) => {
  it.effect("returns goods to the supplier, putting stock and the PO line right", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const returns = yield* RpcTest.makeClient(SupplierReturnRpcs);
      const r = yield* receivedPo;
      expect(yield* stockOf(r.partId)).toBe(10);

      // 7 go back for a credit: off the pallets (free, oldest first), off the line, which
      // stays complete, and a follow-up asks for the credit.
      const made = yield* returns.returnToSupplier({
        grnLineId: r.grnLineId,
        quantity: 7,
        reason: "ZZ wrong colour",
      });
      expect(made).toMatchObject({
        grnNo: r.grn.grnNo,
        poNo: r.poNo,
        quantity: 7,
        retainStock: false,
        expectReplacement: false,
        value: 17.5,
        returnedOn: TODAY,
      });
      expect(yield* stockOf(r.partId)).toBe(3);
      const po = yield* purchasing.getPurchaseOrder({ poNo: r.poNo });
      expect(po.lines[0]).toMatchObject({ receivedQty: 3, status: "complete" });
      expect(po.followUps.find((f) => f.reason === "returned")).toMatchObject({
        quantity: 7,
        action: "ask_for_credit",
      });

      // 1 more for the supplier to send again: the line reopens with 2 to come.
      yield* returns.returnToSupplier({
        grnLineId: r.grnLineId,
        quantity: 1,
        expectReplacement: true,
        reason: "ZZ split tube",
      });
      const reopened = yield* purchasing.getPurchaseOrder({ poNo: r.poNo });
      expect(reopened.lines[0]).toMatchObject({
        receivedQty: 2,
        outstandingQty: 8,
        status: "part_received",
      });
      expect(reopened.status).toBe("open");

      // Kept in stock for a credit: nothing moves.
      yield* returns.returnToSupplier({
        grnLineId: r.grnLineId,
        quantity: 2,
        retainStock: true,
        reason: "ZZ scuffed, kept",
      });
      expect(yield* stockOf(r.partId)).toBe(2);
      expect((yield* purchasing.getPurchaseOrder({ poNo: r.poNo })).lines[0]!.receivedQty).toBe(2);

      // Nothing is left on the receipt line to return.
      const tooMany = yield* returns
        .returnToSupplier({ grnLineId: r.grnLineId, quantity: 1, reason: "ZZ more" })
        .pipe(Effect.exit);
      expect(Exit.isFailure(tooMany)).toBe(true);
      expect(JSON.stringify(tooMany)).toContain("has been returned");

      // The report lists the returns; values are blanked without costs.view.
      const listed = yield* returns.listSupplierReturns({ supplierCode: r.supplierCode });
      expect(listed.map((x) => x.quantity)).toEqual([2, 1, 7]);
      // One return, for its returns note, with the receipt it came in on.
      const [note] = yield* returns.listSupplierReturns({ id: made.id });
      expect(note).toMatchObject({
        id: made.id,
        quantity: 7,
        reason: "ZZ wrong colour",
        supplierAdviceNo: r.grn.supplierAdviceNo,
        receivedOn: r.grn.receivedOn,
      });
      const hidden = yield* returns
        .listSupplierReturns({ grnNo: r.grn.grnNo })
        .pipe(asRoles(["readonly"]));
      expect(hidden.every((x) => x.value === null)).toBe(true);

      // A receipt with returns can no longer be cancelled.
      const cancel = yield* purchasing.cancelGoodsReceipt({ grnNo: r.grn.grnNo }).pipe(Effect.exit);
      expect(JSON.stringify(cancel)).toContain("returned to the supplier");
    }),
  );

  it.effect("refuses to return stock that is no longer on the receipt's pallets", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const returns = yield* RpcTest.makeClient(SupplierReturnRpcs);
      const r = yield* receivedPo;
      // The stock is used elsewhere (emptied by hand here).
      yield* sql`
        UPDATE pallets SET quantity = 0 WHERE source_grn_line_id = ${r.grnLineId}
      `.pipe(Effect.orDie);
      const refused = yield* returns
        .returnToSupplier({ grnLineId: r.grnLineId, quantity: 1, reason: "ZZ" })
        .pipe(Effect.exit);
      expect(JSON.stringify(refused)).toContain("still on its pallets");
      // Nothing was recorded.
      expect(yield* returns.listSupplierReturns({ grnNo: r.grn.grnNo })).toHaveLength(0);
    }),
  );

  it.effect("matches a supplier invoice to receipts, split and with a charge", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
      const returns = yield* RpcTest.makeClient(SupplierReturnRpcs);
      const r = yield* receivedPo;

      const [open] = yield* invoices.listUnallocatedReceipts({ supplierCode: r.supplierCode });
      expect(open).toMatchObject({
        grnLineId: r.grnLineId,
        receivedQty: 10,
        allocatedQty: 0,
        unallocatedQty: 10,
        unitCost: 2.5,
        unallocatedValue: 25,
        supplierAdviceNo: "ZZADV-1",
      });

      // A value off the PO price needs the variance accepted.
      const invoiceNo = `ZZINV-${zz().slice(2)}`;
      const refused = yield* invoices
        .allocatePurchaseInvoice({
          supplierCode: r.supplierCode,
          invoiceNo,
          invoiceDate: TODAY,
          receipts: [{ grnLineId: r.grnLineId, quantity: 4, value: 10.4 }],
        })
        .pipe(Effect.exit);
      expect(JSON.stringify(refused)).toContain("accept the difference");

      // Split: 4 of the 10 now, with a delivery charge.
      const first = yield* invoices.allocatePurchaseInvoice({
        supplierCode: r.supplierCode,
        invoiceNo,
        internalRef: "ZZREF",
        invoiceDate: TODAY,
        receipts: [{ grnLineId: r.grnLineId, quantity: 4, value: 10.4 }],
        charges: [{ description: "ZZ delivery", value: 15 }],
        acceptVariance: true,
      });
      expect(first).toMatchObject({
        invoiceNo,
        status: "entered",
        total: 25.4,
        charges: 15,
        lineCount: 2,
        poNos: [r.poNo],
      });
      expect(first.variance).toBeCloseTo(0.4, 2);
      const left = yield* invoices.listUnallocatedReceipts({ supplierCode: r.supplierCode });
      expect(left[0]).toMatchObject({ allocatedQty: 4, unallocatedQty: 6, unallocatedValue: 15 });

      // The order book shows the invoice, not yet complete.
      const [before] = yield* purchasing.listPurchaseOrderLines({ poNo: r.poNo });
      expect(before).toMatchObject({
        invoices: [{ id: first.id, invoiceNo }],
        invoicedQty: 4,
        invoicedValue: 10.4,
        invoiceComplete: false,
      });

      // Only the unmatched part can be returned out of stock.
      const tooMuch = yield* returns
        .returnToSupplier({ grnLineId: r.grnLineId, quantity: 7, reason: "ZZ" })
        .pipe(Effect.exit);
      expect(JSON.stringify(tooMuch)).toContain("on a supplier invoice");

      // The rest goes on the same invoice number: added to it.
      const second = yield* invoices.allocatePurchaseInvoice({
        supplierCode: r.supplierCode,
        invoiceNo,
        invoiceDate: TODAY,
        receipts: [{ grnLineId: r.grnLineId }],
      });
      expect(second.id).toBe(first.id);
      expect(second.lines.filter((l) => l.grnLineId !== null).map((l) => l.quantity)).toEqual([
        4, 6,
      ]);
      expect(second.internalRef).toBe("ZZREF");
      expect(
        yield* invoices.listUnallocatedReceipts({ supplierCode: r.supplierCode }),
      ).toHaveLength(0);
      const [after] = yield* purchasing.listPurchaseOrderLines({ poNo: r.poNo });
      expect(after).toMatchObject({ invoicedQty: 10, invoiceComplete: true });

      // Nothing is left to match.
      const again = yield* invoices
        .allocatePurchaseInvoice({
          supplierCode: r.supplierCode,
          invoiceNo: `${invoiceNo}B`,
          invoiceDate: TODAY,
          receipts: [{ grnLineId: r.grnLineId }],
        })
        .pipe(Effect.exit);
      expect(JSON.stringify(again)).toContain("already on supplier invoices");

      // As at yesterday the receipt was not even received: nothing to accrue then either.
      const yesterday = businessDate(new Date(Date.now() - 86_400_000));
      expect(
        yield* invoices.listUnallocatedReceipts({
          supplierCode: r.supplierCode,
          asOf: yesterday,
        }),
      ).toHaveLength(0);

      // A matched receipt cannot be cancelled until it is off the invoice.
      const cancel = yield* purchasing.cancelGoodsReceipt({ grnNo: r.grn.grnNo }).pipe(Effect.exit);
      expect(JSON.stringify(cancel)).toContain(`supplier invoice ${invoiceNo}`);

      // Clearing a receipt from the invoice puts it back on the unallocated list.
      const sixLine = second.lines.find((l) => l.quantity === 6)!;
      const cleared = yield* invoices.removePurchaseInvoiceLine({ id: sixLine.id });
      expect(cleared?.lineCount).toBe(2);
      expect(
        (yield* invoices.listUnallocatedReceipts({ supplierCode: r.supplierCode }))[0]
          ?.unallocatedQty,
      ).toBe(6);

      // Found by PO line (PCKt008a) and by number.
      expect(
        (yield* invoices.listPurchaseInvoices({ poLineId: r.poLineId })).map((i) => i.id),
      ).toEqual([first.id]);

      // Posted: it no longer changes.
      const [posted] = yield* invoices.markPurchaseInvoicesPosted({
        ids: [first.id],
        postingRef: "ZZQBO-1",
      });
      expect(posted).toMatchObject({ status: "posted", postingRef: "ZZQBO-1" });
      const locked = yield* invoices
        .removePurchaseInvoiceLine({ id: cleared!.lines[0]!.id })
        .pipe(Effect.exit);
      expect(JSON.stringify(locked)).toContain("posted");
      const twice = yield* invoices
        .markPurchaseInvoicesPosted({ ids: [first.id], postingRef: "" })
        .pipe(Effect.exit);
      expect(Exit.isFailure(twice)).toBe(true);

      // Invoices are values: staff without costs.view may not open them.
      const forbidden = yield* invoices
        .getPurchaseInvoice({ id: first.id })
        .pipe(asRoles(["readonly"]), Effect.exit);
      expect(JSON.stringify(forbidden)).toContain("Forbidden");
    }),
  );

  it.effect("refuses receipts of another supplier and removes an emptied invoice", () =>
    Effect.gen(function* () {
      const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
      const r = yield* receivedPo;
      const other = yield* fixtures.supplier();
      const wrong = yield* invoices
        .allocatePurchaseInvoice({
          supplierCode: other,
          invoiceNo: "ZZX-1",
          invoiceDate: TODAY,
          receipts: [{ grnLineId: r.grnLineId }],
        })
        .pipe(Effect.exit);
      expect(JSON.stringify(wrong)).toContain(`not ${other}`);

      const made = yield* invoices.allocatePurchaseInvoice({
        supplierCode: r.supplierCode,
        invoiceNo: "ZZX-2",
        invoiceDate: TODAY,
        receipts: [{ grnLineId: r.grnLineId }],
      });
      expect(made.total).toBe(25);
      const gone = yield* invoices.removePurchaseInvoiceLine({ id: made.lines[0]!.id });
      expect(gone).toBeNull();
      const missing = yield* invoices.getPurchaseInvoice({ id: made.id }).pipe(Effect.exit);
      expect(Exit.isFailure(missing)).toBe(true);
    }),
  );
});
