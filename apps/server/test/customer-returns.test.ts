import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { StockLedger } from "../src/shared/index.ts";
import { creditLines, intoStock, readyToShip, shipLines, stockOf } from "./records.ts";
import { asRoles, day, refusedAs, rpc, sql, suite, update } from "./support.ts";

/** Customer returns against a despatch (docs/quote-to-invoice-gaps.md 5.10). */

type Return = Parameters<typeof rpc.recordCustomerReturn>[0];

/**
 * An order of one line for 400 boxes at 2.50, made from stock costing 1.25 a box, despatched
 * in full: the order is complete and its invoice pending. `giveBack` returns some of them.
 */
const despatched = Effect.gen(function* () {
  const made = yield* readyToShip([{ quantity: 400, price: 2.5, orderType: "sales_only" }], {
    taxPct: 13,
    unitCost: 1.25,
  });
  const { customerCode, lineId } = made;
  const despatch = yield* shipLines(customerCode, [[lineId, 400]]);
  const { despatchNo } = despatch;
  const despatchLineId = despatch.lines[0]!.id;
  const giveBack = (
    quantity: number,
    disposition: "restock" | "scrap" = "restock",
    more: Partial<Return> = {},
  ) =>
    rpc.recordCustomerReturn({
      despatchNo,
      reason: "damaged",
      lines: [{ despatchLineId, quantity, disposition }],
      ...more,
    });
  return { ...made, despatchNo, despatchLineId, invoiceNo: despatch.invoiceNo!, giveBack };
});

/** `despatched`, its invoice issued, and ways to credit its goods line: by so many, the goods back how. */
const issued = Effect.gen(function* () {
  const d = yield* despatched;
  yield* rpc.issueInvoices({ invoiceNos: [d.invoiceNo] });
  const invoice = yield* rpc.getInvoice({ invoiceNo: d.invoiceNo });
  const invoiceLineId = invoice.lines.find((l) => l.partId === d.partId)!.id;
  const credit = (quantity: number, goodsBack: "not_returned" | "restocked" | "scrapped") =>
    creditLines(d.invoiceNo, [[invoiceLineId, quantity]], { goodsBack });
  return { ...d, credit };
});

const lineState = (salesOrderLineId: number) =>
  Effect.map(
    sql`
      SELECT l.status, l.despatched_qty::float8 AS "despatchedQty", so.status AS "orderStatus"
      FROM sales_order_lines l JOIN sales_orders so ON so.order_no = l.order_no
      WHERE l.id = ${salesOrderLineId}
    `,
    ([line]) => line,
  );

suite("customer returns", (it) => {
  it("restocks goods on a new pallet at the despatched cost, leaving the order as it was", function* () {
    const d = yield* despatched;
    expect(yield* stockOf(d.partId)).toBe(0);

    const ret = yield* d.giveBack(50, "restock", { notes: "ZZ crushed corners" });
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
    const movements = yield* sql`
      SELECT m.type, p.location_code AS location, p.unit_cost::float8 AS cost,
             p.works_order_no AS wo
      FROM stock_movements m JOIN pallets p ON p.id = m.pallet_id
      WHERE m.pallet_id = ${line!.palletId}
    `;
    expect(movements).toEqual([
      { type: "customer_return", location: "WHSE", cost: 1.25, wo: null },
    ]);

    // The order line stays shipped.
    expect(yield* lineState(d.lineId)).toEqual({
      status: "complete",
      despatchedQty: 400,
      orderStatus: "complete",
    });

    // Never more than was despatched, over several returns.
    yield* d.giveBack(351, "scrap").pipe(refusedAs("InvalidState"));

    // Nor a day it can't have come back on, or a quantity that rounds to nothing.
    yield* d
      .giveBack(1, "scrap", { returnedOn: day("2020-01-02") })
      .pipe(refusedAs("ValidationFailed", "can't have come back before that"));
    yield* d
      .giveBack(1, "scrap", { returnedOn: day("2099-01-02") })
      .pipe(refusedAs("ValidationFailed", "can't be in the future"));
    yield* d.giveBack(0.001, "scrap").pipe(refusedAs("ValidationFailed", "at least 0.01"));

    // The order line has shipped: it is named by its order, not by an internal number.
    const message = `Order line ${d.orderNo}/1 has already been shipped`;
    yield* shipLines(d.customerCode, [[d.lineId, 1]]).pipe(
      refusedAs("ValidationFailed", { message }),
    );

    // Listed against the despatch, the order and the customer.
    const { returnNo } = ret;
    const { despatchNo, orderNo, customerCode } = d;
    expect(yield* rpc.listCustomerReturns({ despatchNo })).toMatchObject([{ returnNo }]);
    expect(yield* rpc.listCustomerReturns({ orderNo })).toMatchObject([{ returnNo }]);
    expect(yield* rpc.listCustomerReturns({ customerCode, credited: false })).toHaveLength(1);

    // A despatch goods came back on is not cancelled: it is credited.
    yield* rpc.cancelDespatch({ despatchNo, reason: "ZZ" }).pipe(refusedAs("InvalidState"));
  });

  it("scraps goods as a loss, with no stock, and can reopen the line to ship again", function* () {
    const d = yield* despatched;
    const ret = yield* d.giveBack(100, "scrap", { reopenLines: true });
    expect(ret).toMatchObject({ locationCode: null, reopenLines: true, scrappedValue: 125 });
    expect(ret.lines[0]).toMatchObject({ disposition: "scrap", palletId: null, value: 125 });
    expect(yield* stockOf(d.partId)).toBe(0);
    // 100 are to ship again: the line and the order are open.
    const owed = { status: "open", despatchedQty: 300, orderStatus: "open" };
    expect(yield* lineState(d.lineId)).toEqual(owed);

    // Shipping the 100 again closes it.
    yield* intoStock(d.partId, 100);
    const again = yield* shipLines(d.customerCode, [[d.lineId, 100]]);
    expect(yield* lineState(d.lineId)).toMatchObject({ status: "complete", despatchedQty: 400 });
    // Cancelling the second despatch keeps the return: the line owes the 100 again.
    yield* rpc.cancelDespatch({ despatchNo: again.despatchNo, reason: "ZZ wrong truck" });
    expect(yield* lineState(d.lineId)).toEqual(owed);

    // A location means nothing when nothing goes back into stock.
    yield* d.giveBack(1, "scrap", { locationCode: "WHSE" }).pipe(refusedAs("ValidationFailed"));
  });

  it("settles returns taken off a pending invoice, until it bills them again", function* () {
    const d = yield* despatched;
    const goods = Effect.map(
      rpc.getInvoice({ invoiceNo: d.invoiceNo }),
      (i) => i.lines.find((l) => l.despatchLineId === d.despatchLineId)!,
    );
    const back = (quantity: number) => Effect.map(d.giveBack(quantity), (r) => r.returnNo);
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
    expect(yield* goods).toMatchObject({ quantity: 400, raisedQuantity: 400, keptQuantity: null });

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
    const { returnNo } = yield* d.giveBack(40, "restock", { reason: "wrong_item" });

    yield* rpc.creditCustomerReturn({ returnNo }).pipe(refusedAs("InvalidState"));

    yield* rpc.issueInvoices({ invoiceNos: [d.invoiceNo] });
    const credited = yield* rpc.creditCustomerReturn({ returnNo });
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
      creditRef: `Return ${returnNo}`,
      narrative: expect.stringContaining("Wrong item sent"),
    });
    expect(yield* stockOf(d.partId)).toBe(40);

    // Once only, and found from the credit note.
    yield* rpc.creditCustomerReturn({ returnNo }).pipe(refusedAs("InvalidState"));
    expect(yield* rpc.listCustomerReturns({ creditNoteNo: note.invoiceNo })).toMatchObject([
      { returnNo },
    ]);
  });

  it("links an existing credit note, but not one that took the goods back itself", function* () {
    const d = yield* issued;
    const restocking = yield* d.credit(5, "restocked");
    const { returnNo } = yield* d.giveBack(10, "restock", { reason: "over_delivered" });
    const link = (creditNoteNo: number | null) =>
      rpc.linkCustomerReturnCredit({ returnNo, creditNoteNo });
    yield* link(restocking.invoiceNo).pipe(refusedAs("ValidationFailed"));
    yield* link(d.invoiceNo).pipe(refusedAs("ValidationFailed"));

    const plain = yield* d.credit(10, "not_returned");
    expect((yield* link(plain.invoiceNo)).creditNoteNo).toBe(plain.invoiceNo);
    expect((yield* link(null)).creditNoteNo).toBeNull();

    // Another customer's credit note is not this return's.
    const other = yield* issued;
    const otherCredit = yield* other.credit(1, "not_returned");
    yield* link(otherCredit.invoiceNo).pipe(refusedAs("ValidationFailed"));
  });

  it("cancels a return recorded by mistake, putting stock, order and BOL back", function* () {
    const d = yield* despatched;
    const { despatchNo } = d;
    const { returnNo } = yield* d.giveBack(400, "restock", { reopenLines: true });
    expect(yield* lineState(d.lineId)).toMatchObject({ status: "open" });

    const cancelled = yield* rpc.cancelCustomerReturn({ returnNo, reason: "ZZ wrong BOL" });
    expect(cancelled).toMatchObject({ cancelReason: "ZZ wrong BOL", cancelledByName: "ZZ Test" });
    expect(cancelled.cancelledAt).not.toBeNull();
    expect(yield* stockOf(d.partId)).toBe(0);
    expect(yield* lineState(d.lineId)).toEqual({
      status: "complete",
      despatchedQty: 400,
      orderStatus: "complete",
    });
    yield* rpc
      .cancelCustomerReturn({ returnNo, reason: "ZZ" })
      .pipe(refusedAs("InvalidState", "already cancelled"));
    yield* rpc.creditCustomerReturn({ returnNo }).pipe(refusedAs("InvalidState", "is cancelled"));

    // It still shows on the BOL, but isn't waiting for a credit and holds nothing back: the
    // whole quantity can come back again, and with no live return the BOL can be cancelled.
    expect(yield* rpc.listCustomerReturns({ despatchNo })).toMatchObject([{ returnNo }]);
    expect(yield* rpc.listCustomerReturns({ despatchNo, credited: false })).toEqual([]);
    const right = yield* d.giveBack(400, "scrap");
    yield* rpc.cancelCustomerReturn({ returnNo: right.returnNo, reason: "ZZ" });
    yield* rpc.cancelDespatch({ despatchNo, reason: "ZZ never left" });
    expect(yield* stockOf(d.partId)).toBe(400);
    expect(yield* lineState(d.lineId)).toMatchObject({ despatchedQty: 0 });
  });

  it("keeps a return whose goods are used, shipped again or credited", function* () {
    const d = yield* issued;
    const { returnNo, lines } = yield* d.giveBack(50, "restock", { reopenLines: true });
    const cancel = rpc.cancelCustomerReturn({ returnNo, reason: "ZZ" });

    const { despatchNo } = yield* shipLines(d.customerCode, [[d.lineId, 50]]);
    yield* cancel.pipe(refusedAs("InvalidState", `shipped again on BOL ${despatchNo}`));
    yield* rpc.cancelDespatch({ despatchNo, reason: "ZZ" });

    const palletId = lines[0]!.palletId!;
    const ledger = yield* StockLedger;
    const note = { type: "adjustment", palletId, quantity: 20, reference: "ZZ" } as const;
    yield* ledger.take(note);
    yield* cancel.pipe(refusedAs("InvalidState", "Only 30 of the 50"));
    // Nothing moved on the refusal: the order line still owes the 50.
    expect(yield* lineState(d.lineId)).toMatchObject({ despatchedQty: 350 });
    yield* ledger.addToPallet(note);

    const { creditNoteNo } = yield* rpc.creditCustomerReturn({ returnNo });
    yield* rpc.issueInvoices({ invoiceNos: [creditNoteNo!] });
    yield* cancel.pipe(refusedAs("InvalidState", "void that credit note first"));
    yield* rpc.voidInvoice({ invoiceNo: creditNoteNo!, reason: "ZZ" });
    yield* cancel;
    expect(yield* lineState(d.lineId)).toMatchObject({ despatchedQty: 400 });
  });

  it("blanks what the goods cost without costs.view", function* () {
    const d = yield* despatched;
    const { returnNo } = yield* d.giveBack(5, "scrap");
    const seen = yield* rpc.getCustomerReturn({ returnNo }).pipe(asRoles(["readonly"]));
    expect(seen.scrappedValue).toBeNull();
    expect(seen.lines[0]).toMatchObject({ unitCost: null, value: null, quantity: 5 });
  });

  it("takes no more back than shipped: credited into stock first, then returned", function* () {
    const { credit, giveBack, partId, despatchNo } = yield* issued;
    const note = yield* credit(150, "restocked");
    yield* credit(50, "scrapped");
    const over = yield* giveBack(201).pipe(refusedAs("InvalidState", "Only 200"));
    expect(over.message).toContain("a credit note already took 200 back");
    const bol = yield* rpc.getDespatch({ despatchNo });
    expect(bol.lines[0]).toMatchObject({ quantity: 400, backOnCredits: 200 });
    yield* giveBack(200);
    expect(yield* stockOf(partId)).toBe(350);

    // Void, the credit note no longer has them back.
    yield* rpc.voidInvoice({ invoiceNo: note.invoiceNo, reason: "ZZ mistake" });
    yield* giveBack(150);
    yield* giveBack(1).pipe(refusedAs("InvalidState", "has come back"));
    expect(yield* stockOf(partId)).toBe(350);
  });

  it("takes no more back than shipped: returned first, then credited into stock", function* () {
    const { credit, giveBack, partId } = yield* issued;
    const ret = yield* giveBack(300);
    // The return waits for its credit: these are most likely the same boxes.
    for (const answer of ["restocked", "scrapped"] as const) {
      yield* credit(40, answer).pipe(refusedAs("InvalidState", `return ${ret.returnNo}`));
    }
    yield* rpc.creditCustomerReturn({ returnNo: ret.returnNo });
    // The return's own credit note took back nothing more.
    yield* credit(101, "restocked").pipe(refusedAs("ValidationFailed"));
    yield* credit(100, "restocked");
    expect(yield* stockOf(partId)).toBe(400);
  });

  it("refuses goods back on a credit note once a return not to be credited has them", function* () {
    const { credit, giveBack, partId } = yield* issued;
    const ret = yield* giveBack(350);
    yield* rpc.setCustomerReturnNoCredit({ returnNo: ret.returnNo, reason: "ZZ replaced" });
    yield* credit(60, "restocked").pipe(
      refusedAs("InvalidState", "shipped 400 and 350 came back already, so only 50 more can"),
    );
    yield* credit(60, "not_returned");
    expect(yield* stockOf(partId)).toBe(350);
  });

  it("puts goods credited back into stock at what they left at, not the order's cost", function* () {
    const { credit, partId } = yield* issued;
    // The order's estimate, which the invoice line carries.
    yield* update("invoice_lines", { partId }, { costPrice: 4.5 });
    yield* credit(30, "restocked");
    const pallets = yield* sql`
      SELECT unit_cost::float8 AS cost FROM pallets WHERE part_id = ${partId} AND quantity = 30
    `;
    expect(pallets).toEqual([{ cost: 1.25 }]);
  });
});
