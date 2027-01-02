import { expect } from "@effect/vitest";
import { businessDate, type CustomerCode, type IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcHandlers } from "../src/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import {
  asRoles,
  fixtures,
  inSnapshot,
  layer,
  refusedAs,
  rpc,
  sql,
  testLayer,
  zz,
} from "./support.ts";

/**
 * What accounts are asked to act on before and after goods ship: orders paid for first
 * (docs/sales.md, "Prepayment") and empty pallets collected (docs/empty-pallets.md).
 */

const today = businessDate();

/** A customer with stock to ship, and a way to enter orders of 10 at $2 for it. */
const customerWithStock = Effect.gen(function* () {
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
  const customerCode = (yield* fixtures.customer(zz("C"), { taxCode })) as CustomerCode;
  const { specVersionId } = yield* fixtures.spec(customerCode);
  const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
  yield* (yield* StockLedger).receive({
    type: "production_receipt",
    partId,
    quantity: 1000,
    unitCost: 1,
    reference: "ZZ test stock",
  });
  const order = Effect.gen(function* () {
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customerCode})
    `;
    const [line] = yield* sql<{ id: number }>`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     pallet_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 10, 2, 12, '2026-12-01') RETURNING id
    `;
    return { orderNo, lineId: line!.id };
  });
  return { customerCode, order };
}).pipe(Effect.orDie);

layer(testLayer(RpcHandlers), { timeout: 60_000 })("orders paid for before they ship", (it) => {
  it("holds a new customer's first orders until a payment is recorded", function* () {
    const { customerCode, order } = yield* customerWithStock;
    const ship = (lineId: number) =>
      rpc.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: lineId, quantity: 5 }],
      });
    const first = yield* order;
    yield* ship(first.lineId);

    const customer = yield* rpc.updateCustomer({
      code: customerCode,
      creditStatus: "pro_forma",
      prepayOrders: 2,
    });
    expect(customer).toMatchObject({ prepaysNextOrder: true });
    const second = yield* order;
    const third = yield* order;
    expect((yield* rpc.getCustomer({ code: customerCode })).prepaysNextOrder).toBe(false);

    yield* ship(second.lineId).pipe(refusedAs("InvalidState", { key: String(second.orderNo) }));
    const lines = yield* rpc.listDespatchableLines({ customerCode });
    expect(lines.map((l) => [l.orderNo, l.prepaymentDue])).toEqual([
      [first.orderNo, true],
      [second.orderNo, true],
      [third.orderNo, false],
    ]);
    yield* ship(third.lineId);
    const unpaid = rpc
      .pageSalesOrders({ customerCode, priceFlags: ["unpaid"] })
      .pipe(Effect.map((page) => page.rows.map((o) => o.orderNo).sort()));
    expect(yield* unpaid).toEqual([first.orderNo, second.orderNo]);

    const pay = (input: { amount: number; receivedOn?: IsoDate; note?: string }) =>
      rpc.recordOrderPayment({ orderNo: second.orderNo, receivedOn: today, ...input });
    yield* pay({ amount: 20 }).pipe(asRoles(["sales"]), refusedAs("Forbidden"));
    yield* pay({ amount: 0 }).pipe(refusedAs("ValidationFailed"));
    const ahead = pay({ amount: 20, receivedOn: "2099-01-02" as IsoDate });
    yield* ahead.pipe(refusedAs("ValidationFailed"));

    // The whole order is asked for (10 at 2.00) while no deposit is billed: part of it won't do.
    const part = yield* pay({ amount: 5 });
    expect(part.prepayment).toMatchObject({ due: true, asked: 20, paid: 5 });
    const held = yield* ship(second.lineId).pipe(refusedAs("InvalidState"));
    expect((held as { message: string }).message).toContain("part paid");
    const listed = yield* rpc.listDespatchableLines({ customerCode });
    expect(listed.find((l) => l.orderNo === second.orderNo)).toMatchObject({
      prepaymentDue: true,
      partPaid: true,
    });
    yield* rpc.removeOrderPayment({
      paymentId: part.prepayment!.payments[0]!.id,
      reason: "ZZ wrong order",
    });

    const paid = yield* pay({ amount: 20 });
    expect(paid.prepayment).toMatchObject({
      required: true,
      due: false,
      payments: [{ receivedOn: today, amount: 20, releases: false }],
    });
    // The amount is a price: it is kept from staff who don't see them.
    const seen = yield* rpc.getSalesOrder({ orderNo: second.orderNo }).pipe(asRoles(["shopfloor"]));
    expect(seen.prepayment?.payments.map((p) => p.amount)).toEqual([null]);
    yield* ship(second.lineId);

    // Recorded by mistake: what is left of the order waits again.
    const removed = yield* rpc.removeOrderPayment({
      paymentId: paid.prepayment!.payments[0]!.id,
      reason: "ZZ bounced",
    });
    expect(removed.prepayment).toMatchObject({ due: true, payments: [] });
    yield* ship(second.lineId).pipe(refusedAs("InvalidState"));

    // Without a number every order waits; off pro forma, none does.
    yield* rpc.updateCustomer({ code: customerCode, prepayOrders: null });
    expect(yield* unpaid).toEqual([first.orderNo, second.orderNo, third.orderNo]);
    yield* rpc.updateCustomer({ code: customerCode, creditStatus: "clear" });
    expect(yield* unpaid).toEqual([]);
    yield* ship(second.lineId);
  });

  it("asks for the deposit billed, and lets a part paid order go with a name and a reason", function* () {
    const { customerCode, order } = yield* customerWithStock;
    yield* rpc.updateCustomer({
      code: customerCode,
      creditStatus: "pro_forma",
      prepayOrders: null,
      paymentTerms: "Net 30",
    });
    const { orderNo, lineId } = yield* order;
    const ship = rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: lineId, quantity: 5 }],
    });
    const deposit = yield* rpc.createDeposit({
      salesOrderNo: orderNo,
      of: { percent: 50 },
    });
    // Paid for before it ships, so due at once whatever the account's own terms.
    expect(deposit).toMatchObject({ paymentTerms: "Due on receipt" });
    yield* rpc.issueInvoices({ invoiceNos: [deposit.invoiceNo] });
    const issued = yield* rpc.getInvoice({ invoiceNo: deposit.invoiceNo });
    expect(issued).toMatchObject({
      paymentTerms: "Due on receipt",
      dueOn: deposit.invoiceDate,
    });
    const pay = (amount: number, more: { shipAnyway?: boolean; note?: string } = {}) =>
      rpc
        .recordOrderPayment({ orderNo, receivedOn: today, amount, ...more })
        .pipe(Effect.map((o) => o.prepayment));
    expect(yield* pay(1)).toMatchObject({ due: true, asked: deposit.total, paid: 1 });
    yield* ship.pipe(refusedAs("InvalidState"));
    yield* pay(1, { shipAnyway: true }).pipe(refusedAs("ValidationFailed"));
    const letGo = yield* pay(1, { shipAnyway: true, note: "ZZ wire is on its way" });
    expect(letGo).toMatchObject({ due: false, paid: 2 });
    expect(letGo?.payments.at(-1)).toMatchObject({
      releases: true,
      note: "ZZ wire is on its way",
      recordedBy: "ZZ Test",
    });
    yield* rpc.removeOrderPayment({
      paymentId: letGo!.payments.at(-1)!.id,
      reason: "ZZ no",
    });
    expect(yield* pay((deposit.total ?? 0) - 1)).toMatchObject({ due: false });
    yield* ship;
  });

  it("tells the job page and the planner of a customer on stop, where they may know", function* () {
    const customerCode = (yield* fixtures.customer(zz("C"))) as CustomerCode;
    const { specNo } = yield* fixtures.spec(customerCode, {
      machines: [yield* fixtures.machine()],
    });
    const { line } = yield* rpc.createOrderFromSpec({
      specNo,
      quantity: 100,
      price: 2,
      dueOn: "2034-03-01" as IsoDate,
    });
    const woNo = line.worksOrderNo!;
    yield* sql`UPDATE job_operations SET planned_on = NULL WHERE wo_no = ${woNo}`;
    const planned = rpc
      .unplannedOperations()
      .pipe(Effect.map((ops) => ops.find((op) => op.woNo === woNo)?.customerOnStop));
    expect((yield* rpc.getWorksOrder({ woNo })).customerOnStop).toBe(false);
    expect(yield* planned).toBe(false);
    yield* rpc.updateCustomer({ code: customerCode, creditStatus: "on_stop" });
    expect((yield* rpc.getWorksOrder({ woNo })).customerOnStop).toBe(true);
    expect(yield* planned).toBe(true);
    expect(yield* planned.pipe(asRoles(["shopfloor"]))).toBe(false);
  });

  it.within(inSnapshot)(
    "gives an account put on pro forma the company's number, unless it is told one",
    function* () {
      const put = (code: CustomerCode, prepayOrders?: number | null) =>
        rpc
          .updateCustomer({
            code,
            creditStatus: "pro_forma",
            ...(prepayOrders === undefined ? {} : { prepayOrders }),
          })
          .pipe(Effect.map((c) => c.prepayOrders));
      const account = Effect.suspend(() => fixtures.customer(zz("C"))).pipe(
        Effect.map((code) => code as CustomerCode),
      );
      expect((yield* rpc.getCompanySettings()).prepayOrdersDefault).toBe(2);
      const code = yield* account;
      expect(yield* put(code)).toBe(2);
      // Emptied on purpose it is every order, and saving the status again leaves it so.
      yield* rpc.updateCustomer({ code, prepayOrders: null });
      expect(yield* put(code)).toBeNull();
      expect(yield* put(yield* account, null)).toBeNull();

      yield* rpc.updateCompanySettings({ prepayOrdersDefault: 1 });
      expect(yield* put(yield* account)).toBe(1);
      const opened = yield* rpc.createCustomer({
        code: zz("C") as CustomerCode,
        name: "ZZ New",
        creditStatus: "pro_forma",
      });
      expect(opened.prepayOrders).toBe(1);
    },
  );
});

layer(testLayer(RpcHandlers), { timeout: 60_000 })("empty pallets collected", (it) => {
  it("wait for a credit note or a reason, and count in the customer's balance", function* () {
    const { customerCode, order } = yield* customerWithStock;
    const { lineId } = yield* order;
    const bol = yield* rpc.createDespatch({
      customerCode,
      deliveryMethod: "carrier",
      palletCount: 5,
      lines: [{ salesOrderLineId: lineId, quantity: 10 }],
    });
    const { despatchNo } = bol;
    const invoiceNo = bol.invoiceNo!;
    const size = yield* fixtures.referenceCode("pallet_type", zz("PT"), {});
    const collect = (quantity: number) =>
      rpc.changeDelivery({
        despatchNo,
        outcome: "delivered",
        receiverName: "ZZ",
        note: "",
        emptyPallets: [{ code: size, quantity }],
      });
    const queue = rpc.workQueues({ asOf: today }).pipe(Effect.map((q) => q.palletsToCredit!));
    const record = rpc.recordDeliveryWithoutTrip({
      despatchNo,
      outcome: "delivered",
      receiverName: "ZZ",
      note: "",
      capturedAt: new Date(),
      idempotencyKey: `zz-pallets-${despatchNo}`,
      emptyPallets: [{ code: size, quantity: 3 }],
    });
    const more = yield* inSnapshot(
      Effect.gen(function* () {
        const start = yield* queue;
        yield* record;
        return (yield* queue) - start;
      }),
    );
    expect(more).toBe(1);
    yield* record;

    const waiting = rpc
      .pagePalletCollections({ customerCode, waiting: true })
      .pipe(Effect.map((page) => page.rows.map((c) => c.quantity)));
    const balance = rpc.listPalletBalances({ customerCode }).pipe(Effect.map((rows) => rows[0]!));
    expect(yield* waiting).toEqual([3]);
    expect(yield* balance).toMatchObject({ billed: 5, collected: 3, credited: 0, toCredit: 3 });

    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    const invoice = yield* rpc.getInvoice({ invoiceNo });
    const settle = (creditNoteNo: number | null, reason: string | null) =>
      rpc.settlePalletCollection({ despatchNo, creditNoteNo, reason });
    yield* settle(invoiceNo, null).pipe(refusedAs("ValidationFailed"));
    const credit = yield* rpc.createCreditNote({
      invoiceNo,
      narrative: "ZZ pallets returned",
      lines: [
        {
          invoiceLineId: invoice.lines.find((l) => l.description === "Pallets")!.id,
          quantity: 3,
        },
      ],
    });
    // Credited straight away, whether or not anybody links it.
    expect(yield* balance).toMatchObject({ credited: 3, toCredit: 3 });
    expect((yield* settle(credit.invoiceNo, null)).settled?.creditNoteNo).toBe(credit.invoiceNo);
    expect(yield* waiting).toEqual([]);
    expect(yield* balance).toMatchObject({ credited: 3, toCredit: 0 });

    // Two more were on the truck: what was decided was about three.
    yield* collect(5);
    expect(yield* waiting).toEqual([5]);
    yield* settle(null, "ZZ broken");
    expect(yield* waiting).toEqual([]);
    yield* settle(null, null);
    expect(yield* waiting).toEqual([5]);
  });

  it("ask for no credit once their BOL is cancelled", function* () {
    const { customerCode, order } = yield* customerWithStock;
    const { lineId } = yield* order;
    const size = yield* fixtures.referenceCode("pallet_type", zz("PT"), {});
    const { despatchNo } = yield* rpc.createDespatch({
      customerCode,
      deliveryMethod: "carrier",
      palletCount: 2,
      lines: [{ salesOrderLineId: lineId, quantity: 10 }],
    });
    yield* rpc.recordDeliveryWithoutTrip({
      despatchNo,
      outcome: "delivered",
      receiverName: "ZZ",
      note: "",
      capturedAt: new Date(),
      idempotencyKey: `zz-cancelled-pallets-${despatchNo}`,
      emptyPallets: [{ code: size, quantity: 3 }],
    });
    const waiting = rpc
      .pagePalletCollections({ customerCode, waiting: true })
      .pipe(Effect.map((page) => page.rows.length));
    expect(yield* waiting).toBe(1);
    yield* rpc.cancelDespatch({ despatchNo, reason: "ZZ never went" });
    expect(yield* waiting).toBe(0);
    const [balance] = yield* rpc.listPalletBalances({ customerCode });
    expect(balance?.toCredit ?? 0).toBe(0);
  });

  it("earn what the customer was billed for them, and nothing past that", function* () {
    const { customerCode, order } = yield* customerWithStock;
    const { lineId } = yield* order;
    const size = yield* fixtures.referenceCode("pallet_type", zz("PT"), {});
    /** A manual invoice for pallets, issued. */
    const bill = (quantity: number, price: number) =>
      Effect.gen(function* () {
        const { invoiceNo } = yield* rpc.createManualInvoice({
          customerCode,
          narrative: "ZZ pallets",
          lines: [{ description: "Pallets", quantity, price }],
        });
        yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
        return yield* rpc.getInvoice({ invoiceNo });
      });
    /** A BOL on which `quantity` came back, `hoursAgo`. */
    const collect = (quantity: number, hoursAgo: number) =>
      Effect.gen(function* () {
        const { despatchNo } = yield* rpc.createDespatch({
          customerCode,
          deliveryMethod: "carrier",
          palletCount: 0,
          lines: [{ salesOrderLineId: lineId, quantity: 1 }],
        });
        yield* rpc.recordDeliveryWithoutTrip({
          despatchNo,
          outcome: "delivered",
          receiverName: "ZZ",
          note: "",
          capturedAt: new Date(Date.now() - hoursAgo * 3_600_000),
          idempotencyKey: `zz-pallets-${despatchNo}`,
          emptyPallets: [{ code: size, quantity }],
        });
        return despatchNo;
      });
    const due = rpc
      .pagePalletCollections({ customerCode, waiting: true })
      .pipe(
        Effect.map(
          (page) =>
            new Map(
              page.rows.map((c) => [
                c.despatchNo,
                c.creditDue.map((d) => [d.invoiceNo, d.quantity, d.price, d.value]),
              ]),
            ),
        ),
      );

    const older = yield* collect(4, 5);
    expect((yield* due).get(older)).toEqual([]);

    const first = yield* bill(3, 12);
    const second = yield* bill(4, 15);
    const newer = yield* collect(6, 2);
    // The oldest billed go to the oldest collected; the last three were never billed.
    expect((yield* due).get(older)).toEqual([
      [first.invoiceNo, 3, 12, 36],
      [second.invoiceNo, 1, 15, 15],
    ]);
    expect((yield* due).get(newer)).toEqual([[second.invoiceNo, 3, 15, 45]]);
    const seen = yield* rpc.pagePalletCollections({ customerCode }).pipe(asRoles(["readonly"]));
    expect(seen.rows.flatMap((c) => c.creditDue.map((d) => d.price))).toEqual([null, null, null]);

    // Two credited already leave one of the first three.
    const credit = yield* rpc.createCreditNote({
      invoiceNo: first.invoiceNo,
      narrative: "ZZ pallets returned",
      lines: [{ invoiceLineId: first.lines[0]!.id, quantity: 2 }],
    });
    expect((yield* due).get(older)).toEqual([
      [first.invoiceNo, 1, 12, 12],
      [second.invoiceNo, 3, 15, 45],
    ]);
    // Dealt with by that credit note, it earns no more, and its two count once.
    yield* rpc.settlePalletCollection({
      despatchNo: older,
      creditNoteNo: credit.invoiceNo,
      reason: null,
    });
    expect((yield* due).get(newer)).toEqual([
      [first.invoiceNo, 1, 12, 12],
      [second.invoiceNo, 4, 15, 60],
    ]);
    const [balance] = yield* rpc.listPalletBalances({ customerCode });
    expect(balance).toMatchObject({ billed: 7, collected: 10, credited: 2, toCredit: 6 });
  });
});
