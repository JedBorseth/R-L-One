import { expect } from "@effect/vitest";
import type { CustomerCode, IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { CallOffHandlers } from "../src/sales/call-off-handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import {
  asRoles,
  fixtures,
  layer,
  refusedAs,
  rolledBack,
  rpc,
  sql,
  testLayer,
  zz,
} from "./support.ts";

/**
 * The order desk's checks (docs/sales.md, "Customer POs" and "Price disputes"): the PO a customer
 * requires, one PO on two orders, typed prices, price holds, and changing an order as a whole.
 */

const DUE = "2033-03-04" as IsoDate;

/** A customer that can be invoiced, asking for a PO on every order when `poRequired`. */
const buyer = (poRequired = false) =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const code = yield* fixtures.customer(zz("C"), { name: "ZZ Buyer", taxCode });
    yield* sql`UPDATE customers SET po_required = ${poRequired} WHERE code = ${code}`;
    return code as CustomerCode;
  });

/** An order for 1000 of a new item of the customer's, at its quoted 1.50 unless `price`. */
const order = (
  customerCode: string,
  options: { price?: number; priceReason?: string; customerPo?: string; orderNo?: number } = {},
) =>
  Effect.gen(function* () {
    const { specNo } = yield* fixtures.spec(customerCode);
    const { customerPo, ...rest } = options;
    return yield* rpc.createOrderFromSpec({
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
    const note = yield* rpc.createDespatch({
      customerCode,
      despatchDate: DUE,
      lines: lines.map((l) => ({ salesOrderLineId: l.id, quantity })),
    });
    return yield* rpc.getInvoice({ invoiceNo: note.invoiceNo! });
  });

layer(
  testLayer(Layer.mergeAll(SalesOrderHandlers, CallOffHandlers, DespatchHandlers, InvoiceHandlers)),
)("order desk", (it) => {
  it("does not issue an invoice missing a required PO without a reason", function* () {
    const strict = yield* buyer(true);
    const missing = yield* ship(strict, [(yield* order(strict)).line]);
    const given = yield* ship(strict, [(yield* order(strict, { customerPo: "ZZ-1" })).line]);
    const easy = yield* buyer();
    const optional = yield* ship(easy, [(yield* order(easy)).line]);
    expect([missing.poMissing, given.poMissing, optional.poMissing]).toEqual([true, false, false]);

    // One without its PO keeps the whole batch back.
    const invoiceNos = [given.invoiceNo, missing.invoiceNo, optional.invoiceNo];
    yield* rpc
      .issueInvoices({ invoiceNos })
      .pipe(refusedAs("InvalidState", { key: String(missing.invoiceNo) }));
    const untouched = yield* rpc.getInvoice({ invoiceNo: given.invoiceNo });
    expect(untouched.status).toBe("pending");

    const issued = yield* rpc.issueInvoices({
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
  });

  it("puts a PO that came after shipping on the invoices not issued yet, when asked", function* () {
    const customer = yield* buyer(true);
    const first = yield* order(customer);
    const orderNo = first.order.orderNo;
    const pending = yield* ship(customer, [first.line]);
    expect((yield* rpc.getSalesOrder({ orderNo })).pendingInvoiceNos).toEqual([pending.invoiceNo]);

    // Only on the order: the invoice stays as it was raised.
    yield* rpc.updateSalesOrder({ orderNo, customerPo: "ZZ-A" });
    expect((yield* rpc.getInvoice({ invoiceNo: pending.invoiceNo })).customerPo).toBe("");

    yield* rpc.updateSalesOrder({
      orderNo,
      customerPo: "ZZ-B",
      updatePendingInvoices: true,
    });
    const updated = yield* rpc.getInvoice({ invoiceNo: pending.invoiceNo });
    expect(updated).toMatchObject({ customerPo: "ZZ-B", poMissing: false });
    expect(updated.lines.map((l) => l.customerPo)).toEqual(["ZZ-B"]);

    // An issued invoice is final.
    yield* rpc.issueInvoices({ invoiceNos: [pending.invoiceNo] });
    yield* rpc.updateSalesOrder({
      orderNo,
      customerPo: "ZZ-C",
      updatePendingInvoices: true,
    });
    const issued = yield* rpc.getInvoice({ invoiceNo: pending.invoiceNo });
    expect(issued.customerPo).toBe("ZZ-B");
    expect((yield* rpc.getSalesOrder({ orderNo })).pendingInvoiceNos).toEqual([]);
  });

  it("updates only its own lines on an invoice of several orders", function* () {
    const customer = yield* buyer(true);
    const one = yield* order(customer);
    const two = yield* order(customer, { customerPo: "ZZ-OWN" });
    const { invoiceNo } = yield* ship(customer, [one.line, two.line]);
    yield* rpc.updateSalesOrder({
      orderNo: one.order.orderNo,
      customerPo: "ZZ-LATE",
      updatePendingInvoices: true,
    });
    const invoice = yield* rpc.getInvoice({ invoiceNo });
    expect(new Map(invoice.lines.map((l) => [l.orderNo, l.customerPo]))).toEqual(
      new Map([
        [one.order.orderNo, "ZZ-LATE"],
        [two.order.orderNo, "ZZ-OWN"],
      ]),
    );
    expect(invoice.poMissing).toBe(false);
  });

  it("finds the customer's other live orders with the same PO", function* () {
    const customer = yield* buyer();
    const other = yield* buyer();
    const kept = yield* order(customer, { customerPo: "ZZ-PO 7" });
    const cancelled = yield* order(customer, { customerPo: "ZZ-PO 7" });
    yield* rpc.cancelSalesOrder({ orderNo: cancelled.order.orderNo });
    yield* order(other, { customerPo: "ZZ-PO 7" });

    const typed = { customerCode: customer, customerPo: " zz-po 7 " };
    const found = yield* rpc.listOrdersWithPo(typed);
    expect(found.map((o) => o.orderNo)).toEqual([kept.order.orderNo]);
    const self = yield* rpc.listOrdersWithPo({
      ...typed,
      exceptOrderNo: kept.order.orderNo,
    });
    expect(self).toEqual([]);
  });

  it("holds an order's invoices, or one invoice, until the price dispute is cleared", function* () {
    const customer = yield* buyer();
    const { order: held, line } = yield* order(customer);
    const { orderNo } = held;
    const onHold = yield* rpc.setOrderPriceHold({ orderNo, reason: "ZZ wants 1.40" });
    expect(onHold.priceHold).toMatchObject({ reason: "ZZ wants 1.40" });

    // Goods still ship; the invoice they raise waits.
    const { invoiceNo } = yield* ship(customer, [line]);
    const waiting = yield* rpc.getInvoice({ invoiceNo });
    expect(waiting).toMatchObject({ priceHold: null, heldOrderNos: [orderNo] });
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] }).pipe(refusedAs("InvalidState"));

    yield* rpc.setInvoicePriceHold({ invoiceNo, reason: "ZZ line 1" });
    const cleared = yield* rpc.setOrderPriceHold({ orderNo, reason: null });
    expect(cleared.priceHold).toBeNull();
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] }).pipe(refusedAs("InvalidState"));

    yield* rpc.setInvoicePriceHold({ invoiceNo, reason: null });
    const [issued] = yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    expect(issued?.status).toBe("issued");

    // Issued, it is too late to hold; the credit note that settles it is never held.
    yield* rpc.setInvoicePriceHold({ invoiceNo, reason: "ZZ" }).pipe(refusedAs("InvalidState"));
    yield* rpc.setOrderPriceHold({ orderNo, reason: "ZZ again" });
    const credit = yield* rpc.createCreditNote({
      invoiceNo,
      narrative: "ZZ price",
      goodsBack: "not_returned",
      lines: [{ invoiceLineId: waiting.lines[0]!.id, quantity: 1000, price: 0.1 }],
    });
    const [settled] = yield* rpc.issueInvoices({ invoiceNos: [credit.invoiceNo] });
    expect(settled?.status).toBe("issued");
  });

  it("finds an order in the list by a PO given for one of its lines", function* () {
    const customer = yield* buyer();
    const first = yield* order(customer, { customerPo: "ZZ-HEAD" });
    const orderNo = first.order.orderNo;
    yield* order(customer, { customerPo: "ZZ-OTHER" });
    yield* order(customer, { orderNo, customerPo: "ZZ-LINE/7" });
    const found = (search: string) =>
      rpc
        .pageSalesOrders({ customerCode: customer, search, limit: 50 })
        .pipe(Effect.map((page) => page.rows.map((o) => o.orderNo)));
    expect(yield* found("zz-line/7")).toEqual([orderNo]);
    expect(yield* found("ZZ-HEAD")).toEqual([orderNo]);
  });

  it("marks a price typed only when nothing on file gives it", function* () {
    const customer = yield* buyer();
    const onFile = yield* order(customer, { price: 1.5 });
    const typed = yield* order(customer, { price: 1.45, priceReason: "ZZ agreed" });
    expect([onFile.line.priceSource, typed.line.priceSource]).toEqual(["break", "manual"]);

    const flagged = (priceFlags: ReadonlyArray<"typed" | "held">) =>
      rpc
        .pageSalesOrders({ customerCode: customer, priceFlags, limit: 50 })
        .pipe(Effect.map((page) => page.rows.map((o) => o.orderNo)));
    expect(yield* flagged(["typed"])).toEqual([typed.order.orderNo]);
    yield* rpc.setOrderPriceHold({ orderNo: onFile.order.orderNo, reason: "ZZ" });
    expect(yield* flagged(["held"])).toEqual([onFile.order.orderNo]);
    expect(new Set(yield* flagged(["typed", "held"]))).toEqual(
      new Set([onFile.order.orderNo, typed.order.orderNo]),
    );
  });

  it("lets whoever enters orders price a line, but not over a price awaiting approval", function* () {
    const customer = yield* buyer();
    const { line } = yield* order(customer);
    const sales = asRoles(["sales"]);

    const typed = yield* rpc
      .amendOrderLine({ lineId: line.id, priceOption: "set", price: 1.7 })
      .pipe(sales);
    expect(typed.lines[0]).toMatchObject({ price: 1.7, priceSource: "manual" });
    const again = yield* rpc
      .amendOrderLine({ lineId: line.id, quantity: 500, priceOption: "reprice" })
      .pipe(sales);
    expect(again.lines[0]).toMatchObject({ price: 2, priceSource: "break" });

    yield* sql`
        INSERT INTO order_line_price_changes (sales_order_line_id, line_no, from_part_no,
          to_part_id, old_price, new_price, price_source)
        VALUES (${line.id}, ${line.lineNo}, ${line.partNo}, ${line.partId}, 2, 2.5, 'break')
      `;
    const change = { lineId: line.id, priceOption: "set", price: 1.9, note: "ZZ" } as const;
    yield* rpc
      .amendOrderLine(change)
      .pipe(sales, refusedAs("Forbidden", { permission: "prices.edit" }));
    const approver = yield* rpc.amendOrderLine(change).pipe(asRoles(["sales", "estimating"]));
    expect(approver.lines[0]?.price).toBe(1.9);
  });

  it("cancels every open line of an order, or none", function* () {
    const customer = yield* buyer();
    const first = yield* order(customer);
    const { orderNo } = first.order;
    const second = yield* order(customer, { orderNo });

    yield* ship(customer, [second.line], 400);
    const refused = yield* rpc.cancelSalesOrder({ orderNo }).pipe(refusedAs("InvalidState"));
    expect((refused as { message: string }).message).toContain(`Line ${second.line.lineNo}`);
    const kept = yield* rpc.getSalesOrder({ orderNo });
    expect(kept.lines.map((l) => l.status)).toEqual(["open", "open"]);

    // What shipped stays; the rest goes, and the order is complete.
    yield* rpc.amendOrderLine({ lineId: second.line.id, quantity: 400 });
    const cancelled = yield* rpc.cancelSalesOrder({ orderNo, madeStock: "waste" });
    expect(cancelled.status).toBe("complete");
    expect(cancelled.lines.map((l) => l.status)).toEqual(["cancelled", "complete"]);

    const whole = yield* order(customer);
    const gone = yield* rpc.cancelSalesOrder({ orderNo: whole.order.orderNo });
    expect(gone.status).toBe("cancelled");
    // Cancelled again, it says that it is.
    const again = yield* rpc.cancelSalesOrder({ orderNo: whole.order.orderNo }).pipe(Effect.flip);
    expect(again).toMatchObject({
      message: `Order ${whole.order.orderNo} is already cancelled`,
    });
    const jobs = yield* sql<{ status: string }>`
        SELECT status FROM works_orders WHERE wo_no = ${whole.line.worksOrderNo}
      `;
    expect(jobs).toEqual([{ status: "cancelled" }]);
  });

  it.effect("moves an order of stock items to another customer, at that customer's prices", () =>
    // Only one account is the house account: other test files must not see this one.
    rolledBack(
      Effect.gen(function* () {
        yield* sql`UPDATE customers SET house_account = false WHERE house_account`;
        const house = yield* fixtures.customer(zz("H"));
        yield* sql`UPDATE customers SET house_account = true WHERE code = ${house}`;
        const { specNo } = yield* fixtures.spec(house);
        const wrong = yield* buyer();
        const right = yield* buyer();
        const stockLine = { specNo, customerCode: wrong, quantity: 1000, dueOn: DUE };
        const { order: made, line } = yield* rpc.createOrderFromSpec(stockLine);
        const { orderNo } = made;
        yield* rpc.createOrderFromSpec({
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
        yield* rpc.updateSalesOrder({ orderNo, contactId: theirs!.id });
        yield* rpc.markOrderAcknowledgementSent({ orderNo });

        const moved = yield* rpc.changeOrderCustomer({ orderNo, customerCode: right });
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

  it("keeps an order's customer when an item isn't theirs or goods have shipped", function* () {
    const customer = yield* buyer();
    const other = yield* buyer();
    const { order: made, line } = yield* order(customer);
    const change = { orderNo: made.orderNo, customerCode: other };
    const notTheirs = yield* rpc.changeOrderCustomer(change).pipe(refusedAs("ValidationFailed"));
    expect((notTheirs as { message: string }).message).toContain(line.partNo);

    // A complaint names it: the two must stay the same customer's.
    yield* sql`
        INSERT INTO complaints (customer_code, order_no, reason_code, raised_on)
        VALUES (${customer}, ${made.orderNo}, 'LATE', ${DUE})
      `;
    const complained = yield* rpc.changeOrderCustomer(change).pipe(Effect.flip);
    expect((complained as { message: string }).message).toMatch(
      new RegExp(`^Complaint \\d+ names order ${made.orderNo}, `),
    );

    yield* ship(customer, [line], 400);
    yield* rpc.changeOrderCustomer(change).pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getSalesOrder({ orderNo: made.orderNo })).customerCode).toBe(customer);
  });

  it("prints the schedule on the acknowledgement and the release on the invoice", function* () {
    const customer = yield* buyer();
    const { order: made, line } = yield* order(customer);
    const { orderNo } = made;
    yield* rpc.updateOrderLine({ lineId: line.id, deliveryRef: "ZZ-REL 9", rush: true });
    yield* rpc.markOrderAcknowledgementSent({ orderNo });
    expect((yield* rpc.getSalesOrder({ orderNo })).ackChangedSinceSent).toBe(false);

    // The schedule is part of what the customer was told.
    yield* rpc.setCallOffs({
      lineId: line.id,
      callOffs: [
        { dueOn: "2033-04-01" as IsoDate, quantity: 600, reference: "ZZ-B" },
        { dueOn: DUE, quantity: 400, reference: "ZZ-A" },
      ],
    });
    expect((yield* rpc.getSalesOrder({ orderNo })).ackChangedSinceSent).toBe(true);
    const ack = yield* rpc.getOrderAcknowledgement({ orderNo });
    expect(ack.lines[0]).toMatchObject({
      deliveryRef: "ZZ-REL 9",
      rush: true,
      callOffs: [
        { seq: 1, dueOn: DUE, quantity: 400, reference: "ZZ-A" },
        { seq: 2, dueOn: "2033-04-01", quantity: 600, reference: "ZZ-B" },
      ],
    });

    const plain = yield* order(customer);
    yield* rpc.updateOrderLine({ lineId: plain.line.id, deliveryRef: "ZZ-REL 10" });
    const invoice = yield* ship(customer, [plain.line]);
    expect(invoice.lines.map((l) => l.deliveryRef)).toEqual(["ZZ-REL 10"]);
  });
});
