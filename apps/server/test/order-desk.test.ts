import { expect, layer } from "@effect/vitest";
import {
  CallOffRpcs,
  type CustomerCode,
  DespatchRpcs,
  InvoiceRpcs,
  type IsoDate,
  SalesOrderRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { CallOffHandlers } from "../src/sales/call-off-handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * The order desk's checks (docs/sales.md, "Customer POs" and "Price disputes"): the PO a customer
 * requires, one PO on two orders, typed prices, price holds, and changing an order as a whole.
 */

const DUE = "2033-03-04" as IsoDate;

const clients = Effect.all({
  orders: RpcTest.makeClient(SalesOrderRpcs),
  callOffs: RpcTest.makeClient(CallOffRpcs),
  despatch: RpcTest.makeClient(DespatchRpcs),
  invoices: RpcTest.makeClient(InvoiceRpcs),
});

/** A customer that can be invoiced, asking for a PO on every order when `poRequired`. */
const buyer = (poRequired = false) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const code = yield* fixtures.customer(zz("C"), { name: "ZZ Buyer", taxCode });
    yield* sql`UPDATE customers SET po_required = ${poRequired} WHERE code = ${code}`.pipe(
      Effect.orDie,
    );
    return code as CustomerCode;
  });

/** An order for 1000 of a new item of the customer's, at its quoted 1.50 unless `price`. */
const order = (
  customerCode: string,
  options: { price?: number; priceReason?: string; customerPo?: string; orderNo?: number } = {},
) =>
  Effect.gen(function* () {
    const { orders } = yield* clients;
    const { specNo } = yield* fixtures.spec(customerCode);
    const { customerPo, ...rest } = options;
    return yield* orders.createOrderFromSpec({
      specNo,
      quantity: 1000,
      dueOn: DUE,
      ...rest,
      ...(customerPo === undefined ? {} : { customerPo }),
    });
  });

type Line = Effect.Success<ReturnType<typeof order>>["line"];

/** Makes and ships the lines on one BOL, whose pending invoice comes back. */
const ship = (customerCode: CustomerCode, lines: ReadonlyArray<Line>, quantity = 1000) =>
  Effect.gen(function* () {
    const { despatch, invoices } = yield* clients;
    const ledger = yield* StockLedger;
    for (const line of lines) {
      yield* ledger.receive({
        type: "production_receipt",
        partId: line.partId,
        quantity,
        unitCost: 0.4,
        reference: "test stock",
        worksOrderNo: line.worksOrderNo,
      });
    }
    const note = yield* despatch.createDespatch({
      customerCode,
      despatchDate: DUE,
      lines: lines.map((l) => ({ salesOrderLineId: l.id, quantity })),
    });
    return yield* invoices.getInvoice({ invoiceNo: note.invoiceNo! });
  });

layer(
  testLayer(Layer.mergeAll(SalesOrderHandlers, CallOffHandlers, DespatchHandlers, InvoiceHandlers)),
)("order desk", (it) => {
  it.effect("does not issue an invoice missing a required PO without a reason", () =>
    Effect.gen(function* () {
      const { invoices } = yield* clients;
      const strict = yield* buyer(true);
      const missing = yield* ship(strict, [(yield* order(strict)).line]);
      const given = yield* ship(strict, [(yield* order(strict, { customerPo: "ZZ-1" })).line]);
      const easy = yield* buyer();
      const optional = yield* ship(easy, [(yield* order(easy)).line]);
      expect([missing.poMissing, given.poMissing, optional.poMissing]).toEqual([
        true,
        false,
        false,
      ]);

      // One without its PO keeps the whole batch back.
      const invoiceNos = [given.invoiceNo, missing.invoiceNo, optional.invoiceNo];
      const refused = yield* invoices.issueInvoices({ invoiceNos }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", key: String(missing.invoiceNo) });
      const untouched = yield* invoices.getInvoice({ invoiceNo: given.invoiceNo });
      expect(untouched.status).toBe("pending");

      const issued = yield* invoices.issueInvoices({
        invoiceNos,
        withoutPoReason: "ZZ none needed, by phone",
      });
      const byNo = new Map(issued.map((i) => [i.invoiceNo, i]));
      expect(byNo.get(missing.invoiceNo)).toMatchObject({
        status: "issued",
        poMissing: false,
        poWaived: { reason: "ZZ none needed, by phone" },
      });
      // The reason is only for the one that needed it.
      expect(byNo.get(given.invoiceNo)?.poWaived).toBeNull();
      expect(byNo.get(optional.invoiceNo)?.poWaived).toBeNull();
    }),
  );

  it.effect("puts a PO that came after shipping on the invoices not issued yet, when asked", () =>
    Effect.gen(function* () {
      const { orders, invoices } = yield* clients;
      const customer = yield* buyer(true);
      const first = yield* order(customer);
      const orderNo = first.order.orderNo;
      const pending = yield* ship(customer, [first.line]);
      expect((yield* orders.getSalesOrder({ orderNo })).pendingInvoiceNos).toEqual([
        pending.invoiceNo,
      ]);

      // Only on the order: the invoice stays as it was raised.
      yield* orders.updateSalesOrder({ orderNo, customerPo: "ZZ-A" });
      expect((yield* invoices.getInvoice({ invoiceNo: pending.invoiceNo })).customerPo).toBe("");

      yield* orders.updateSalesOrder({
        orderNo,
        customerPo: "ZZ-B",
        updatePendingInvoices: true,
      });
      const updated = yield* invoices.getInvoice({ invoiceNo: pending.invoiceNo });
      expect(updated).toMatchObject({ customerPo: "ZZ-B", poMissing: false });
      expect(updated.lines.map((l) => l.customerPo)).toEqual(["ZZ-B"]);

      // An issued invoice is final.
      yield* invoices.issueInvoices({ invoiceNos: [pending.invoiceNo] });
      yield* orders.updateSalesOrder({
        orderNo,
        customerPo: "ZZ-C",
        updatePendingInvoices: true,
      });
      const issued = yield* invoices.getInvoice({ invoiceNo: pending.invoiceNo });
      expect(issued.customerPo).toBe("ZZ-B");
      expect((yield* orders.getSalesOrder({ orderNo })).pendingInvoiceNos).toEqual([]);
    }),
  );

  it.effect("updates only its own lines on an invoice of several orders", () =>
    Effect.gen(function* () {
      const { orders, invoices } = yield* clients;
      const customer = yield* buyer(true);
      const one = yield* order(customer);
      const two = yield* order(customer, { customerPo: "ZZ-OWN" });
      const { invoiceNo } = yield* ship(customer, [one.line, two.line]);
      yield* orders.updateSalesOrder({
        orderNo: one.order.orderNo,
        customerPo: "ZZ-LATE",
        updatePendingInvoices: true,
      });
      const invoice = yield* invoices.getInvoice({ invoiceNo });
      expect(new Map(invoice.lines.map((l) => [l.orderNo, l.customerPo]))).toEqual(
        new Map([
          [one.order.orderNo, "ZZ-LATE"],
          [two.order.orderNo, "ZZ-OWN"],
        ]),
      );
      expect(invoice.poMissing).toBe(false);
    }),
  );

  it.effect("finds the customer's other live orders with the same PO", () =>
    Effect.gen(function* () {
      const { orders } = yield* clients;
      const customer = yield* buyer();
      const other = yield* buyer();
      const kept = yield* order(customer, { customerPo: "ZZ-PO 7" });
      const cancelled = yield* order(customer, { customerPo: "ZZ-PO 7" });
      yield* orders.cancelSalesOrder({ orderNo: cancelled.order.orderNo });
      yield* order(other, { customerPo: "ZZ-PO 7" });

      const typed = { customerCode: customer, customerPo: " zz-po 7 " };
      const found = yield* orders.listOrdersWithPo(typed);
      expect(found.map((o) => o.orderNo)).toEqual([kept.order.orderNo]);
      const self = yield* orders.listOrdersWithPo({
        ...typed,
        exceptOrderNo: kept.order.orderNo,
      });
      expect(self).toEqual([]);
    }),
  );

  it.effect("holds an order's invoices, or one invoice, until the price dispute is cleared", () =>
    Effect.gen(function* () {
      const { orders, invoices } = yield* clients;
      const customer = yield* buyer();
      const { order: held, line } = yield* order(customer);
      const { orderNo } = held;
      const onHold = yield* orders.setOrderPriceHold({ orderNo, reason: "ZZ wants 1.40" });
      expect(onHold.priceHold).toMatchObject({ reason: "ZZ wants 1.40" });

      // Goods still ship; the invoice they raise waits.
      const { invoiceNo } = yield* ship(customer, [line]);
      const waiting = yield* invoices.getInvoice({ invoiceNo });
      expect(waiting).toMatchObject({ priceHold: null, heldOrderNos: [orderNo] });
      const byOrder = yield* invoices.issueInvoices({ invoiceNos: [invoiceNo] }).pipe(Effect.flip);
      expect(byOrder).toMatchObject({ _tag: "InvalidState" });

      yield* invoices.setInvoicePriceHold({ invoiceNo, reason: "ZZ line 1" });
      const cleared = yield* orders.setOrderPriceHold({ orderNo, reason: null });
      expect(cleared.priceHold).toBeNull();
      const byInvoice = yield* invoices
        .issueInvoices({ invoiceNos: [invoiceNo] })
        .pipe(Effect.flip);
      expect(byInvoice).toMatchObject({ _tag: "InvalidState" });

      yield* invoices.setInvoicePriceHold({ invoiceNo, reason: null });
      const [issued] = yield* invoices.issueInvoices({ invoiceNos: [invoiceNo] });
      expect(issued?.status).toBe("issued");

      // Issued, it is too late to hold; the credit note that settles it is never held.
      const late = yield* invoices
        .setInvoicePriceHold({ invoiceNo, reason: "ZZ" })
        .pipe(Effect.flip);
      expect(late._tag).toBe("InvalidState");
      yield* orders.setOrderPriceHold({ orderNo, reason: "ZZ again" });
      const credit = yield* invoices.createCreditNote({
        invoiceNo,
        narrative: "ZZ price",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: waiting.lines[0]!.id, quantity: 1000, price: 0.1 }],
      });
      const [settled] = yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo] });
      expect(settled?.status).toBe("issued");
    }),
  );

  it.effect("finds an order in the list by a PO given for one of its lines", () =>
    Effect.gen(function* () {
      const { orders } = yield* clients;
      const customer = yield* buyer();
      const first = yield* order(customer, { customerPo: "ZZ-HEAD" });
      const orderNo = first.order.orderNo;
      yield* order(customer, { customerPo: "ZZ-OTHER" });
      yield* order(customer, { orderNo, customerPo: "ZZ-LINE/7" });
      const found = (search: string) =>
        orders
          .pageSalesOrders({ customerCode: customer, search, limit: 50 })
          .pipe(Effect.map((page) => page.rows.map((o) => o.orderNo)));
      expect(yield* found("zz-line/7")).toEqual([orderNo]);
      expect(yield* found("ZZ-HEAD")).toEqual([orderNo]);
    }),
  );

  it.effect("marks a price typed only when nothing on file gives it", () =>
    Effect.gen(function* () {
      const { orders } = yield* clients;
      const customer = yield* buyer();
      const onFile = yield* order(customer, { price: 1.5 });
      const typed = yield* order(customer, { price: 1.45, priceReason: "ZZ agreed" });
      expect([onFile.line.priceSource, typed.line.priceSource]).toEqual(["break", "manual"]);

      const flagged = (priceFlags: ReadonlyArray<"typed" | "held">) =>
        orders
          .pageSalesOrders({ customerCode: customer, priceFlags, limit: 50 })
          .pipe(Effect.map((page) => page.rows.map((o) => o.orderNo)));
      expect(yield* flagged(["typed"])).toEqual([typed.order.orderNo]);
      yield* orders.setOrderPriceHold({ orderNo: onFile.order.orderNo, reason: "ZZ" });
      expect(yield* flagged(["held"])).toEqual([onFile.order.orderNo]);
      expect(new Set(yield* flagged(["typed", "held"]))).toEqual(
        new Set([onFile.order.orderNo, typed.order.orderNo]),
      );
    }),
  );

  it.effect("lets whoever enters orders price a line, but not over a price awaiting approval", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { orders } = yield* clients;
      const customer = yield* buyer();
      const { line } = yield* order(customer);
      const sales = asRoles(["sales"]);

      const typed = yield* orders
        .amendOrderLine({ lineId: line.id, priceOption: "set", price: 1.7 })
        .pipe(sales);
      expect(typed.lines[0]).toMatchObject({ price: 1.7, priceSource: "manual" });
      const again = yield* orders
        .amendOrderLine({ lineId: line.id, quantity: 500, priceOption: "reprice" })
        .pipe(sales);
      expect(again.lines[0]).toMatchObject({ price: 2, priceSource: "break" });

      yield* sql`
        INSERT INTO order_line_price_changes (sales_order_line_id, line_no, from_part_no,
          to_part_id, old_price, new_price, price_source)
        VALUES (${line.id}, ${line.lineNo}, ${line.partNo}, ${line.partId}, 2, 2.5, 'break')
      `.pipe(Effect.orDie);
      const change = { lineId: line.id, priceOption: "set", price: 1.9, note: "ZZ" } as const;
      const refused = yield* orders.amendOrderLine(change).pipe(sales, Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "prices.edit" });
      const approver = yield* orders.amendOrderLine(change).pipe(asRoles(["sales", "estimating"]));
      expect(approver.lines[0]?.price).toBe(1.9);
    }),
  );

  it.effect("cancels every open line of an order, or none", () =>
    Effect.gen(function* () {
      const { orders } = yield* clients;
      const customer = yield* buyer();
      const first = yield* order(customer);
      const { orderNo } = first.order;
      const second = yield* order(customer, { orderNo });

      yield* ship(customer, [second.line], 400);
      const refused = yield* orders.cancelSalesOrder({ orderNo }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect((refused as { message: string }).message).toContain(`Line ${second.line.lineNo}`);
      const kept = yield* orders.getSalesOrder({ orderNo });
      expect(kept.lines.map((l) => l.status)).toEqual(["open", "open"]);

      // What shipped stays; the rest goes, and the order is complete.
      yield* orders.amendOrderLine({ lineId: second.line.id, quantity: 400 });
      const cancelled = yield* orders.cancelSalesOrder({ orderNo, madeStock: "waste" });
      expect(cancelled.status).toBe("complete");
      expect(cancelled.lines.map((l) => l.status)).toEqual(["cancelled", "complete"]);

      const whole = yield* order(customer);
      const gone = yield* orders.cancelSalesOrder({ orderNo: whole.order.orderNo });
      expect(gone.status).toBe("cancelled");
      // Cancelled again, it says that it is.
      const again = yield* orders
        .cancelSalesOrder({ orderNo: whole.order.orderNo })
        .pipe(Effect.flip);
      expect(again).toMatchObject({
        message: `Order ${whole.order.orderNo} is already cancelled`,
      });
      const sql = yield* SqlClient.SqlClient;
      const jobs = yield* sql<{ status: string }>`
        SELECT status FROM works_orders WHERE wo_no = ${whole.line.worksOrderNo}
      `.pipe(Effect.orDie);
      expect(jobs).toEqual([{ status: "cancelled" }]);
    }),
  );

  it.effect("moves an order of stock items to another customer, at that customer's prices", () =>
    // Only one account is the house account: other test files must not see this one.
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { orders } = yield* clients;
        yield* sql`UPDATE customers SET house_account = false WHERE house_account`;
        const house = yield* fixtures.customer(zz("H"));
        yield* sql`UPDATE customers SET house_account = true WHERE code = ${house}`;
        const { specNo } = yield* fixtures.spec(house);
        const wrong = yield* buyer();
        const right = yield* buyer();
        const stockLine = { specNo, customerCode: wrong, quantity: 1000, dueOn: DUE };
        const { order: made, line } = yield* orders.createOrderFromSpec(stockLine);
        const { orderNo } = made;
        yield* orders.createOrderFromSpec({
          ...stockLine,
          orderNo,
          price: 1.33,
          priceReason: "ZZ agreed",
        });
        const [price] = yield* sql<{ id: number }>`
          INSERT INTO customer_prices (customer_code, part_id) VALUES (${right}, ${line.partId})
          RETURNING id
        `;
        yield* sql`
          INSERT INTO customer_price_bands (customer_price_id, from_qty, price_each)
          VALUES (${price!.id}, 0, 1.2)
        `;
        yield* sql`
          UPDATE spec_qty_breaks SET price_each = NULL WHERE spec_version_id IN
            (SELECT v.id FROM spec_versions v JOIN specs s ON s.id = v.spec_id
             WHERE s.item_no = ${specNo})
        `;
        yield* sql`
          INSERT INTO status_links (token_hash, token_hint, customer_code, order_no)
          VALUES (encode(sha256(${wrong}::bytea), 'hex'), 'ZZZZ', ${wrong}, ${orderNo})
        `;
        const [theirs] = yield* sql<{ id: number }>`
          INSERT INTO contacts (customer_code, surname) VALUES (${wrong}, 'ZZ Buyer') RETURNING id
        `;
        yield* orders.updateSalesOrder({ orderNo, contactId: theirs!.id });
        yield* orders.markOrderAcknowledgementSent({ orderNo });

        const moved = yield* orders.changeOrderCustomer({ orderNo, customerCode: right });
        expect(moved).toMatchObject({ customerCode: right, ackSentAt: null, contactId: null });
        // The price on file follows the customer; the typed one was agreed for this order.
        expect(moved.lines.map((l) => [l.price, l.priceSource])).toEqual([
          [1.2, "band"],
          [1.33, "manual"],
        ]);
        const links = yield* sql<{ open: boolean }>`
          SELECT revoked_at IS NULL AS open FROM status_links WHERE order_no = ${orderNo}
        `;
        expect(links).toEqual([{ open: false }]);
      }).pipe(Effect.catchTag("SqlError", Effect.die)),
    ),
  );

  it.effect("keeps an order's customer when an item isn't theirs or goods have shipped", () =>
    Effect.gen(function* () {
      const { orders } = yield* clients;
      const customer = yield* buyer();
      const other = yield* buyer();
      const { order: made, line } = yield* order(customer);
      const change = { orderNo: made.orderNo, customerCode: other };
      const notTheirs = yield* orders.changeOrderCustomer(change).pipe(Effect.flip);
      expect(notTheirs).toMatchObject({ _tag: "ValidationFailed" });
      expect((notTheirs as { message: string }).message).toContain(line.partNo);

      // A complaint names it: the two must stay the same customer's.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO complaints (customer_code, order_no, reason_code, raised_on)
        VALUES (${customer}, ${made.orderNo}, 'LATE', ${DUE})
      `.pipe(Effect.orDie);
      const complained = yield* orders.changeOrderCustomer(change).pipe(Effect.flip);
      expect((complained as { message: string }).message).toMatch(
        new RegExp(`^Complaint \\d+ names order ${made.orderNo}, `),
      );

      yield* ship(customer, [line], 400);
      const shipped = yield* orders.changeOrderCustomer(change).pipe(Effect.flip);
      expect(shipped).toMatchObject({ _tag: "InvalidState" });
      expect((yield* orders.getSalesOrder({ orderNo: made.orderNo })).customerCode).toBe(customer);
    }),
  );

  it.effect("prints the schedule on the acknowledgement and the release on the invoice", () =>
    Effect.gen(function* () {
      const { orders, callOffs } = yield* clients;
      const customer = yield* buyer();
      const { order: made, line } = yield* order(customer);
      const { orderNo } = made;
      yield* orders.updateOrderLine({ lineId: line.id, deliveryRef: "ZZ-REL 9", rush: true });
      yield* orders.markOrderAcknowledgementSent({ orderNo });
      expect((yield* orders.getSalesOrder({ orderNo })).ackChangedSinceSent).toBe(false);

      // The schedule is part of what the customer was told.
      yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [
          { dueOn: "2033-04-01" as IsoDate, quantity: 600, reference: "ZZ-B" },
          { dueOn: DUE, quantity: 400, reference: "ZZ-A" },
        ],
      });
      expect((yield* orders.getSalesOrder({ orderNo })).ackChangedSinceSent).toBe(true);
      const ack = yield* orders.getOrderAcknowledgement({ orderNo });
      expect(ack.lines[0]).toMatchObject({
        deliveryRef: "ZZ-REL 9",
        rush: true,
        callOffs: [
          { seq: 1, dueOn: DUE, quantity: 400, reference: "ZZ-A" },
          { seq: 2, dueOn: "2033-04-01", quantity: 600, reference: "ZZ-B" },
        ],
      });

      const plain = yield* order(customer);
      yield* orders.updateOrderLine({ lineId: plain.line.id, deliveryRef: "ZZ-REL 10" });
      const invoice = yield* ship(customer, [plain.line]);
      expect(invoice.lines.map((l) => l.deliveryRef)).toEqual(["ZZ-REL 10"]);
    }),
  );
});
