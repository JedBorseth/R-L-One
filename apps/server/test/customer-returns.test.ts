import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { CustomerReturnHandlers } from "../src/despatch/returnHandlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/** Customer returns against a despatch (docs/quote-to-invoice-gaps.md 5.10). */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const LineState = Schema.Struct({
  status: Schema.String,
  despatchedQty: Schema.Number,
  orderStatus: Schema.String,
});
const decodeLineState = Schema.decodeUnknownEffect(Schema.Array(LineState));
const decodeValues = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Number })),
);

/**
 * An order of one line for 400 boxes at 2.50, made from stock costing 1.25 a box, despatched
 * in full: the order is complete and its invoice pending.
 */
const despatched = Effect.gen(function* () {
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
  const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
  const { specVersionId } = yield* fixtures.spec(customerCode);
  const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
  const orderNo = yield* (yield* Sequences).next("sales_order");
  yield* sql`INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customerCode})`;
  const [line] = yield* sql`
    INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
    VALUES (${orderNo}, 1, ${partId}, 'sales_only', 400, 2.5, '2026-12-01')
    RETURNING id
  `.pipe(Effect.flatMap(decodeIds));
  yield* (yield* StockLedger).receive({
    type: "production_receipt",
    partId,
    quantity: 400,
    unitCost: 1.25,
    reference: "ZZ test stock",
  });
  const despatch = yield* rpc.createDespatch({
    customerCode,
    lines: [{ salesOrderLineId: line!.id, quantity: 400 }],
  });
  return {
    customerCode,
    partId,
    orderNo,
    salesOrderLineId: line!.id,
    despatchNo: despatch.despatchNo,
    despatchLineId: despatch.lines[0]!.id,
    invoiceNo: despatch.invoiceNo!,
  };
}).pipe(Effect.orDie);

const lineState = (salesOrderLineId: number) =>
  Effect.gen(function* () {
    const [row] = yield* sql`
      SELECT l.status, l.despatched_qty::float8 AS "despatchedQty", so.status AS "orderStatus"
      FROM sales_order_lines l JOIN sales_orders so ON so.order_no = l.order_no
      WHERE l.id = ${salesOrderLineId}
    `.pipe(Effect.flatMap(decodeLineState), Effect.orDie);
    return row!;
  });

const stockOf = (partId: number) =>
  Effect.gen(function* () {
    const [row] = yield* sql`
      SELECT coalesce(sum(quantity), 0)::float8 AS value FROM pallets WHERE part_id = ${partId}
    `.pipe(Effect.flatMap(decodeValues), Effect.orDie);
    return row!.value;
  });

const TestLive = testLayer(
  Layer.mergeAll(DespatchHandlers, InvoiceHandlers, CustomerReturnHandlers),
);

layer(TestLive)("customer returns", (it) => {
  it("restocks goods on a new pallet at the despatched cost, leaving the order as it was", function* () {
    const d = yield* despatched;
    expect(yield* stockOf(d.partId)).toBe(0);

    const ret = yield* rpc.recordCustomerReturn({
      despatchNo: d.despatchNo,
      reason: "damaged",
      notes: "ZZ crushed corners",
      lines: [{ despatchLineId: d.despatchLineId, quantity: 50, disposition: "restock" }],
    });
    expect(ret).toMatchObject({
      despatchNo: d.despatchNo,
      invoiceNo: d.invoiceNo,
      customerCode: d.customerCode,
      reason: "damaged",
      notes: "ZZ crushed corners",
      locationCode: "WHSE",
      reopenLines: false,
      creditNoteNo: null,
      totalQuantity: 50,
      scrappedValue: 0,
    });
    const [line] = ret.lines;
    expect(line).toMatchObject({
      orderNo: d.orderNo,
      quantity: 50,
      disposition: "restock",
      unitCost: 1.25,
      value: 62.5,
    });
    expect(line!.palletId).not.toBeNull();
    expect(yield* stockOf(d.partId)).toBe(50);

    // The pallet came back on a movement of its own, free of any job, where it was put.
    const [movement] = yield* sql`
        SELECT m.type, p.location_code AS location, p.unit_cost::float8 AS cost,
               p.works_order_no AS wo
        FROM stock_movements m JOIN pallets p ON p.id = m.pallet_id
        WHERE m.pallet_id = ${line!.palletId}
      `;
    expect(movement).toMatchObject({
      type: "customer_return",
      location: "WHSE",
      cost: 1.25,
      wo: null,
    });

    // The order line stays shipped.
    expect(yield* lineState(d.salesOrderLineId)).toEqual({
      status: "complete",
      despatchedQty: 400,
      orderStatus: "complete",
    });

    // Never more than was despatched, over several returns.
    yield* rpc
      .recordCustomerReturn({
        despatchNo: d.despatchNo,
        reason: "other",
        lines: [{ despatchLineId: d.despatchLineId, quantity: 351, disposition: "scrap" }],
      })
      .pipe(refusedAs("InvalidState"));

    // Nor a day it can't have come back on, or a quantity that rounds to nothing.
    const scrapped = { despatchLineId: d.despatchLineId, disposition: "scrap" } as const;
    for (const [returnedOn, quantity, message] of [
      ["2020-01-02", 1, "can't have come back before that"],
      ["2099-01-02", 1, "can't be in the future"],
      [undefined, 0.001, "at least 0.01"],
    ] as const) {
      yield* rpc
        .recordCustomerReturn({
          despatchNo: d.despatchNo,
          reason: "other",
          ...(returnedOn ? { returnedOn: returnedOn as IsoDate } : {}),
          lines: [{ ...scrapped, quantity }],
        })
        .pipe(refusedAs("ValidationFailed", message));
    }

    // The order line has shipped: it is named by its order, not by an internal number.
    yield* rpc
      .createDespatch({
        customerCode: d.customerCode,
        lines: [{ salesOrderLineId: d.salesOrderLineId, quantity: 1 }],
      })
      .pipe(
        refusedAs("ValidationFailed", {
          message: `Order line ${d.orderNo}/1 has already been shipped`,
        }),
      );

    // Listed against the despatch, the order and the customer.
    const byDespatch = yield* rpc.listCustomerReturns({ despatchNo: d.despatchNo });
    expect(byDespatch.map((r) => r.returnNo)).toEqual([ret.returnNo]);
    const byOrder = yield* rpc.listCustomerReturns({ orderNo: d.orderNo });
    expect(byOrder.map((r) => r.returnNo)).toEqual([ret.returnNo]);
    expect(
      (yield* rpc.listCustomerReturns({ customerCode: d.customerCode, credited: false })).length,
    ).toBe(1);

    // A despatch goods came back on is not cancelled: it is credited.
    yield* rpc
      .cancelDespatch({ despatchNo: d.despatchNo, reason: "ZZ" })
      .pipe(refusedAs("InvalidState"));
  });

  it("scraps goods as a loss, with no stock, and can reopen the line to ship again", function* () {
    const d = yield* despatched;
    const ret = yield* rpc.recordCustomerReturn({
      despatchNo: d.despatchNo,
      reason: "quality",
      reopenLines: true,
      lines: [{ despatchLineId: d.despatchLineId, quantity: 100, disposition: "scrap" }],
    });
    expect(ret).toMatchObject({ locationCode: null, reopenLines: true, scrappedValue: 125 });
    expect(ret.lines[0]).toMatchObject({ disposition: "scrap", palletId: null, value: 125 });
    expect(yield* stockOf(d.partId)).toBe(0);
    // 100 are to ship again: the line and the order are open.
    expect(yield* lineState(d.salesOrderLineId)).toEqual({
      status: "open",
      despatchedQty: 300,
      orderStatus: "open",
    });

    // Shipping the 100 again closes it.
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId: d.partId,
      quantity: 100,
      unitCost: 1.25,
      reference: "ZZ remake",
    });
    const again = yield* rpc.createDespatch({
      customerCode: d.customerCode,
      lines: [{ salesOrderLineId: d.salesOrderLineId, quantity: 100 }],
    });
    expect(yield* lineState(d.salesOrderLineId)).toMatchObject({
      status: "complete",
      despatchedQty: 400,
    });
    // Cancelling the second despatch keeps the return: the line owes the 100 again.
    yield* rpc.cancelDespatch({ despatchNo: again.despatchNo, reason: "ZZ wrong truck" });
    expect(yield* lineState(d.salesOrderLineId)).toEqual({
      status: "open",
      despatchedQty: 300,
      orderStatus: "open",
    });

    // A location means nothing when nothing goes back into stock.
    yield* rpc
      .recordCustomerReturn({
        despatchNo: d.despatchNo,
        reason: "quality",
        locationCode: "WHSE",
        lines: [{ despatchLineId: d.despatchLineId, quantity: 1, disposition: "scrap" }],
      })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("settles returns taken off a pending invoice, until it bills them again", function* () {
    const d = yield* despatched;
    const goods = Effect.map(
      rpc.getInvoice({ invoiceNo: d.invoiceNo }),
      (i) => i.lines.find((l) => l.despatchLineId === d.despatchLineId)!,
    );
    const back = (quantity: number) =>
      rpc
        .recordCustomerReturn({
          despatchNo: d.despatchNo,
          reason: "damaged",
          lines: [{ despatchLineId: d.despatchLineId, quantity, disposition: "restock" }],
        })
        .pipe(Effect.map((r) => r.returnNo));
    const bill = (quantity: number) =>
      Effect.flatMap(goods, (line) =>
        rpc.updatePendingInvoice({
          invoiceNo: d.invoiceNo,
          lines: [{ invoiceLineId: line.id, quantity }],
          quantityReason: "ZZ",
        }),
      );
    const toCredit = Effect.map(
      rpc.listCustomerReturns({ despatchNo: d.despatchNo, credited: false }),
      (rows) => rows.map((r) => r.returnNo).sort((x, y) => x - y),
    );
    expect(yield* goods).toMatchObject({
      quantity: 400,
      raisedQuantity: 400,
      keptQuantity: null,
    });

    // Lowered for something else first: that is not the goods that come back later.
    yield* bill(390);
    const first = yield* back(40);
    const second = yield* back(10);
    expect(yield* goods).toMatchObject({ raisedQuantity: 400, keptQuantity: 340 });

    // Only a return whose goods are all off is settled, the oldest first.
    yield* bill(360);
    expect(yield* toCredit).toEqual([first, second]);
    yield* bill(345);
    expect(yield* toCredit).toEqual([second]);
    expect((yield* rpc.getCustomerReturn({ returnNo: first })).noCredit).toMatchObject({
      reason: `Taken off invoice ${d.invoiceNo} before issue`,
      takenOffInvoiceNo: d.invoiceNo,
    });
    yield* bill(340);
    expect(yield* toCredit).toEqual([]);

    // One recorded after that comes off what the invoice bills now.
    const third = yield* back(5);
    expect((yield* goods).keptQuantity).toBe(335);
    yield* bill(335);
    expect(yield* toCredit).toEqual([]);

    // Billed again: they wait for a credit again.
    yield* bill(350);
    expect(yield* toCredit).toEqual([second, third]);

    // Once issued, one still off it can't be credited as well, and one billed can.
    yield* rpc.issueInvoices({ invoiceNos: [d.invoiceNo] });
    yield* rpc.creditCustomerReturn({ returnNo: first }).pipe(refusedAs("InvalidState"));
    yield* rpc.creditCustomerReturn({ returnNo: second });
    expect(yield* toCredit).toEqual([third]);
  });

  it("raises a credit note from the return, once the invoice is issued", function* () {
    const d = yield* despatched;
    const ret = yield* rpc.recordCustomerReturn({
      despatchNo: d.despatchNo,
      reason: "wrong_item",
      lines: [{ despatchLineId: d.despatchLineId, quantity: 40, disposition: "restock" }],
    });

    yield* rpc.creditCustomerReturn({ returnNo: ret.returnNo }).pipe(refusedAs("InvalidState"));

    yield* rpc.issueInvoices({ invoiceNos: [d.invoiceNo] });
    const credited = yield* rpc.creditCustomerReturn({ returnNo: ret.returnNo });
    expect(credited.creditNoteNo).not.toBeNull();
    expect(credited.creditNoteStatus).toBe("pending");
    const note = yield* rpc.getInvoice({ invoiceNo: credited.creditNoteNo! });
    // 40 at 2.50 plus 13% tax, credited without taking the goods back a second time.
    expect(note).toMatchObject({
      type: "credit_note",
      creditedInvoiceNo: d.invoiceNo,
      goodsBack: "on_return",
      goodsTotal: 100,
      taxTotal: 13,
      creditRef: `Return ${ret.returnNo}`,
    });
    expect(note.narrative).toContain("Wrong item sent");
    expect(yield* stockOf(d.partId)).toBe(40);

    // Once only, and found from the credit note.
    yield* rpc.creditCustomerReturn({ returnNo: ret.returnNo }).pipe(refusedAs("InvalidState"));
    const byCredit = yield* rpc.listCustomerReturns({ creditNoteNo: note.invoiceNo });
    expect(byCredit.map((r) => r.returnNo)).toEqual([ret.returnNo]);
  });

  it("links an existing credit note, but not one that took the goods back itself", function* () {
    const d = yield* despatched;
    yield* rpc.issueInvoices({ invoiceNos: [d.invoiceNo] });
    const invoice = yield* rpc.getInvoice({ invoiceNo: d.invoiceNo });
    const lineId = invoice.lines.find((l) => l.partId === d.partId)!.id;

    const restocking = yield* rpc.createCreditNote({
      invoiceNo: d.invoiceNo,
      narrative: "ZZ goods back",
      goodsBack: "restocked",
      lines: [{ invoiceLineId: lineId, quantity: 5 }],
    });
    const ret = yield* rpc.recordCustomerReturn({
      despatchNo: d.despatchNo,
      reason: "over_delivered",
      lines: [{ despatchLineId: d.despatchLineId, quantity: 10, disposition: "restock" }],
    });
    yield* rpc
      .linkCustomerReturnCredit({ returnNo: ret.returnNo, creditNoteNo: restocking.invoiceNo })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .linkCustomerReturnCredit({ returnNo: ret.returnNo, creditNoteNo: d.invoiceNo })
      .pipe(refusedAs("ValidationFailed"));

    const plain = yield* rpc.createCreditNote({
      invoiceNo: d.invoiceNo,
      narrative: "ZZ over-delivery",
      goodsBack: "not_returned",
      lines: [{ invoiceLineId: lineId, quantity: 10 }],
    });
    const linked = yield* rpc.linkCustomerReturnCredit({
      returnNo: ret.returnNo,
      creditNoteNo: plain.invoiceNo,
    });
    expect(linked.creditNoteNo).toBe(plain.invoiceNo);
    const unlinked = yield* rpc.linkCustomerReturnCredit({
      returnNo: ret.returnNo,
      creditNoteNo: null,
    });
    expect(unlinked.creditNoteNo).toBeNull();

    // Another customer's credit note is not this return's.
    const other = yield* despatched;
    yield* rpc.issueInvoices({ invoiceNos: [other.invoiceNo] });
    const otherInvoice = yield* rpc.getInvoice({ invoiceNo: other.invoiceNo });
    const otherCredit = yield* rpc.createCreditNote({
      invoiceNo: other.invoiceNo,
      narrative: "ZZ other",
      goodsBack: "not_returned",
      lines: [{ invoiceLineId: otherInvoice.lines[0]!.id, quantity: 1 }],
    });
    yield* rpc
      .linkCustomerReturnCredit({ returnNo: ret.returnNo, creditNoteNo: otherCredit.invoiceNo })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("cancels a return recorded by mistake, putting stock, order and BOL back", function* () {
    const d = yield* despatched;
    const wrong = yield* rpc.recordCustomerReturn({
      despatchNo: d.despatchNo,
      reason: "damaged",
      reopenLines: true,
      lines: [{ despatchLineId: d.despatchLineId, quantity: 400, disposition: "restock" }],
    });
    expect(yield* lineState(d.salesOrderLineId)).toMatchObject({ status: "open" });

    const cancelled = yield* rpc.cancelCustomerReturn({
      returnNo: wrong.returnNo,
      reason: "ZZ wrong BOL",
    });
    expect(cancelled).toMatchObject({ cancelReason: "ZZ wrong BOL", cancelledByName: "ZZ Test" });
    expect(cancelled.cancelledAt).not.toBeNull();
    expect(yield* stockOf(d.partId)).toBe(0);
    expect(yield* lineState(d.salesOrderLineId)).toEqual({
      status: "complete",
      despatchedQty: 400,
      orderStatus: "complete",
    });
    const twice = yield* rpc
      .cancelCustomerReturn({ returnNo: wrong.returnNo, reason: "ZZ" })
      .pipe(Effect.flip);
    expect(twice.message).toContain("already cancelled");
    const credit = yield* rpc.creditCustomerReturn({ returnNo: wrong.returnNo }).pipe(Effect.flip);
    expect(credit.message).toContain("is cancelled");

    // It still shows on the BOL, but isn't waiting for a credit and holds nothing back: the
    // whole quantity can come back again, and with no live return the BOL can be cancelled.
    expect(
      (yield* rpc.listCustomerReturns({ despatchNo: d.despatchNo })).map((r) => r.returnNo),
    ).toEqual([wrong.returnNo]);
    expect(yield* rpc.listCustomerReturns({ despatchNo: d.despatchNo, credited: false })).toEqual(
      [],
    );
    const right = yield* rpc.recordCustomerReturn({
      despatchNo: d.despatchNo,
      reason: "damaged",
      lines: [{ despatchLineId: d.despatchLineId, quantity: 400, disposition: "scrap" }],
    });
    yield* rpc.cancelCustomerReturn({ returnNo: right.returnNo, reason: "ZZ" });
    yield* rpc.cancelDespatch({ despatchNo: d.despatchNo, reason: "ZZ never left" });
    expect(yield* stockOf(d.partId)).toBe(400);
    expect(yield* lineState(d.salesOrderLineId)).toMatchObject({ despatchedQty: 0 });
  });

  it("keeps a return whose goods are used, shipped again or credited", function* () {
    const d = yield* despatched;
    yield* rpc.issueInvoices({ invoiceNos: [d.invoiceNo] });
    const ret = yield* rpc.recordCustomerReturn({
      despatchNo: d.despatchNo,
      reason: "damaged",
      reopenLines: true,
      lines: [{ despatchLineId: d.despatchLineId, quantity: 50, disposition: "restock" }],
    });
    const refusal = rpc.cancelCustomerReturn({ returnNo: ret.returnNo, reason: "ZZ" }).pipe(
      Effect.flip,
      Effect.map((e) => e.message),
    );

    const again = yield* rpc.createDespatch({
      customerCode: d.customerCode,
      lines: [{ salesOrderLineId: d.salesOrderLineId, quantity: 50 }],
    });
    expect(yield* refusal).toContain(`shipped again on BOL ${again.despatchNo}`);
    yield* rpc.cancelDespatch({ despatchNo: again.despatchNo, reason: "ZZ" });

    const palletId = ret.lines[0]!.palletId!;
    const ledger = yield* StockLedger;
    const note = { type: "adjustment", palletId, quantity: 20, reference: "ZZ" } as const;
    yield* ledger.take(note).pipe(Effect.orDie);
    expect(yield* refusal).toContain("Only 30 of the 50");
    // Nothing moved on the refusal: the order line still owes the 50.
    expect(yield* lineState(d.salesOrderLineId)).toMatchObject({ despatchedQty: 350 });
    yield* ledger.addToPallet(note).pipe(Effect.orDie);

    const { creditNoteNo } = yield* rpc.creditCustomerReturn({ returnNo: ret.returnNo });
    yield* rpc.issueInvoices({ invoiceNos: [creditNoteNo!] });
    expect(yield* refusal).toContain(`void that credit note first`);
    yield* rpc.voidInvoice({ invoiceNo: creditNoteNo!, reason: "ZZ" });
    yield* rpc.cancelCustomerReturn({ returnNo: ret.returnNo, reason: "ZZ" });
    expect(yield* lineState(d.salesOrderLineId)).toMatchObject({ despatchedQty: 400 });
  });

  it("blanks what the goods cost without costs.view", function* () {
    const d = yield* despatched;
    const ret = yield* rpc.recordCustomerReturn({
      despatchNo: d.despatchNo,
      reason: "damaged",
      lines: [{ despatchLineId: d.despatchLineId, quantity: 5, disposition: "scrap" }],
    });
    const seen = yield* rpc
      .getCustomerReturn({ returnNo: ret.returnNo })
      .pipe(asRoles(["readonly"]));
    expect(seen.scrappedValue).toBeNull();
    expect(seen.lines[0]).toMatchObject({ unitCost: null, value: null, quantity: 5 });
  });

  /** Ships 400, issued: its goods line, and ways to credit and to return some of it. */
  const issued = Effect.gen(function* () {
    const d = yield* despatched;
    yield* rpc.issueInvoices({ invoiceNos: [d.invoiceNo] });
    const invoice = yield* rpc.getInvoice({ invoiceNo: d.invoiceNo });
    const invoiceLineId = invoice.lines.find((l) => l.partId === d.partId)!.id;
    return {
      ...d,
      invoices: rpc,
      returns: rpc,
      credit: (quantity: number, goodsBack: "not_returned" | "restocked" | "scrapped") =>
        rpc.createCreditNote({
          invoiceNo: d.invoiceNo,
          narrative: "ZZ goods back",
          goodsBack,
          lines: [{ invoiceLineId, quantity }],
        }),
      giveBack: (quantity: number) =>
        rpc.recordCustomerReturn({
          despatchNo: d.despatchNo,
          reason: "damaged",
          lines: [{ despatchLineId: d.despatchLineId, quantity, disposition: "restock" }],
        }),
    };
  });

  it("takes no more back than shipped: credited into stock first, then returned", function* () {
    const { credit, giveBack, invoices, partId, despatchNo } = yield* issued;
    const note = yield* credit(150, "restocked");
    yield* credit(50, "scrapped");
    const over = yield* giveBack(201).pipe(refusedAs("InvalidState", "Only 200"));
    expect(over.message).toContain("a credit note already took 200 back");
    const bol = yield* rpc.getDespatch({ despatchNo });
    expect(bol.lines[0]).toMatchObject({ quantity: 400, backOnCredits: 200 });
    yield* giveBack(200);
    expect(yield* stockOf(partId)).toBe(350);

    // Void, the credit note no longer has them back.
    yield* invoices.voidInvoice({ invoiceNo: note.invoiceNo, reason: "ZZ mistake" });
    yield* giveBack(150);
    expect((yield* giveBack(1).pipe(Effect.flip)).message).toContain("has come back");
    expect(yield* stockOf(partId)).toBe(350);
  });

  it("takes no more back than shipped: returned first, then credited into stock", function* () {
    const { credit, giveBack, returns, partId } = yield* issued;
    const ret = yield* giveBack(300);
    // The return waits for its credit: these are most likely the same boxes.
    for (const answer of ["restocked", "scrapped"] as const) {
      yield* credit(40, answer).pipe(refusedAs("InvalidState", `return ${ret.returnNo}`));
    }
    yield* returns.creditCustomerReturn({ returnNo: ret.returnNo });
    // The return's own credit note took back nothing more.
    yield* credit(101, "restocked").pipe(refusedAs("ValidationFailed"));
    yield* credit(100, "restocked");
    expect(yield* stockOf(partId)).toBe(400);
  });

  it("refuses goods back on a credit note once a return not to be credited has them", function* () {
    const { credit, giveBack, returns, partId } = yield* issued;
    const ret = yield* giveBack(350);
    yield* returns.setCustomerReturnNoCredit({ returnNo: ret.returnNo, reason: "ZZ replaced" });
    yield* credit(60, "restocked").pipe(
      refusedAs("InvalidState", "shipped 400 and 350 came back already, so only 50 more can"),
    );
    yield* credit(60, "not_returned");
    expect(yield* stockOf(partId)).toBe(350);
  });

  it("puts goods credited back into stock at what they left at, not the order's cost", function* () {
    const { credit, invoiceNo, partId } = yield* issued;
    // The order's estimate, which the invoice line carries.
    yield* sql`
        UPDATE invoice_lines SET cost_price = 4.5
        WHERE part_id = ${partId} AND invoice_id = (
          SELECT id FROM invoices WHERE invoice_no = ${invoiceNo})
      `;
    yield* credit(30, "restocked");
    const [pallet] = yield* sql`
        SELECT unit_cost::float8 AS value FROM pallets WHERE part_id = ${partId} AND quantity = 30
      `.pipe(Effect.flatMap(decodeValues), Effect.orDie);
    expect(pallet?.value).toBe(1.25);
  });
});
