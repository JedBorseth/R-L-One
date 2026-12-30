import { expect, layer } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import {
  businessDate,
  FinanceRpcs,
  PurchaseInvoiceRpcs,
  PurchasingRpcs,
  SupplierReturnRpcs,
} from "@rl-one/domain";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { FinanceHandlers } from "../src/finance/handlers.ts";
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
  Layer.mergeAll(
    PurchasingHandlers,
    SupplierReturnHandlers,
    PurchaseInvoiceHandlers,
    FinanceHandlers,
  ),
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

/**
 * Runs `holder` in a transaction, starts `call`, waits until Postgres reports the call blocked
 * on the holder, then commits: the call must see what the holder committed while it waited
 * (as `concurrency.test.ts` does).
 */
const whileLocked = <B, E, R, R2>(
  holder: Effect.Effect<unknown, unknown, R2>,
  call: Effect.Effect<B, E, R>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const holding = yield* Deferred.make<number>();
    const commit = yield* Deferred.make<void>();
    const holderFiber = yield* Effect.gen(function* () {
      yield* holder;
      const pid = yield* numberOf(sql`SELECT pg_backend_pid() AS value`);
      yield* Deferred.succeed(holding, pid);
      yield* Deferred.await(commit);
    }).pipe(sql.withTransaction, Effect.orDie, Effect.forkChild);
    const pid = yield* Deferred.await(holding);
    const callFiber = yield* call.pipe(Effect.result, Effect.forkChild);
    let blocked = false;
    for (let attempt = 0; attempt < 500 && !blocked; attempt++) {
      blocked =
        (yield* numberOf(sql`
          SELECT (SELECT count(*) FROM pg_stat_activity
                  WHERE ${pid} = ANY(pg_blocking_pids(pid)))::int AS value
          FROM pg_sleep(0.02)
        `)) > 0;
    }
    yield* Deferred.succeed(commit, undefined);
    yield* Fiber.join(holderFiber);
    if (!blocked) return yield* Effect.die(new Error("the call never waited for the holder"));
    return yield* Fiber.join(callFiber);
  });

/** What another supplier invoice matching all 10 of the receipt does, under its locks. */
const otherInvoiceTakes = (r: { readonly supplierCode: string; readonly grnLineId: number }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      SELECT 1 FROM goods_receipts
      WHERE grn_no = (SELECT grn_no FROM goods_receipt_lines WHERE id = ${r.grnLineId})
      FOR UPDATE
    `;
    yield* sql`SELECT 1 FROM goods_receipt_lines WHERE id = ${r.grnLineId} FOR UPDATE`;
    const id = yield* numberOf(sql`
      INSERT INTO purchase_invoices (supplier_code, invoice_no, invoice_date, currency_code)
      VALUES (${r.supplierCode}, ${`ZZOTHER-${zz().slice(2)}`}, current_date, 'CAD')
      RETURNING id AS value
    `);
    yield* sql`
      INSERT INTO purchase_invoice_lines (invoice_id, grn_line_id, quantity, value, receipt_value)
      VALUES (${id}, ${r.grnLineId}, 10, 25, 25)
    `;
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

  it.effect("cancels a return recorded by mistake, so its receipt can be cancelled again", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const returns = yield* RpcTest.makeClient(SupplierReturnRpcs);
      const r = yield* receivedPo;
      const line = Effect.map(purchasing.getPurchaseOrder({ poNo: r.poNo }), (po) => po.lines[0]!);
      const back = { grnLineId: r.grnLineId, reason: "ZZ wrong receipt" };

      // For a credit: 7 off two pallets, back on both, and the follow-up is no longer asked for.
      const credit = yield* returns.returnToSupplier({ ...back, quantity: 7 });
      const cancelled = yield* returns.cancelSupplierReturn({
        id: credit.id,
        reason: "ZZ wrong GRN",
      });
      expect(cancelled).toMatchObject({ cancelReason: "ZZ wrong GRN", cancelledByName: "ZZ Test" });
      const sql = yield* SqlClient.SqlClient;
      expect(
        yield* sql`
          SELECT quantity::float8 AS quantity, closed_at IS NULL AS open FROM pallets
          WHERE source_grn_line_id = ${r.grnLineId} ORDER BY id
        `,
      ).toEqual([
        { quantity: 6, open: true },
        { quantity: 4, open: true },
      ]);
      expect(yield* line).toMatchObject({ receivedQty: 10, status: "complete" });
      const { followUps } = yield* purchasing.getPurchaseOrder({ poNo: r.poNo });
      expect(followUps[0]).toMatchObject({ reason: "returned" });
      expect(followUps[0]!.clearedAt).not.toBeNull();

      // To be sent again: refused once the replacement is in, until that receipt is cancelled.
      const replace = yield* returns.returnToSupplier({
        ...back,
        quantity: 10,
        expectReplacement: true,
      });
      expect(yield* line).toMatchObject({ receivedQty: 0, status: "open" });
      const second = yield* purchasing.receiveGoods({
        poNo: r.poNo,
        lines: [{ poLineId: r.poLineId, quantity: 10 }],
      });
      const cancelReplace = returns.cancelSupplierReturn({ id: replace.id, reason: "ZZ" });
      expect((yield* cancelReplace.pipe(Effect.flip)).message).toContain(
        `received again on GRN ${second.grnNo}`,
      );
      yield* purchasing.cancelGoodsReceipt({ grnNo: second.grnNo });
      yield* cancelReplace;
      expect(yield* line).toMatchObject({ receivedQty: 10, status: "complete" });

      // With no live return left, the receipt itself can be cancelled.
      yield* purchasing.cancelGoodsReceipt({ grnNo: r.grn.grnNo });
      expect(yield* stockOf(r.partId)).toBe(0);
    }),
  );

  it.effect("keeps a return the supplier has credited", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const returns = yield* RpcTest.makeClient(SupplierReturnRpcs);
      const r = yield* receivedPo;
      const ret = yield* returns.returnToSupplier({
        grnLineId: r.grnLineId,
        quantity: 2,
        reason: "ZZ",
      });
      const { followUps } = yield* purchasing.getPurchaseOrder({ poNo: r.poNo });
      yield* purchasing.clearPurchaseFollowUp({ id: followUps[0]!.id, note: "ZZ credit 77" });
      const refused = yield* returns
        .cancelSupplierReturn({ id: ret.id, reason: "ZZ" })
        .pipe(Effect.flip);
      expect(refused.message).toContain("ZZ credit 77");
      expect(yield* stockOf(r.partId)).toBe(8);
    }),
  );

  it.effect("matches a supplier invoice to receipts, split and with a charge", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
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

      const backwards = yield* invoices
        .allocatePurchaseInvoice({
          supplierCode: r.supplierCode,
          invoiceNo,
          invoiceDate: TODAY,
          dueDate: "2020-01-01" as IsoDate,
          receipts: [{ grnLineId: r.grnLineId }],
        })
        .pipe(Effect.exit);
      expect(JSON.stringify(backwards)).toContain("due date is before the invoice date");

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
      // The accounting file: receipts first, then the charge, each with the invoice's total.
      const exported = yield* invoices.exportPurchaseInvoiceLines({
        supplierCode: r.supplierCode,
        status: "entered",
      });
      expect(exported).toMatchObject([
        {
          invoiceNo,
          lineNo: 1,
          isCharge: false,
          poNo: r.poNo,
          supplierAdviceNo: "ZZADV-1",
          quantity: 4,
          receiptValue: 10,
          value: 10.4,
          invoiceTotal: 25.4,
        },
        { invoiceNo, lineNo: 2, isCharge: true, poNo: null, value: 15, invoiceTotal: 25.4 },
      ]);
      expect(
        yield* invoices.exportPurchaseInvoiceLines({
          supplierCode: r.supplierCode,
          status: "posted",
        }),
      ).toEqual([]);

      const left = yield* invoices.listUnallocatedReceipts({ supplierCode: r.supplierCode });
      expect(left[0]).toMatchObject({ allocatedQty: 4, unallocatedQty: 6, unallocatedValue: 15 });

      // Billed 40 cents over the PO price, and a delivery charge no PO covers.
      const differences = yield* invoices.listPurchaseVariances({ supplierCode: r.supplierCode });
      expect(
        differences.map((d) => [d.kind, d.poNo, d.poValue, d.invoicedValue, d.homeDifference]),
      ).toEqual([
        ["price", r.poNo, 10, 10.4, 0.4],
        ["charge", null, 0, 15, 15],
      ]);

      // The order book shows the invoice, not yet complete.
      const [before] = yield* purchasing.listPurchaseOrderLines({ poNo: r.poNo });
      expect(before).toMatchObject({
        invoices: [{ id: first.id, invoiceNo }],
        invoicedQty: 4,
        invoicedValue: 10.4,
        invoiceComplete: false,
      });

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
      // The rest came at the PO price: nothing more to report.
      expect(yield* invoices.listPurchaseVariances({ supplierCode: r.supplierCode })).toHaveLength(
        2,
      );
      expect(
        yield* invoices.listUnallocatedReceipts({ supplierCode: r.supplierCode }),
      ).toHaveLength(0);
      const [after] = yield* purchasing.listPurchaseOrderLines({ poNo: r.poNo });
      expect(after).toMatchObject({ invoicedQty: 10, invoiceComplete: true });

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

      // Posted by mistake: undone, it changes again and keeps why.
      const [undone] = yield* invoices.undoPurchaseInvoicesPosted({
        ids: [first.id],
        reason: "ZZ not in QuickBooks",
      });
      expect(undone).toMatchObject({
        status: "entered",
        postedAt: null,
        postingRef: "",
        unpostedReason: "ZZ not in QuickBooks",
        unpostedByName: "ZZ Test",
      });
      const notPosted = yield* invoices
        .undoPurchaseInvoicesPosted({ ids: [first.id], reason: "ZZ" })
        .pipe(Effect.exit);
      expect(JSON.stringify(notPosted)).toContain("not posted");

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

  it.effect("bills a receipt once when two invoices are matched to it at the same time", () =>
    Effect.gen(function* () {
      const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
      const r = yield* receivedPo;
      const result = yield* whileLocked(
        otherInvoiceTakes(r),
        invoices.allocatePurchaseInvoice({
          supplierCode: r.supplierCode,
          invoiceNo: `ZZINV-${zz().slice(2)}`,
          invoiceDate: TODAY,
          receipts: [{ grnLineId: r.grnLineId }],
        }),
      );
      expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "InvalidState" } });
      expect(JSON.stringify(result)).toContain("already on supplier invoices");
    }),
  );

  it.effect("asks for the credit of goods invoiced while their return was being saved", () =>
    Effect.gen(function* () {
      const returns = yield* RpcTest.makeClient(SupplierReturnRpcs);
      const r = yield* receivedPo;
      const result = yield* whileLocked(
        otherInvoiceTakes(r),
        returns.returnToSupplier({ grnLineId: r.grnLineId, quantity: 5, reason: "ZZ crossed" }),
      );
      expect(result).toMatchObject({ _tag: "Success", success: { billedQuantity: 5 } });
      expect(yield* stockOf(r.partId)).toBe(5);
    }),
  );

  it.effect("returns goods the supplier billed, and credits them at what it billed", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const returns = yield* RpcTest.makeClient(SupplierReturnRpcs);
      const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
      const r = yield* receivedPo;
      // 7 of the 10 are billed, on two invoices at two prices; 3 are not billed.
      const bill = (quantity: number, value: number) =>
        invoices.allocatePurchaseInvoice({
          supplierCode: r.supplierCode,
          invoiceNo: `ZZINV-${zz().slice(2)}`,
          invoiceDate: TODAY,
          receipts: [{ grnLineId: r.grnLineId, quantity, value, nominal: "ZZ-5000" }],
          acceptVariance: true,
        });
      const first = yield* bill(4, 12);
      const second = yield* bill(3, 6);

      // Goods not billed go first: 3 of these 5, so 2 of the last invoice's 3 are credited.
      const ret = yield* returns.returnToSupplier({
        grnLineId: r.grnLineId,
        quantity: 5,
        expectReplacement: true,
        reason: "ZZ wet",
      });
      expect(ret).toMatchObject({
        billedQuantity: 2,
        billedOn: [{ invoiceId: second.id, quantity: 2, value: 4, nominal: "ZZ-5000" }],
      });
      // Asked for although a replacement comes: that is billed on its own.
      const open = (yield* purchasing.listPurchaseFollowUps({ poNo: r.poNo, openOnly: true })).find(
        (f) => f.id === ret.creditFollowUpId,
      );
      expect(open).toMatchObject({ reason: "returned", quantity: 2, creditValue: 4 });
      // The next return goes on from there, over both invoices.
      const next = yield* returns.returnToSupplier({
        grnLineId: r.grnLineId,
        quantity: 3,
        reason: "ZZ wet too",
      });
      expect(next.billedOn.map((b) => [b.invoiceId, b.quantity, b.value])).toEqual([
        [second.id, 1, 2],
        [first.id, 2, 6],
      ]);
      const hidden = yield* returns
        .listSupplierReturns({ grnNo: r.grn.grnNo })
        .pipe(asRoles(["production"]));
      expect(hidden.flatMap((x) => x.billedOn.map((b) => b.value))).toEqual([null, null, null]);

      const credit = yield* invoices.recordSupplierCredit({
        supplierCode: r.supplierCode,
        creditNo: `ZZCN-${zz().slice(2)}`,
        creditDate: TODAY,
        creditedInvoiceId: second.id,
        lines: [{ description: "ZZ wet", value: 4, followUpId: ret.creditFollowUpId! }],
      });
      expect(credit.total).toBe(-4);
      const [credited] = yield* returns.listSupplierReturns({ id: ret.id });
      expect(credited).toMatchObject({ billedQuantity: 2, creditFollowUpId: null });
      // The credit is on the books, so the return stands.
      const undone = yield* returns
        .cancelSupplierReturn({ id: ret.id, reason: "ZZ" })
        .pipe(Effect.flip);
      expect(undone._tag).toBe("InvalidState");
    }),
  );

  it.effect("says which supplier invoices changed after accounting had them", () =>
    Effect.gen(function* () {
      const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const r = yield* receivedPo;
      const bill = yield* invoices.allocatePurchaseInvoice({
        supplierCode: r.supplierCode,
        invoiceNo: `ZZINV-${zz().slice(2)}`,
        invoiceDate: TODAY,
        receipts: [{ grnLineId: r.grnLineId, quantity: 4 }],
        charges: [{ description: "ZZ freight", value: 15 }],
      });
      const { supplierCode } = r;
      const state = Effect.gen(function* () {
        const [found] = yield* invoices.listPurchaseInvoices({ supplierCode });
        const totals = yield* invoices.getSupplierPostingTotals({ supplierCode });
        const listed = yield* invoices.listPurchaseInvoices({
          supplierCode,
          changedSinceExport: true,
        });
        const [file] = (yield* finance.listAccountingExports({ limit: 200 })).filter(
          (f) =>
            f.changed.some((d) => d.id === bill.id && f.kind === "supplier_invoices") ||
            f.removed.some((d) => d.includes(supplierCode)),
        );
        return {
          changed: found?.changedSinceExport,
          exception: totals.exceptions.some((e) => e.problem === "changed_since_export"),
          listed: listed.length,
          file: file && [file.changed.length, file.removed],
        };
      });
      const unchanged = { changed: false, exception: false, listed: 0, file: undefined };
      yield* invoices.updatePurchaseInvoice({ id: bill.id, internalRef: "ZZ-1" });
      expect(yield* state).toEqual(unchanged);
      yield* invoices.markPurchaseInvoicesExported({ ids: [bill.id] });
      // Saved with nothing accounting keys changed.
      yield* invoices.updatePurchaseInvoice({ id: bill.id, notes: "ZZ called them" });
      expect(yield* state).toEqual(unchanged);

      const changed = { changed: true, exception: true, listed: 1, file: [1, []] };
      yield* invoices.updatePurchaseInvoice({
        id: bill.id,
        lines: [{ id: bill.lines[0]!.id, nominal: "ZZ-5999" }],
      });
      expect(yield* state).toEqual(changed);
      // Another file doesn't correct QuickBooks.
      yield* invoices.markPurchaseInvoicesExported({ ids: [bill.id] });
      expect(yield* state).toEqual(changed);
      yield* invoices.markPurchaseInvoicesExported({ ids: [bill.id], corrected: true });
      expect(yield* state).toEqual(unchanged);

      // Taken off RL One altogether, the files still name it.
      for (const line of bill.lines) yield* invoices.removePurchaseInvoiceLine({ id: line.id });
      expect(yield* state).toEqual({
        changed: undefined,
        exception: false,
        listed: 0,
        file: [0, [`${bill.invoiceNo} (${supplierCode})`]],
      });
    }),
  );

  it.effect("matches nothing to a receipt cancelled while the invoice was being saved", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
      const r = yield* receivedPo;
      const result = yield* whileLocked(
        // Cancelling locks the receipt first, as matching now does.
        sql`SELECT 1 FROM goods_receipts WHERE grn_no = ${r.grn.grnNo} FOR UPDATE`.pipe(
          Effect.andThen(
            sql`UPDATE goods_receipts SET cancelled_at = now() WHERE grn_no = ${r.grn.grnNo}`,
          ),
        ),
        invoices.allocatePurchaseInvoice({
          supplierCode: r.supplierCode,
          invoiceNo: `ZZINV-${zz().slice(2)}`,
          invoiceDate: TODAY,
          receipts: [{ grnLineId: r.grnLineId }],
        }),
      );
      expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "InvalidState" } });
      expect(JSON.stringify(result)).toContain("is cancelled");
    }),
  );

  it.effect("finds an invoice keyed again in another case, and refuses its charge twice", () =>
    Effect.gen(function* () {
      const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
      const r = yield* receivedPo;
      const invoiceNo = `ZZinv-${zz().slice(2)}`;
      const first = yield* invoices.allocatePurchaseInvoice({
        supplierCode: r.supplierCode,
        invoiceNo,
        invoiceDate: TODAY,
        receipts: [{ grnLineId: r.grnLineId, quantity: 4 }],
        charges: [{ description: "ZZ Delivery", value: 350 }],
      });
      // The same invoice keyed in again, in capitals and with a space: the same invoice, and
      // its delivery charge is not billed a second time.
      const again = yield* invoices
        .allocatePurchaseInvoice({
          supplierCode: r.supplierCode,
          invoiceNo: ` ${invoiceNo.toUpperCase()} `,
          invoiceDate: TODAY,
          receipts: [],
          charges: [{ description: "zz delivery ", value: 350 }],
        })
        .pipe(Effect.flip);
      expect(again._tag).toBe("ValidationFailed");
      expect(JSON.stringify(again)).toContain("entered before");
      // Another charge, and the rest of the receipt, go on the existing invoice.
      const added = yield* invoices.allocatePurchaseInvoice({
        supplierCode: r.supplierCode,
        invoiceNo: invoiceNo.toUpperCase(),
        invoiceDate: TODAY,
        receipts: [{ grnLineId: r.grnLineId }],
        charges: [{ description: "ZZ fuel surcharge", value: 20 }],
      });
      expect(added.id).toBe(first.id);
      expect(added.invoiceNo).toBe(invoiceNo);
      expect(added).toMatchObject({ charges: 370, total: 395 });
    }),
  );

  it.effect("starts a line on the supplier's account and a bill's due date from its terms", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
      const r = yield* receivedPo;
      yield* sql`
        UPDATE suppliers SET default_nominal = 'ZZ5000', payment_terms = 'Net 30'
        WHERE code = ${r.supplierCode}
      `;
      const [open] = yield* invoices.listUnallocatedReceipts({ supplierCode: r.supplierCode });
      expect(open!.nominal).toBe("ZZ5000");

      const bill = {
        supplierCode: r.supplierCode,
        invoiceDate: "2026-01-15" as IsoDate,
        receipts: [{ grnLineId: r.grnLineId, quantity: 4 }],
      };
      const made = yield* invoices.allocatePurchaseInvoice({
        ...bill,
        invoiceNo: zz("SI"),
        charges: [
          { description: "ZZ freight", value: 15, nominal: "ZZ5400" },
          { description: "ZZ other", value: 1 },
        ],
      });
      expect(made.dueDate).toBe("2026-02-14");
      // A charge that names no account has none: the supplier's is for its goods.
      expect(made.lines.map((l) => l.nominal)).toEqual(["ZZ5000", "ZZ5400", ""]);

      // The PO line's own account comes before the supplier's; a due date given is kept.
      yield* sql`
        UPDATE purchase_order_lines SET expense_nominal = 'ZZ5100' WHERE id = ${r.poLineId}
      `;
      const second = yield* invoices.allocatePurchaseInvoice({
        ...bill,
        invoiceNo: zz("SI"),
        dueDate: null,
      });
      expect(second).toMatchObject({ dueDate: null, lines: [{ nominal: "ZZ5100" }] });

      // What is due by a day, with its total, and how many have no due date.
      const due = { supplierCode: r.supplierCode, dueBy: "2026-02-14" as IsoDate };
      expect((yield* invoices.listPurchaseInvoices(due)).map((i) => i.id)).toEqual([made.id]);
      expect(yield* invoices.purchaseInvoiceTotals(due)).toEqual({
        totals: [{ currencyCode: made.currencyCode, count: 1, total: 26, homeTotal: 26 }],
        undated: 1,
      });
      expect(
        yield* invoices.purchaseInvoiceTotals({ ...due, dueBy: "2026-02-13" as IsoDate }),
      ).toEqual({ totals: [], undated: 1 });
      expect(yield* invoices.purchaseInvoiceTotals({ supplierCode: r.supplierCode })).toEqual({
        totals: [{ currencyCode: made.currencyCode, count: 2, total: 36, homeTotal: 36 }],
        undated: 0,
      });

      // Two posted together, and the file of just those.
      const posted = yield* invoices.markPurchaseInvoicesPosted({
        ids: [made.id, second.id],
        postingRef: "ZZBATCH",
      });
      expect(posted.map((i) => i.status)).toEqual(["posted", "posted"]);
      const file = yield* invoices.exportPurchaseInvoiceLines({ ids: [second.id] });
      expect(file.map((l) => [l.invoiceNo, l.nominal])).toEqual([[second.invoiceNo, "ZZ5100"]]);
    }),
  );

  it.effect("corrects an entered invoice, keeps what it was, and refuses a posted one", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
      const r = yield* receivedPo;
      const enter = (quantity: number) =>
        invoices.allocatePurchaseInvoice({
          supplierCode: r.supplierCode,
          invoiceNo: zz("SI"),
          internalRef: "ZZREF",
          invoiceDate: "2026-01-15" as IsoDate,
          dueDate: "2026-02-14" as IsoDate,
          receipts: [{ grnLineId: r.grnLineId, quantity }],
        });
      const [bill, other] = [yield* enter(4), yield* enter(1)];

      const invoiceNo = zz("SI");
      // Accounts may correct the details, though it may not match receipts.
      const fixed = yield* invoices
        .updatePurchaseInvoice({
          id: bill.id,
          invoiceNo: ` ${invoiceNo} `,
          invoiceDate: "2026-01-20" as IsoDate,
          dueDate: null,
          lines: [{ id: bill.lines[0]!.id, nominal: "ZZ5100" }],
        })
        .pipe(asRoles(["accounts"]));
      expect(fixed).toMatchObject({
        invoiceNo,
        internalRef: "ZZREF",
        invoiceDate: "2026-01-20",
        dueDate: null,
        total: bill.total,
        lines: [{ nominal: "ZZ5100" }],
      });
      const [kept] = yield* sql`
        SELECT changes->'invoice_no' AS "invoiceNo", changes->'due_date' AS "dueDate"
        FROM change_history
        WHERE table_name = 'purchase_invoices' AND record_id = ${String(bill.id)}
          AND action = 'update'
        ORDER BY id DESC LIMIT 1
      `;
      expect(kept).toEqual({
        invoiceNo: [bill.invoiceNo, invoiceNo],
        dueDate: ["2026-02-14", null],
      });

      const refuse = (change: object) =>
        invoices.updatePurchaseInvoice({ id: bill.id, ...change }).pipe(Effect.flip);
      expect((yield* refuse({ invoiceNo: other.invoiceNo.toLowerCase() })).message).toContain(
        "already has the number",
      );
      expect(yield* refuse({ invoiceNo: " " })).toMatchObject({ _tag: "ValidationFailed" });
      expect((yield* refuse({ dueDate: "2026-01-19" })).message).toContain("before the invoice");
      // Another invoice's line, and nothing else in the same save is kept.
      expect(
        yield* refuse({ notes: "ZZ lost", lines: [{ id: other.lines[0]!.id, nominal: "X" }] }),
      ).toMatchObject({ _tag: "ValidationFailed" });
      expect((yield* invoices.getPurchaseInvoice({ id: bill.id })).notes).toBe("");
      const sales = yield* invoices
        .updatePurchaseInvoice({ id: bill.id, notes: "ZZ" })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(sales._tag).toBe("Forbidden");

      yield* invoices.markPurchaseInvoicesPosted({ ids: [bill.id], postingRef: "ZZ" });
      expect(yield* refuse({ notes: "ZZ" })).toMatchObject({ _tag: "InvalidState" });
    }),
  );
});
