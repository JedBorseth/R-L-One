import { expect, layer } from "@effect/vitest";
import { businessDate, type CustomerCode, type IsoDate, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, inSnapshot, testLayer, zz } from "./support.ts";

/**
 * What accounts are asked to act on before and after goods ship: orders paid for first
 * (docs/sales.md, "Prepayment") and empty pallets collected (docs/empty-pallets.md).
 */

const makeClient = RpcTest.makeClient(RlOneRpcs);
const today = businessDate();

/** A customer with stock to ship, and a way to enter orders of 10 at $2 for it. */
const customerWithStock = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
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
  it.effect("holds a new customer's first orders until a payment is recorded", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { customerCode, order } = yield* customerWithStock;
      const ship = (lineId: number) =>
        client.createDespatch({
          customerCode,
          lines: [{ salesOrderLineId: lineId, quantity: 5 }],
        });
      const first = yield* order;
      yield* ship(first.lineId);

      const customer = yield* client.updateCustomer({
        code: customerCode,
        creditStatus: "pro_forma",
        prepayOrders: 2,
      });
      expect(customer).toMatchObject({ prepaysNextOrder: true });
      const second = yield* order;
      const third = yield* order;
      expect((yield* client.getCustomer({ code: customerCode })).prepaysNextOrder).toBe(false);

      const refused = yield* ship(second.lineId).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", key: String(second.orderNo) });
      const lines = yield* client.listDespatchableLines({ customerCode });
      expect(lines.map((l) => [l.orderNo, l.prepaymentDue])).toEqual([
        [first.orderNo, true],
        [second.orderNo, true],
        [third.orderNo, false],
      ]);
      yield* ship(third.lineId);
      const unpaid = client
        .pageSalesOrders({ customerCode, priceFlags: ["unpaid"] })
        .pipe(Effect.map((page) => page.rows.map((o) => o.orderNo).sort()));
      expect(yield* unpaid).toEqual([first.orderNo, second.orderNo]);

      const pay = (input: { amount: number; receivedOn?: IsoDate; note?: string }) =>
        client.recordOrderPayment({ orderNo: second.orderNo, receivedOn: today, ...input });
      const seller = yield* pay({ amount: 20 }).pipe(asRoles(["sales"]), Effect.flip);
      expect(seller._tag).toBe("Forbidden");
      expect((yield* pay({ amount: 0 }).pipe(Effect.flip))._tag).toBe("ValidationFailed");
      const ahead = pay({ amount: 20, receivedOn: "2099-01-02" as IsoDate });
      expect((yield* ahead.pipe(Effect.flip))._tag).toBe("ValidationFailed");

      const paid = yield* pay({ amount: 20 });
      expect(paid.prepayment).toMatchObject({
        required: true,
        due: false,
        payments: [{ receivedOn: today, amount: 20 }],
      });
      // The amount is a price: it is kept from staff who don't see them.
      const seen = yield* client
        .getSalesOrder({ orderNo: second.orderNo })
        .pipe(asRoles(["shopfloor"]));
      expect(seen.prepayment?.payments.map((p) => p.amount)).toEqual([null]);
      yield* ship(second.lineId);

      // Recorded by mistake: what is left of the order waits again.
      const removed = yield* client.removeOrderPayment({
        paymentId: paid.prepayment!.payments[0]!.id,
        reason: "ZZ bounced",
      });
      expect(removed.prepayment).toMatchObject({ due: true, payments: [] });
      expect((yield* ship(second.lineId).pipe(Effect.flip))._tag).toBe("InvalidState");

      // Without a number every order waits; off pro forma, none does.
      yield* client.updateCustomer({ code: customerCode, prepayOrders: null });
      expect(yield* unpaid).toEqual([first.orderNo, second.orderNo, third.orderNo]);
      yield* client.updateCustomer({ code: customerCode, creditStatus: "clear" });
      expect(yield* unpaid).toEqual([]);
      yield* ship(second.lineId);
    }),
  );

  it.effect("gives an account put on pro forma the company's number, unless it is told one", () =>
    inSnapshot(
      Effect.gen(function* () {
        const client = yield* makeClient;
        const put = (code: CustomerCode, prepayOrders?: number | null) =>
          client
            .updateCustomer({
              code,
              creditStatus: "pro_forma",
              ...(prepayOrders === undefined ? {} : { prepayOrders }),
            })
            .pipe(Effect.map((c) => c.prepayOrders));
        const account = Effect.suspend(() => fixtures.customer(zz("C"))).pipe(
          Effect.map((code) => code as CustomerCode),
        );
        expect((yield* client.getCompanySettings()).prepayOrdersDefault).toBe(2);
        const code = yield* account;
        expect(yield* put(code)).toBe(2);
        // Emptied on purpose it is every order, and saving the status again leaves it so.
        yield* client.updateCustomer({ code, prepayOrders: null });
        expect(yield* put(code)).toBeNull();
        expect(yield* put(yield* account, null)).toBeNull();

        yield* client.updateCompanySettings({ prepayOrdersDefault: 1 });
        expect(yield* put(yield* account)).toBe(1);
        const opened = yield* client.createCustomer({
          code: zz("C") as CustomerCode,
          name: "ZZ New",
          creditStatus: "pro_forma",
        });
        expect(opened.prepayOrders).toBe(1);
      }),
    ),
  );
});

layer(testLayer(RpcHandlers), { timeout: 60_000 })("empty pallets collected", (it) => {
  it.effect("wait for a credit note or a reason, and count in the customer's balance", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { customerCode, order } = yield* customerWithStock;
      const { lineId } = yield* order;
      const bol = yield* client.createDespatch({
        customerCode,
        deliveryMethod: "carrier",
        palletCount: 5,
        lines: [{ salesOrderLineId: lineId, quantity: 10 }],
      });
      const { despatchNo } = bol;
      const invoiceNo = bol.invoiceNo!;
      const size = yield* fixtures.referenceCode("pallet_type", zz("PT"), {});
      const collect = (quantity: number) =>
        client.changeDelivery({
          despatchNo,
          outcome: "delivered",
          receiverName: "ZZ",
          note: "",
          emptyPallets: [{ code: size, quantity }],
        });
      const queue = client.workQueues({ asOf: today }).pipe(Effect.map((q) => q.palletsToCredit!));
      const record = client.recordDeliveryWithoutTrip({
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

      const waiting = client
        .pagePalletCollections({ customerCode, waiting: true })
        .pipe(Effect.map((page) => page.rows.map((c) => c.quantity)));
      const balance = client
        .listPalletBalances({ customerCode })
        .pipe(Effect.map((rows) => rows[0]!));
      expect(yield* waiting).toEqual([3]);
      expect(yield* balance).toMatchObject({ billed: 5, collected: 3, credited: 0, toCredit: 3 });

      yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
      const invoice = yield* client.getInvoice({ invoiceNo });
      const settle = (creditNoteNo: number | null, reason: string | null) =>
        client.settlePalletCollection({ despatchNo, creditNoteNo, reason });
      expect((yield* settle(invoiceNo, null).pipe(Effect.flip))._tag).toBe("ValidationFailed");
      const credit = yield* client.createCreditNote({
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
    }),
  );

  it.effect("earn what the customer was billed for them, and nothing past that", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { customerCode, order } = yield* customerWithStock;
      const { lineId } = yield* order;
      const size = yield* fixtures.referenceCode("pallet_type", zz("PT"), {});
      /** A manual invoice for pallets, issued. */
      const bill = (quantity: number, price: number) =>
        Effect.gen(function* () {
          const { invoiceNo } = yield* client.createManualInvoice({
            customerCode,
            narrative: "ZZ pallets",
            lines: [{ description: "Pallets", quantity, price }],
          });
          yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
          return yield* client.getInvoice({ invoiceNo });
        });
      /** A BOL on which `quantity` came back, `hoursAgo`. */
      const collect = (quantity: number, hoursAgo: number) =>
        Effect.gen(function* () {
          const { despatchNo } = yield* client.createDespatch({
            customerCode,
            deliveryMethod: "carrier",
            palletCount: 0,
            lines: [{ salesOrderLineId: lineId, quantity: 1 }],
          });
          yield* client.recordDeliveryWithoutTrip({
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
      const due = client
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
      const seen = yield* client
        .pagePalletCollections({ customerCode })
        .pipe(asRoles(["readonly"]));
      expect(seen.rows.flatMap((c) => c.creditDue.map((d) => d.price))).toEqual([null, null, null]);

      // Two credited already leave one of the first three.
      const credit = yield* client.createCreditNote({
        invoiceNo: first.invoiceNo,
        narrative: "ZZ pallets returned",
        lines: [{ invoiceLineId: first.lines[0]!.id, quantity: 2 }],
      });
      expect((yield* due).get(older)).toEqual([
        [first.invoiceNo, 1, 12, 12],
        [second.invoiceNo, 3, 15, 45],
      ]);
      // Dealt with by that credit note, it earns no more, and its two count once.
      yield* client.settlePalletCollection({
        despatchNo: older,
        creditNoteNo: credit.invoiceNo,
        reason: null,
      });
      expect((yield* due).get(newer)).toEqual([
        [first.invoiceNo, 1, 12, 12],
        [second.invoiceNo, 4, 15, 60],
      ]);
      const [balance] = yield* client.listPalletBalances({ customerCode });
      expect(balance).toMatchObject({ billed: 7, collected: 10, credited: 2, toCredit: 6 });
    }),
  );
});
