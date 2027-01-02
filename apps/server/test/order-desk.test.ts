import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { creditLines, intoStock, orderItem, shipLines } from "./records.ts";
import {
  asRoles,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  update,
  zz,
} from "./support.ts";

/**
 * The order desk's checks (docs/sales.md, "Customer POs" and "Price disputes"): the PO a customer
 * requires, one PO on two orders, typed prices, price holds, and changing an order as a whole.
 */

const DUE = day("2033-03-04");

/** A customer that can be invoiced, asking for a PO on every order when `poRequired`. */
const buyer = (poRequired = false) =>
  fixtures.customer(zz("C"), { name: "ZZ Buyer", taxPct: 5, poRequired });

/** An order for 1000 of a new item of the customer's, at its quoted 1.50 unless it has a `price`. */
const order = (customerCode: string, more: Parameters<typeof orderItem>[1] = {}) =>
  Effect.gen(function* () {
    const { specNo } = yield* fixtures.spec(customerCode);
    return yield* orderItem(specNo, { dueOn: DUE, ...more });
  });

type Ordered = Effect.Success<ReturnType<typeof order>>;

/** Makes and ships the orders' lines on one BOL, whose pending invoice comes back. */
const ship = (customerCode: string, orders: ReadonlyArray<Ordered>, quantity = 1000) =>
  Effect.gen(function* () {
    for (const { partId, woNo } of orders) {
      yield* intoStock(partId, quantity, { worksOrderNo: woNo });
    }
    const { invoiceNo } = yield* shipLines(
      customerCode,
      orders.map((ordered) => [ordered.lineId, quantity]),
      { despatchDate: DUE },
    );
    return yield* rpc.getInvoice({ invoiceNo: invoiceNo! });
  });

suite("order desk", (it) => {
  it("does not issue an invoice missing a required PO without a reason", function* () {
    const strict = yield* buyer(true);
    const missing = yield* ship(strict, [yield* order(strict)]);
    const given = yield* ship(strict, [yield* order(strict, { customerPo: "ZZ-1" })]);
    const easy = yield* buyer();
    const optional = yield* ship(easy, [yield* order(easy)]);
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
    const { orderNo } = first;
    const { invoiceNo } = yield* ship(customer, [first]);
    const invoice = rpc.getInvoice({ invoiceNo });
    expect((yield* rpc.getSalesOrder({ orderNo })).pendingInvoiceNos).toEqual([invoiceNo]);

    // Only on the order: the invoice stays as it was raised.
    yield* rpc.updateSalesOrder({ orderNo, customerPo: "ZZ-A" });
    expect((yield* invoice).customerPo).toBe("");

    const withInvoices = { orderNo, updatePendingInvoices: true };
    yield* rpc.updateSalesOrder({ ...withInvoices, customerPo: "ZZ-B" });
    expect(yield* invoice).toMatchObject({
      customerPo: "ZZ-B",
      poMissing: false,
      lines: [{ customerPo: "ZZ-B" }],
    });

    // An issued invoice is final.
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    yield* rpc.updateSalesOrder({ ...withInvoices, customerPo: "ZZ-C" });
    expect((yield* invoice).customerPo).toBe("ZZ-B");
    expect((yield* rpc.getSalesOrder({ orderNo })).pendingInvoiceNos).toEqual([]);
  });

  it("updates only its own lines on an invoice of several orders", function* () {
    const customer = yield* buyer(true);
    const one = yield* order(customer);
    const two = yield* order(customer, { customerPo: "ZZ-OWN" });
    const { invoiceNo } = yield* ship(customer, [one, two]);
    yield* rpc.updateSalesOrder({
      orderNo: one.orderNo,
      customerPo: "ZZ-LATE",
      updatePendingInvoices: true,
    });
    const invoice = yield* rpc.getInvoice({ invoiceNo });
    expect(new Map(invoice.lines.map((l) => [l.orderNo, l.customerPo]))).toEqual(
      new Map([
        [one.orderNo, "ZZ-LATE"],
        [two.orderNo, "ZZ-OWN"],
      ]),
    );
    expect(invoice.poMissing).toBe(false);
  });

  it("finds the customer's other live orders with the same PO", function* () {
    const customer = yield* buyer();
    const other = yield* buyer();
    const kept = yield* order(customer, { customerPo: "ZZ-PO 7" });
    const cancelled = yield* order(customer, { customerPo: "ZZ-PO 7" });
    yield* rpc.cancelSalesOrder({ orderNo: cancelled.orderNo });
    yield* order(other, { customerPo: "ZZ-PO 7" });

    const typed = { customerCode: customer, customerPo: " zz-po 7 " };
    expect(yield* rpc.listOrdersWithPo(typed)).toMatchObject([{ orderNo: kept.orderNo }]);
    expect(yield* rpc.listOrdersWithPo({ ...typed, exceptOrderNo: kept.orderNo })).toEqual([]);
  });

  it("holds an order's invoices, or one invoice, until the price dispute is cleared", function* () {
    const customer = yield* buyer();
    const held = yield* order(customer);
    const { orderNo } = held;
    const onHold = yield* rpc.setOrderPriceHold({ orderNo, reason: "ZZ wants 1.40" });
    expect(onHold.priceHold).toMatchObject({ reason: "ZZ wants 1.40" });

    // Goods still ship; the invoice they raise waits.
    const { invoiceNo } = yield* ship(customer, [held]);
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
    const credit = yield* creditLines(invoiceNo, [[waiting.lines[0]!.id, 1000, 0.1]]);
    const [settled] = yield* rpc.issueInvoices({ invoiceNos: [credit.invoiceNo] });
    expect(settled?.status).toBe("issued");
  });

  it("finds an order in the list by a PO given for one of its lines", function* () {
    const customer = yield* buyer();
    const { orderNo } = yield* order(customer, { customerPo: "ZZ-HEAD" });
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
    expect(yield* flagged(["typed"])).toEqual([typed.orderNo]);
    yield* rpc.setOrderPriceHold({ orderNo: onFile.orderNo, reason: "ZZ" });
    expect(yield* flagged(["held"])).toEqual([onFile.orderNo]);
    expect(new Set(yield* flagged(["typed", "held"]))).toEqual(
      new Set([onFile.orderNo, typed.orderNo]),
    );
  });

  it("lets whoever enters orders price a line, but not over a price awaiting approval", function* () {
    const customer = yield* buyer();
    const { line, lineId, partId } = yield* order(customer);
    const sales = asRoles(["sales"]);

    const typed = yield* rpc.amendOrderLine({ lineId, priceOption: "set", price: 1.7 }).pipe(sales);
    expect(typed.lines[0]).toMatchObject({ price: 1.7, priceSource: "manual" });
    const again = yield* rpc
      .amendOrderLine({ lineId, quantity: 500, priceOption: "reprice" })
      .pipe(sales);
    expect(again.lines[0]).toMatchObject({ price: 2, priceSource: "break" });

    yield* insert("order_line_price_changes", {
      salesOrderLineId: lineId,
      lineNo: line.lineNo,
      fromPartNo: line.partNo,
      toPartId: partId,
      oldPrice: 2,
      newPrice: 2.5,
      priceSource: "break",
    });
    const change = { lineId, priceOption: "set", price: 1.9, note: "ZZ" } as const;
    yield* rpc
      .amendOrderLine(change)
      .pipe(sales, refusedAs("Forbidden", { permission: "prices.edit" }));
    const approver = yield* rpc.amendOrderLine(change).pipe(asRoles(["sales", "estimating"]));
    expect(approver.lines[0]?.price).toBe(1.9);
  });

  it("cancels every open line of an order, or none", function* () {
    const customer = yield* buyer();
    const { orderNo } = yield* order(customer);
    const second = yield* order(customer, { orderNo });

    yield* ship(customer, [second], 400);
    yield* rpc
      .cancelSalesOrder({ orderNo })
      .pipe(refusedAs("InvalidState", `Line ${second.line.lineNo}`));
    expect(yield* rpc.getSalesOrder({ orderNo })).toMatchObject({
      lines: [{ status: "open" }, { status: "open" }],
    });

    // What shipped stays; the rest goes, and the order is complete.
    yield* rpc.amendOrderLine({ lineId: second.lineId, quantity: 400 });
    expect(yield* rpc.cancelSalesOrder({ orderNo, madeStock: "waste" })).toMatchObject({
      status: "complete",
      lines: [{ status: "cancelled" }, { status: "complete" }],
    });

    const whole = yield* order(customer);
    const cancel = rpc.cancelSalesOrder({ orderNo: whole.orderNo });
    expect((yield* cancel).status).toBe("cancelled");
    // Cancelled again, it says that it is.
    const message = `Order ${whole.orderNo} is already cancelled`;
    yield* cancel.pipe(refusedAs("InvalidState", { message }));
    expect((yield* rpc.getWorksOrder({ woNo: whole.woNo })).status).toBe("cancelled");
  });

  // Only one account is the house account: other test files must not see this one.
  it.rolledBack(
    "moves an order of stock items to another customer, at that customer's prices",
    function* () {
      yield* sql`UPDATE customers SET house_account = false WHERE house_account`;
      const house = yield* fixtures.customer(zz("H"), { houseAccount: true });
      const { specNo, specVersionId } = yield* fixtures.spec(house);
      const wrong = yield* buyer();
      const right = yield* buyer();
      const { orderNo, partId } = yield* orderItem(specNo, { customerCode: wrong });
      const agreed = { price: 1.33, priceReason: "ZZ agreed" };
      yield* orderItem(specNo, { customerCode: wrong, orderNo, ...agreed });
      const customerPriceId = yield* insert("customer_prices", { customerCode: right, partId });
      yield* insert("customer_price_bands", { customerPriceId, fromQty: 0, priceEach: 1.2 });
      yield* update("spec_qty_breaks", { specVersionId }, { priceEach: null });
      yield* sql`
        INSERT INTO status_links (token_hash, token_hint, customer_code, order_no)
        VALUES (encode(sha256(${wrong}::bytea), 'hex'), 'ZZZZ', ${wrong}, ${orderNo})
      `;
      const contactId = yield* insert("contacts", { customerCode: wrong, surname: "ZZ Buyer" });
      yield* rpc.updateSalesOrder({ orderNo, contactId });
      yield* rpc.markOrderAcknowledgementSent({ orderNo });

      const moved = yield* rpc.changeOrderCustomer({ orderNo, customerCode: right });
      expect(moved).toMatchObject({ customerCode: right, ackSentAt: null, contactId: null });
      // The price on file follows the customer; the typed one was agreed for this order.
      expect(moved.lines).toMatchObject([
        { price: 1.2, priceSource: "band" },
        { price: 1.33, priceSource: "manual" },
      ]);
      const links = yield* sql<{ open: boolean }>`
          SELECT revoked_at IS NULL AS open FROM status_links WHERE order_no = ${orderNo}
        `;
      expect(links).toEqual([{ open: false }]);
    },
  );

  it("keeps an order's customer when an item isn't theirs or goods have shipped", function* () {
    const customer = yield* buyer();
    const other = yield* buyer();
    const made = yield* order(customer);
    const { orderNo } = made;
    const change = rpc.changeOrderCustomer({ orderNo, customerCode: other });
    yield* change.pipe(refusedAs("ValidationFailed", made.line.partNo));

    // A complaint names it: the two must stay the same customer's.
    yield* insert("complaints", {
      customerCode: customer,
      orderNo,
      reasonCode: "LATE",
      raisedOn: DUE,
    });
    yield* change.pipe(
      refusedAs("InvalidState", {
        message: expect.stringMatching(new RegExp(`^Complaint \\d+ names order ${orderNo}, `)),
      }),
    );

    yield* ship(customer, [made], 400);
    yield* change.pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getSalesOrder({ orderNo })).customerCode).toBe(customer);
  });

  it("prints the schedule on the acknowledgement and the release on the invoice", function* () {
    const customer = yield* buyer();
    const { orderNo, lineId } = yield* order(customer);
    yield* rpc.updateOrderLine({ lineId, deliveryRef: "ZZ-REL 9", rush: true });
    yield* rpc.markOrderAcknowledgementSent({ orderNo });
    expect((yield* rpc.getSalesOrder({ orderNo })).ackChangedSinceSent).toBe(false);

    // The schedule is part of what the customer was told.
    yield* rpc.setCallOffs({
      lineId,
      callOffs: [
        { dueOn: day("2033-04-01"), quantity: 600, reference: "ZZ-B" },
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
    yield* rpc.updateOrderLine({ lineId: plain.lineId, deliveryRef: "ZZ-REL 10" });
    const invoice = yield* ship(customer, [plain]);
    expect(invoice.lines.map((l) => l.deliveryRef)).toEqual(["ZZ-REL 10"]);
  });
});
