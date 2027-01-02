import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { creditLines, readyToShip, shipLines } from "./records.ts";
import { insert, refusedAs, rpc, sql, suite, update } from "./support.ts";

/**
 * Manual invoices that bill an open order's lines ahead of despatch: the order counts them
 * invoiced, and a despatch bills only what was not (docs/departures.md, "Manual
 * invoices from an open order").
 */

type Billed = Parameters<typeof rpc.createManualInvoice>[0]["lines"][number];

/**
 * A ZZ customer with an order for 1000 boxes at 2.00 each, a 50.00 tooling charge and stock, and ways
 * to bill it ahead and to ship it.
 */
const order = Effect.gen(function* () {
  const made = yield* readyToShip([{ quantity: 1000, price: 2, orderType: "sales_only" }], {
    stock: 2000,
    order: { customerPo: "ZZ-PO-1" },
  });
  const { customerCode, orderNo, lineId } = made;
  const chargeId = yield* insert("sales_order_charges", {
    orderNo,
    description: "ZZ tooling",
    value: 50,
  });
  const charge = { salesOrderChargeId: chargeId, quantity: 1 };
  /** An invoice of so many of the order's line, and of what else. */
  const billAhead = (quantity: number, ...others: ReadonlyArray<Partial<Billed>>) =>
    rpc.createManualInvoice({
      customerCode,
      salesOrderNo: orderNo,
      lines: [
        { description: "", quantity, salesOrderLineId: lineId },
        ...others.map((line) => ({ description: "", quantity: 1, ...line })),
      ],
    });
  const ship = (quantity: number) => shipLines(customerCode, [[lineId, quantity]]);
  const left = Effect.map(rpc.invoiceableOrders({ customerCode }), ([offered]) => offered);
  return { ...made, chargeId, charge, billAhead, ship, left };
});

const chargeInvoiced = (id: number) =>
  sql`SELECT invoiced FROM sales_order_charges WHERE id = ${id}`;

suite("manual invoices billing an order ahead of despatch", (it) => {
  it("offers the open order with what is left, fills from it, and caps it", function* () {
    const o = yield* order;
    const refs = { customerCode: o.customerCode, salesOrderNo: o.orderNo };
    expect(yield* o.left).toMatchObject({
      orderNo: o.orderNo,
      customerPo: "ZZ-PO-1",
      outstandingValue: 2050,
      lines: [
        {
          salesOrderLineId: o.lineId,
          leftToInvoice: 1000,
          billedAheadQty: 0,
          price: 2,
          priceUnitCode: "EAC",
        },
      ],
      charges: [{ id: o.chargeId, description: "ZZ tooling", value: 50 }],
    });

    // Part, price, unit and PO come from the order line; the charge from the order.
    const invoice = yield* rpc.createManualInvoice({
      ...refs,
      customerPo: "ZZ-PO-1",
      lines: [
        { description: "", quantity: 600, salesOrderLineId: o.lineId, deliveryRef: " ZZ-SLIP-7 " },
        { description: "", quantity: 1, salesOrderChargeId: o.chargeId },
      ],
    });
    expect(invoice.goodsTotal).toBe(1250);
    // The line's own slip number, else the order line's; a charge has none.
    expect(invoice.lines.map((l) => l.deliveryRef)).toEqual(["ZZ-SLIP-7", ""]);
    expect(invoice.lines).toMatchObject([
      {
        salesOrderLineId: o.lineId,
        partId: o.partId,
        quantity: 600,
        price: 2,
        billsAhead: true,
        orderNo: o.orderNo,
        customerPo: "ZZ-PO-1",
      },
      { salesOrderChargeId: o.chargeId, isCharge: true, goodsValue: 50, billsAhead: false },
    ]);
    expect(yield* chargeInvoiced(o.chargeId)).toEqual([{ invoiced: true }]);

    expect(yield* o.left).toMatchObject({
      lines: [{ leftToInvoice: 400, billedAheadQty: 600 }],
      charges: [],
      outstandingValue: 800,
    });

    // No more than is left, and the charge only once.
    yield* o.billAhead(401).pipe(refusedAs("OverInvoiced", { requested: 401, left: 400 }));
    yield* rpc
      .createManualInvoice({ ...refs, lines: [{ description: "", ...o.charge }] })
      .pipe(refusedAs("InvalidState"));
  });

  it("leaves a lot price already billed out of what is left to invoice", function* () {
    const o = yield* order;
    const lotId = yield* insert("sales_order_lines", {
      orderNo: o.orderNo,
      lineNo: 2,
      partId: o.partId,
      orderType: "sales_only",
      quantity: 100,
      price: 500,
      priceUnitCode: "LOT",
      dueOn: "2026-12-01",
    });
    expect(yield* o.left).toMatchObject({ outstandingValue: 2550 });

    // Half the lot bills all of its price: the other half owes nothing.
    const invoice = yield* rpc.createManualInvoice({
      customerCode: o.customerCode,
      salesOrderNo: o.orderNo,
      lines: [{ description: "", quantity: 50, salesOrderLineId: lotId }],
    });
    expect(invoice.goodsTotal).toBe(500);
    expect(yield* o.left).toMatchObject({ outstandingValue: 2050 });

    // Credited for goods never shipped, the lot is to be invoiced again.
    yield* rpc.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
    yield* creditLines(invoice.invoiceNo, [[invoice.lines[0]!.id, 50]]);
    expect(yield* o.left).toMatchObject({ outstandingValue: 2550 });
  });

  it("refuses lines of another customer's order, or goods shipped on the invoice", function* () {
    const mine = yield* order;
    const theirs = yield* order;
    const { customerCode } = mine;
    const one = (salesOrderLineId: number) => [{ description: "", quantity: 1, salesOrderLineId }];
    const invoice = { customerCode, salesOrderNo: mine.orderNo, lines: one(mine.lineId) };
    yield* rpc
      .createManualInvoice({ ...invoice, lines: one(theirs.lineId) })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .createManualInvoice({
        customerCode,
        salesOrderNo: theirs.orderNo,
        lines: one(theirs.lineId),
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .createManualInvoice({ ...invoice, invoiceOnly: false })
      .pipe(refusedAs("ValidationFailed", "Invoice only"));
  });

  it("bills on the despatch only what was not billed ahead, and never twice", function* () {
    const o = yield* order;
    yield* o.billAhead(600, o.charge);

    // 400 ship: all of them billed ahead, and the charge too, so there is nothing to bill.
    const first = yield* o.ship(400);
    expect(first.invoiceNo).toBeNull();

    // 700 more (an over-shipment within the allowance): 200 billed ahead, 500 billed.
    const second = yield* o.ship(700);
    const bill = yield* rpc.getInvoice({ invoiceNo: second.invoiceNo! });
    expect(bill.lines).toMatchObject([{ quantity: 500, goodsValue: 1000 }]);
    expect(bill.lines[0]!.description).toContain("200 invoiced ahead");

    // Cancelling the first despatch gives its 400 back to the billed-ahead balance: shipped
    // again, they are still not billed twice.
    yield* rpc.cancelDespatch({ despatchNo: first.despatchNo, reason: "ZZ test" });
    expect((yield* o.ship(400)).invoiceNo).toBeNull();
    const billedTotal = (yield* rpc.listInvoices({ salesOrderNo: o.orderNo }))
      .filter((i) => i.status !== "void")
      .reduce((sum, i) => sum + (i.goodsTotal ?? 0), 0);
    // 1100 shipped at 2.00 plus the 50.00 charge, billed once.
    expect(billedTotal).toBe(2250);
  });

  it("still bills the pallets a load went on when its goods were billed ahead", function* () {
    const o = yield* order;
    yield* update("sales_order_lines", { id: o.lineId }, { palletPrice: 12 });
    yield* o.billAhead(1000, o.charge);

    // The goods and the charge are billed; the pallets they ship on are not, until they do.
    const shipped = yield* shipLines(o.customerCode, [[o.lineId, 1000, { palletCount: 3 }]]);
    expect((yield* rpc.getInvoice({ invoiceNo: shipped.invoiceNo! })).lines).toMatchObject([
      { description: "Pallets", quantity: 3, price: 12, goodsValue: 36, isCharge: true },
    ]);
  });

  it("voids a manual invoice to release what it billed, but not once it shipped", function* () {
    const o = yield* order;
    const ahead = yield* o.billAhead(300, o.charge);
    const shipped = yield* o.ship(100);
    expect(shipped.invoiceNo).toBeNull();

    // 100 of what it billed shipped: voiding would leave those goods unbilled.
    yield* rpc
      .voidInvoice({ invoiceNo: ahead.invoiceNo, reason: "ZZ wrong" })
      .pipe(refusedAs("InvalidState"));

    // With the despatch cancelled, the void goes through and hands everything back.
    yield* rpc.cancelDespatch({ despatchNo: shipped.despatchNo, reason: "ZZ test" });
    yield* rpc.voidInvoice({ invoiceNo: ahead.invoiceNo, reason: "ZZ wrong" });
    expect(yield* chargeInvoiced(o.chargeId)).toEqual([{ invoiced: false }]);
    expect(yield* o.left).toMatchObject({ lines: [{ billedAheadQty: 0, leftToInvoice: 1000 }] });

    // The next despatch bills the goods and the charge.
    const next = yield* o.ship(100);
    const bill = yield* rpc.getInvoice({ invoiceNo: next.invoiceNo! });
    expect(bill.lines).toMatchObject([
      { quantity: 100, goodsValue: 200 },
      { quantity: 1, goodsValue: 50 },
    ]);
  });

  it("credits what was billed ahead and not shipped back to the despatch", function* () {
    const o = yield* order;
    const ahead = yield* o.billAhead(500);
    const aheadLineId = ahead.lines[0]!.id;
    yield* rpc.issueInvoices({ invoiceNos: [ahead.invoiceNo] });
    // Its quantity is what the order counts as billed: amending it is refused.
    yield* rpc
      .amendIssuedInvoice({
        invoiceNo: ahead.invoiceNo,
        reason: "ZZ test",
        lines: [{ invoiceLineId: aheadLineId, quantity: 450 }],
      })
      .pipe(refusedAs("InvalidState"));
    // 200 ship against it; then 400 of the 500 are credited: only the 300 not shipped
    // go back, since the 200 shipped stay shipped.
    yield* o.ship(200);
    const credit = yield* creditLines(ahead.invoiceNo, [[aheadLineId, 400]]);
    expect(yield* o.left).toMatchObject({ lines: [{ billedAheadQty: 0, leftToInvoice: 800 }] });

    // Goods billed ahead did not go with the invoice, so none come back on its credit.
    yield* creditLines(ahead.invoiceNo, [[aheadLineId, 100]], { goodsBack: "restocked" }).pipe(
      refusedAs("ValidationFailed"),
    );

    // The next despatch bills everything it ships.
    const next = yield* o.ship(300);
    const bill = yield* rpc.getInvoice({ invoiceNo: next.invoiceNo! });
    expect(bill.lines[0]).toMatchObject({ quantity: 300, goodsValue: 600 });

    // Voiding the credit now would bill those 300 twice.
    yield* rpc
      .voidInvoice({ invoiceNo: credit.invoiceNo, reason: "ZZ wrong" })
      .pipe(refusedAs("InvalidState"));
  });
});
