import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { deliveryAddress, newItem, newOrder, newSpec, orderItem } from "./records.ts";
import {
  asRoles,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  testUser,
  update,
} from "./support.ts";

suite("sales order RPCs", (it) => {
  it("converts a quote into an order with part, customer price and works order", function* () {
    const made = yield* newOrder({ customerPo: "PO-ZZ1", orderDate: day("2033-02-01") });
    const { customerCode, m1, m2, specNo, specVersionId, order, line } = made;
    expect(order).toMatchObject({ customerCode, customerPo: "PO-ZZ1" });
    expect(line).toMatchObject({
      lineNo: 1,
      price: 1.5,
      costPrice: 1,
      lineValue: 1500,
      partNo: specNo,
      orderType: "sales_and_works",
      planOn: "2033-03-04",
    });
    // Every job is order x 100 + line, line 1 included.
    expect(line.worksOrderNo).toBeGreaterThanOrEqual(10_001);

    const ops = yield* sql`
      SELECT seq, machine_code AS "machineCode", planned_on::text AS "plannedOn",
      planned_qty::float8 AS "plannedQty"
      FROM job_operations WHERE wo_no = ${line.worksOrderNo!} ORDER BY seq
    `;
    // The job is planned on its suggested days: the last step the working day before the
    // line is due (Friday 2033-03-04), each earlier one the working day before the next.
    expect(ops).toEqual([
      { seq: 20, machineCode: m1, plannedOn: "2033-03-02", plannedQty: 1000 },
      { seq: 30, machineCode: m2, plannedOn: "2033-03-03", plannedQty: 1000 },
    ]);

    const version = yield* sql`SELECT status FROM spec_versions WHERE id = ${specVersionId}`;
    expect(version).toEqual([{ status: "live" }]);
    const bands = yield* sql`
      SELECT b.from_qty AS "fromQty", b.price_each::float8 AS price, h.reason,
      h.created_by AS "createdBy"
      FROM customer_prices cp
      JOIN customer_price_bands b ON b.customer_price_id = cp.id
      JOIN customer_price_history h ON h.customer_price_id = cp.id
      WHERE cp.customer_code = ${customerCode} AND cp.part_id = ${line.partId}
    `;
    expect(bands).toEqual([
      { fromQty: 0, price: 1.5, reason: "first order", createdBy: testUser.id },
    ]);
    const stamps = yield* sql`
      SELECT so.created_by AS "orderBy", l.created_by AS "lineBy", w.created_by AS "jobBy"
      FROM sales_orders so
      JOIN sales_order_lines l ON l.order_no = so.order_no
      JOIN works_orders w ON w.sales_order_line_id = l.id
      WHERE l.id = ${line.id}
    `;
    expect(stamps).toEqual([{ orderBy: testUser.id, lineBy: testUser.id, jobBy: testUser.id }]);

    // A second spec of the same customer onto the same order, at an unquoted quantity.
    const other = yield* fixtures.spec(customerCode, { machines: [m1] });
    const second = yield* orderItem(other.specNo, {
      orderNo: order.orderNo,
      quantity: 750,
      price: 1.8,
      priceReason: "ZZ agreed",
      dueOn: day("2033-03-10"),
    });
    expect(second.line.lineNo).toBe(2);
    expect(second.line.worksOrderNo).toBeGreaterThan(line.worksOrderNo!);
    // Cost from the nearest lower break (500 at 1300 per 1000).
    expect(second.line.costPrice).toBe(1.3);
    expect(second.order.lines).toHaveLength(2);
  });

  it("refuses items and customers that cannot order", function* () {
    const pending = yield* newSpec({ status: "pending" });
    yield* orderItem(pending.specNo).pipe(refusedAs("InvalidState"));

    const onStop = yield* newSpec({ customer: { creditStatus: "on_stop" } });
    yield* orderItem(onStop.specNo).pipe(refusedAs("InvalidState", { entity: "Customer" }));

    yield* orderItem("ZZNONE1").pipe(refusedAs("NotFound"));

    // Nothing was written for the refused orders.
    const orders = yield* sql`
      SELECT order_no FROM sales_orders
      WHERE customer_code IN (${pending.customerCode}, ${onStop.customerCode})
    `;
    expect(orders).toEqual([]);
  });

  it("orders a bought-in item without a works order", function* () {
    const { line } = yield* newOrder({ quantity: 500 }, { boughtIn: true });
    expect(line).toMatchObject({ orderType: "bought_in", worksOrderNo: null, price: 2 });
  });

  it("adds a repeat line priced from the customer's price bands", function* () {
    const first = yield* newOrder();
    const { customerCode, m1, specNo, partId } = first;
    const other = yield* fixtures.spec(customerCode, { machines: [m1] });
    const second = yield* orderItem(other.specNo, { quantity: 500, dueOn: day("2033-03-08") });
    const addLine = (more: Partial<Parameters<typeof rpc.addOrderLine>[0]>) =>
      rpc.addOrderLine({
        orderNo: second.orderNo,
        partId,
        quantity: 10,
        dueOn: day("2033-03-08"),
        ...more,
      });

    const repeat = yield* addLine({ quantity: 2000, createWorksOrder: true });
    expect(repeat.line).toMatchObject({ price: 1.5, lineNo: 2, orderType: "sales_and_works" });
    expect(repeat.line.worksOrderNo).toBeGreaterThan(second.woNo);

    // The same item again on another date is another line with a job of its own.
    const agreed = { priceReason: "ZZ agreed" };
    const later = yield* addLine({
      quantity: 600,
      price: 2,
      ...agreed,
      dueOn: day("2033-03-15"),
      createWorksOrder: true,
    });
    expect(later.line).toMatchObject({ partId, quantity: 600, dueOn: "2033-03-15", lineNo: 3 });
    expect(later.line.worksOrderNo).toBeGreaterThan(repeat.line.worksOrderNo!);

    // A part with no price at any quantity needs a typed one; another customer's part is refused.
    const unpriced = yield* fixtures.spec(customerCode);
    yield* update("spec_qty_breaks", { specVersionId: unpriced.specVersionId }, { priceEach: 0 });
    const unpricedPart = yield* fixtures.finishedPart(unpriced.specVersionId, customerCode);
    yield* addLine({ partId: unpricedPart }).pipe(refusedAs("ValidationFailed"));
    const stockLine = yield* addLine({ partId: unpricedPart, price: 3, ...agreed });
    expect(stockLine.line).toMatchObject({
      orderType: "sales_only",
      worksOrderNo: null,
      planOn: null,
    });

    const stranger = yield* newItem();
    yield* addLine({ partId: stranger.partId, price: 1 }).pipe(refusedAs("ValidationFailed"));

    const lines = yield* rpc.listOrderLines({ customerCode, outstandingOnly: true });
    expect(lines.map((l) => l.id).sort()).toEqual(
      [first.line.id, second.line.id, repeat.line.id, later.line.id, stockLine.line.id].sort(),
    );
    const bySpec = yield* rpc.listOrderLines({ specNo });
    expect(bySpec.map((l) => l.id).sort()).toEqual(
      [first.line.id, repeat.line.id, later.line.id].sort(),
    );
    const orders = yield* rpc.listSalesOrders({ customerCode });
    expect(orders).toHaveLength(2);
    const summary = orders.find((o) => o.orderNo === second.order.orderNo)!;
    expect(summary.lineCount).toBe(4);
    expect(summary.orderValue).toBe(1000 + 3000 + 1200 + 30);
    expect(summary.outstandingValue).toBe(1000 + 3000 + 1200 + 30);
    expect(summary.nextDueOn).toBe("2033-03-08");

    // A cancelled line still counts as a line but adds no value.
    yield* rpc.cancelOrderLine({ lineId: stockLine.line.id });
    const [after] = yield* rpc.listSalesOrders({ customerCode, limit: 1 });
    expect(after).toMatchObject({
      orderNo: second.order.orderNo,
      lineCount: 4,
      orderValue: 5200,
      outstandingValue: 5200,
      nextDueOn: "2033-03-08",
    });
    const order = yield* rpc.getSalesOrder({ orderNo: second.order.orderNo });
    expect(order.lines.map((l) => [l.lineNo, l.id, l.status])).toEqual([
      [1, second.line.id, "open"],
      [2, repeat.line.id, "open"],
      [3, later.line.id, "open"],
      [4, stockLine.line.id, "cancelled"],
    ]);
  });

  it("updates lines and lets quantity and due date flow to an unstarted job", function* () {
    const { lineId, woNo } = yield* newOrder();

    const updated = yield* rpc.updateOrderLine({
      lineId,
      quantity: 1200,
      dueOn: day("2033-03-11"),
      price: 1.45,
      priceReason: "ZZ agreed",
    });
    expect(updated).toMatchObject({ quantity: 1200, price: 1.45, costPrice: 1 });
    const job = yield* sql`
      SELECT w.quantity::float8 AS quantity, w.due_on::text AS "dueOn",
      (SELECT min(planned_qty)::float8 FROM job_operations WHERE wo_no = w.wo_no) AS planned
      FROM works_orders w WHERE w.wo_no = ${woNo}
    `;
    expect(job).toEqual([{ quantity: 1200, dueOn: "2033-03-11", planned: 1200 }]);

    yield* update("sales_order_lines", { id: lineId }, { despatchedQty: 100 });
    yield* rpc.updateOrderLine({ lineId, quantity: 50 }).pipe(refusedAs("ValidationFailed"));

    // Cancelling is refused once something is despatched.
    yield* rpc.cancelOrderLine({ lineId }).pipe(refusedAs("InvalidState"));

    yield* update("sales_order_lines", { id: lineId }, { status: "complete" });
    yield* rpc.updateOrderLine({ lineId, price: 1 }).pipe(refusedAs("InvalidState"));
  });

  it("cancels a line with its works order and closes the order", function* () {
    const { orderNo, lineId, woNo } = yield* newOrder({ quantity: 500 });
    expect(yield* rpc.cancelOrderLine({ lineId })).toMatchObject({ status: "cancelled" });
    expect(yield* sql`SELECT status FROM works_orders WHERE wo_no = ${woNo}`).toEqual([
      { status: "cancelled" },
    ]);
    expect((yield* rpc.getSalesOrder({ orderNo })).status).toBe("cancelled");
    yield* rpc.cancelOrderLine({ lineId }).pipe(refusedAs("InvalidState"));
  });

  it("edits the header and the order's charges", function* () {
    const { customerCode, orderNo } = yield* newOrder({ quantity: 500 });
    const updated = yield* rpc.updateSalesOrder({
      orderNo,
      customerPo: "PO-ZZ2",
      specialInstructions: "Call before delivery",
    });
    expect(updated.customerPo).toBe("PO-ZZ2");
    expect(updated.lines[0]!.customerPo).toBe("PO-ZZ2");

    const other = yield* fixtures.customer();
    const deliveryAddressId = yield* deliveryAddress(other, 1);
    yield* rpc.updateSalesOrder({ orderNo, deliveryAddressId }).pipe(refusedAs("ValidationFailed"));

    // Who ordered: one of the customer's own contacts, printed on the acknowledgement.
    const pat = { forename: "Pat" };
    const buyer = yield* insert("contacts", { customerCode, ...pat, surname: "ZZ Buyer" });
    const stranger = yield* insert("contacts", {
      customerCode: other,
      ...pat,
      surname: "ZZ Stranger",
    });
    yield* rpc.markOrderAcknowledgementSent({ orderNo });
    expect(yield* rpc.updateSalesOrder({ orderNo, contactId: buyer })).toMatchObject({
      contactId: buyer,
      contactName: "Pat ZZ Buyer",
      ackChangedSinceSent: true,
    });
    expect((yield* rpc.getOrderAcknowledgement({ orderNo })).orderedBy).toBe("Pat ZZ Buyer");
    const floor = yield* rpc.getSalesOrder({ orderNo }).pipe(asRoles(["shopfloor"]));
    expect(floor).toMatchObject({ contactId: null, contactName: "" });
    yield* rpc
      .updateSalesOrder({ orderNo, contactId: stranger })
      .pipe(refusedAs("ValidationFailed"));

    const charges = yield* rpc.setOrderCharges({
      orderNo,
      charges: [
        { description: "STEEL DIE", value: 250 },
        { description: "PALLETS", value: 12, recurring: true },
      ],
    });
    expect(charges).toMatchObject([
      { description: "STEEL DIE", value: 250, recurring: false },
      { description: "PALLETS", value: 12, recurring: true },
    ]);
    yield* update("sales_order_charges", { orderNo, description: "STEEL DIE" }, { invoiced: true });
    const replaced = yield* rpc.setOrderCharges({
      orderNo,
      charges: [{ description: "CARRIAGE", value: 40 }],
    });
    expect(replaced.map((c) => c.description)).toEqual(["STEEL DIE", "CARRIAGE"]);
  });

  it("values a lot price as a fixed sum, whatever the quantity", function* () {
    const lot = { price: 250, priceReason: "ZZ agreed", priceUnitCode: "LOT" };
    const { customerCode, orderNo, line } = yield* newOrder({ quantity: 1000, ...lot });
    expect(line.lineValue).toBe(250);
    const [summary] = yield* rpc.listSalesOrders({ customerCode });
    expect(summary).toMatchObject({ orderNo, orderValue: 250 });
  });

  it("blanks prices without prices.view and costs without costs.view", function* () {
    const { customerCode, orderNo, line } = yield* newOrder({ quantity: 1000 });
    yield* rpc.setOrderCharges({ orderNo, charges: [{ description: "Tooling", value: 120 }] });

    // Shop floor sees the order without money.
    const floor = yield* rpc.getSalesOrder({ orderNo }).pipe(asRoles(["shopfloor"]));
    expect(floor.lines[0]).toMatchObject({
      quantity: 1000,
      price: null,
      lineValue: null,
      costPrice: null,
    });
    expect(floor.charges[0]).toMatchObject({ description: "Tooling", value: null });
    const [summary] = yield* rpc.listSalesOrders({ customerCode }).pipe(asRoles(["readonly"]));
    expect(summary).toMatchObject({ orderNo, orderValue: null, outstandingValue: null });
    const [listed] = yield* rpc.listOrderLines({ customerCode }).pipe(asRoles(["readonly"]));
    expect(listed).toMatchObject({ id: line.id, price: null, costPrice: null });
    const ack = yield* rpc.getOrderAcknowledgement({ orderNo }).pipe(asRoles(["readonly"]));
    expect(ack.total).toBeNull();
    expect(ack.lines[0]).toMatchObject({ price: null, lineValue: null });
    expect(ack.charges[0]?.value).toBeNull();

    // Sales see selling prices but not costs; purchasing the reverse.
    const sales = yield* rpc.getSalesOrder({ orderNo }).pipe(asRoles(["sales"]));
    expect(sales.lines[0]).toMatchObject({ price: 1.5, lineValue: 1500, costPrice: null });
    expect(sales.charges[0]?.value).toBe(120);
    expect((yield* rpc.getOrderAcknowledgement({ orderNo }).pipe(asRoles(["sales"]))).total).toBe(
      1620,
    );
    const buyer = yield* rpc.getSalesOrder({ orderNo }).pipe(asRoles(["purchasing"]));
    expect(buyer.lines[0]).toMatchObject({ price: null, costPrice: 1 });
  });

  it("says on a revised acknowledgement what changed since the one sent", function* () {
    const { orderNo, lineId } = yield* newOrder({ price: 1.5 });
    const ack = rpc.getOrderAcknowledgement({ orderNo });
    expect(yield* ack).toMatchObject({ revision: 0, changes: [] });
    yield* rpc.markOrderAcknowledgementSent({ orderNo });
    expect(yield* ack).toMatchObject({ revision: 0, changes: [] });

    yield* rpc.updateOrderLine({ lineId, price: 1.75 });
    const revised = yield* ack;
    expect(revised.revision).toBe(1);
    expect(revised.changes).toMatchObject([{ lineNo: 1, field: "price", from: 1.5, to: 1.75 }]);
    expect((yield* ack.pipe(asRoles(["readonly"]))).changes).toMatchObject([
      { field: "price", from: null, to: null },
    ]);

    // Sent again, it stays the revised one, still saying what it changed, until the next change.
    yield* rpc.markOrderAcknowledgementSent({ orderNo });
    expect(yield* ack).toMatchObject({ revision: 1, changes: [{ from: 1.5, to: 1.75 }] });
    yield* rpc.updateOrderLine({ lineId, price: 2 });
    expect(yield* ack).toMatchObject({ revision: 2, changes: [{ from: 1.75, to: 2 }] });
  });

  it("keeps customer contact details, terms and credit from the shop floor", function* () {
    const customer = {
      addressLines: ["9 ZZ Account St"],
      city: "Zedton",
      postcode: "Z9Z 9Z9",
      phone: "604-555-0100",
      paymentTerms: "ZZ net 30",
      cashAccount: true,
    };
    const { orderNo } = yield* newOrder({}, { customer });
    yield* rpc.updateSalesOrder({
      orderNo,
      specialInstructions: "Tape the top. Questions to (604) 555-0142.",
    });

    expect(yield* rpc.getSalesOrder({ orderNo }).pipe(asRoles(["shopfloor"]))).toMatchObject({
      customerName: "Test Customer",
      customerCashAccount: false,
      specialInstructions: "Tape the top. Questions to [contact hidden].",
    });
    const ack = yield* rpc.getOrderAcknowledgement({ orderNo }).pipe(asRoles(["shopfloor"]));
    expect(ack).toMatchObject({
      customerName: "Test Customer",
      paymentTerms: "",
      specialInstructions: "Tape the top. Questions to [contact hidden].",
    });
    expect(ack.invoiceAddress).toMatchObject({
      name: "Test Customer",
      lines: [],
      city: "",
      postcode: "",
      phone: "",
    });

    // Read-only staff and sales still see them.
    for (const role of ["readonly", "sales"] as const) {
      const office = yield* rpc.getOrderAcknowledgement({ orderNo }).pipe(asRoles([role]));
      expect(office).toMatchObject({ paymentTerms: "ZZ net 30" });
      expect(office.invoiceAddress).toMatchObject({
        lines: ["9 ZZ Account St"],
        city: "Zedton",
        phone: "604-555-0100",
      });
      const officeOrder = yield* rpc.getSalesOrder({ orderNo }).pipe(asRoles([role]));
      expect(officeOrder.customerCashAccount).toBe(true);
      expect(officeOrder.specialInstructions).toContain("555-0142");
    }
  });

  it("refuses order changes to view-only staff", function* () {
    const { orderNo, lineId } = yield* newOrder({ quantity: 500 });
    yield* rpc
      .updateOrderLine({ lineId, quantity: 600 })
      .pipe(asRoles(["readonly"]), refusedAs("Forbidden", { permission: "orders.edit" }));
    yield* rpc
      .setOrderCharges({ orderNo, charges: [] })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden", { permission: "orders.edit" }));
  });

  it("needs prices.edit to change a line's price per pallet, not its price", function* () {
    const { lineId } = yield* newOrder();
    // Sales / CSR price the lines they enter; the pallet price comes from Setup.
    yield* rpc
      .updateOrderLine({ lineId, price: 0.5, palletPrice: 12 })
      .pipe(asRoles(["sales"]), refusedAs("Forbidden", { permission: "prices.edit" }));
    const described = yield* rpc
      .updateOrderLine({ lineId, description: "ZZ relabelled" })
      .pipe(asRoles(["sales"]));
    expect(described.price).toBe(1.5);
    const priced = yield* rpc.updateOrderLine({ lineId, price: 1.6 }).pipe(asRoles(["sales"]));
    expect(priced.price).toBe(1.6);
  });

  it("refuses a charge that no despatch could bill, and a save from stale charges", function* () {
    const { orderNo, lineId } = yield* newOrder();
    const charges = [{ description: "ZZ DIE", value: 450 }];
    const [die] = yield* rpc.setOrderCharges({ orderNo, charges, basedOn: [] });

    // A form opened before a despatch invoiced the die must not put it back to bill again.
    yield* update("sales_order_charges", { id: die!.id }, { invoiced: true });
    yield* rpc
      .setOrderCharges({ orderNo, charges, basedOn: [die!.id] })
      .pipe(refusedAs("InvalidState"));
    const kept = yield* rpc.getSalesOrder({ orderNo });
    expect(kept.charges.map((c) => [c.description, c.invoiced])).toEqual([["ZZ DIE", true]]);

    // Nor may one drop a charge someone else added meanwhile.
    const [, plates] = yield* rpc.setOrderCharges({
      orderNo,
      charges: [{ description: "ZZ PLATES", value: 120 }],
    });
    yield* rpc
      .setOrderCharges({ orderNo, charges: [], basedOn: [] })
      .pipe(refusedAs("InvalidState"));

    // Once nothing is left to despatch, a new or changed charge would never be invoiced.
    yield* update("sales_order_lines", { id: lineId }, { status: "complete" });
    yield* update("sales_orders", { orderNo }, { status: "complete" });
    yield* rpc
      .setOrderCharges({
        orderNo,
        charges: [
          { description: "ZZ PLATES", value: 120 },
          { description: "ZZ FREIGHT", value: 80 },
        ],
        basedOn: [plates!.id],
      })
      .pipe(refusedAs("InvalidState", "manual invoice"));
    yield* rpc
      .setOrderCharges({ orderNo, charges: [{ description: "ZZ PLATES", value: 99 }] })
      .pipe(refusedAs("InvalidState"));
    // Keeping a waiting charge as it is, or dropping it, is still allowed.
    const same = yield* rpc.setOrderCharges({
      orderNo,
      charges: [{ description: "ZZ PLATES", value: 120 }],
      basedOn: [plates!.id],
    });
    expect(same.map((c) => c.description)).toEqual(["ZZ DIE", "ZZ PLATES"]);
    const dropped = yield* rpc.setOrderCharges({ orderNo, charges: [] });
    expect(dropped.map((c) => c.description)).toEqual(["ZZ DIE"]);
  });

  it("never proposes a $0 price on file, nor starts a price list at $0", function* () {
    const { customerCode, specNo, specVersionId } = yield* newSpec();
    // Every break was left at $0 (a kit piece, or prices nobody filled in).
    yield* update("spec_qty_breaks", { specVersionId }, { priceEach: 0 });
    yield* orderItem(specNo).pipe(refusedAs("ValidationFailed"));

    // Typed at $0 (a free sample), the order goes in but the customer's list is not started.
    const { line } = yield* orderItem(specNo, { price: 0, priceReason: "ZZ agreed" });
    expect(line.price).toBe(0);
    const lists = yield* sql`
      SELECT id FROM customer_prices
      WHERE customer_code = ${customerCode} AND part_id = ${line.partId}
    `;
    expect(lists).toEqual([]);
  });

  it("lists only lines placed by converted quotes (orders by date)", function* () {
    const withOrder = yield* newSpec();
    const { customerCode } = withOrder;
    const withoutOrder = yield* fixtures.spec(customerCode);
    const neverQuoted = yield* fixtures.spec(customerCode);
    const orderedOn = day("2033-04-02");
    const place = (specNo: string, more: { orderNo?: number } = {}) =>
      orderItem(specNo, { quantity: 500, orderDate: orderedOn, ...more });
    const converted = yield* place(withOrder.specNo);
    const firstOrder = yield* place(withoutOrder.specNo);
    yield* place(withoutOrder.specNo, { orderNo: firstOrder.orderNo });
    yield* place(neverQuoted.specNo);
    const quote = (specId: number, orderNo: number | null) =>
      sql`
        INSERT INTO quotes (quote_no, quote_type, customer_code, status, spec_id, sales_order_no)
        VALUES (900000 + nextval(pg_get_serial_sequence('quotes', 'id')), 'custom',
                ${customerCode}, 'won', ${specId}, ${orderNo})
      `;
    yield* quote(withOrder.specId, converted.orderNo);
    yield* quote(withoutOrder.specId, null);

    expect(yield* rpc.listOrderLines({ customerCode, orderedFrom: orderedOn })).toHaveLength(4);
    const quoted = yield* rpc.listOrderLines({
      customerCode,
      orderedFrom: orderedOn,
      orderedTo: orderedOn,
      convertedQuotesOnly: true,
    });
    expect(quoted.map((l) => l.id).sort()).toEqual([converted.lineId, firstOrder.lineId].sort());
  });

  it("keeps the exact quantity, disposable pallets and V on flats flags on a line", function* () {
    const { line } = yield* newOrder({ exactQty: true, disposablePallets: true });
    expect(line).toMatchObject({ exactQty: true, disposablePallets: true, vOnFlats: false });
    const changed = yield* rpc.updateOrderLine({
      lineId: line.id,
      vOnFlats: true,
      exactQty: false,
    });
    expect(changed).toMatchObject({ exactQty: false, disposablePallets: true, vOnFlats: true });
  });

  it("cancelling a line deals with board on order for its job", function* () {
    const supplier = yield* fixtures.supplier();
    const board = yield* fixtures.boardPart();
    /** A line with a job, and a board PO line for that job with `received` already in. */
    const lineWithBoard = (receivedQty: number) =>
      Effect.gen(function* () {
        const { orderNo, lineId, woNo } = yield* newOrder({ quantity: 500 });
        const [po] = yield* sql<{ poNo: number }>`
          INSERT INTO purchase_orders (po_no, type, category, supplier_code)
          VALUES (next_number('purchase'), 'board', 'raw_material', ${supplier})
          RETURNING po_no AS "poNo"
        `;
        const poLineId = yield* insert("purchase_order_lines", {
          poNo: po!.poNo,
          lineNo: 1,
          partId: board.partId,
          description: "Board",
          quantity: 300,
          worksOrderNo: woNo,
          receivedQty,
          status: receivedQty > 0 ? "part_received" : "open",
        });
        return { orderNo, lineId, woNo, poNo: po!.poNo, poLineId };
      });
    const poLine = (id: number) =>
      sql`SELECT status, works_order_no AS "woNo" FROM purchase_order_lines WHERE id = ${id}`;
    const po = (poNo: number) => sql`SELECT status FROM purchase_orders WHERE po_no = ${poNo}`;

    // Without a decision the line stays: the board on order is named.
    const first = yield* lineWithBoard(0);
    yield* rpc.cancelOrderLine({ lineId: first.lineId }).pipe(
      refusedAs("BoardOnOrder", {
        worksOrderNo: first.woNo,
        lines: [{ poNo: first.poNo, lineNo: 1, quantity: 300, receivedQty: 0 }],
      }),
    );
    // Cancelling the board needs purchasing.edit.
    yield* rpc
      .cancelOrderLine({ lineId: first.lineId, boardPo: "cancel" })
      .pipe(asRoles(["sales"]), refusedAs("Forbidden", { permission: "purchasing.edit" }));
    const order = yield* rpc.getSalesOrder({ orderNo: first.orderNo });
    expect(order.lines[0]!.status).toBe("open");

    // Cancel: the board line goes, and its PO with it.
    const cancelled = yield* rpc.cancelOrderLine({ lineId: first.lineId, boardPo: "cancel" });
    expect(cancelled.status).toBe("cancelled");
    expect(yield* poLine(first.poLineId)).toMatchObject([{ status: "cancelled" }]);
    expect(yield* po(first.poNo)).toEqual([{ status: "cancelled" }]);

    // Keep: the board still comes, as free stock; board already received is freed.
    const second = yield* lineWithBoard(0);
    const palletId = yield* insert("pallets", {
      partId: board.partId,
      quantity: 40,
      worksOrderNo: second.woNo,
    });
    yield* rpc.cancelOrderLine({ lineId: second.lineId, boardPo: "keep" });
    expect(yield* poLine(second.poLineId)).toEqual([{ status: "open", woNo: null }]);
    expect(yield* po(second.poNo)).toEqual([{ status: "open" }]);
    expect(yield* sql`SELECT works_order_no FROM pallets WHERE id = ${palletId}`).toEqual([
      { works_order_no: null },
    ]);

    // A line part received cannot be cancelled: it is unlinked and left to purchasing.
    const third = yield* lineWithBoard(100);
    yield* rpc.cancelOrderLine({ lineId: third.lineId, boardPo: "cancel" });
    expect(yield* poLine(third.poLineId)).toEqual([{ status: "part_received", woNo: null }]);
  });

  it("counts no money for a line made without invoicing", function* () {
    const { customerCode, specNo, orderNo } = yield* newOrder({ quantity: 500 });
    yield* orderItem(specNo, { quantity: 500, orderNo, orderType: "works_only" });
    // Two lines of 500 at 2.00: one is invoiced when it ships, the other never is.
    const ack = yield* rpc.getOrderAcknowledgement({ orderNo });
    expect(ack.lines).toHaveLength(2);
    expect(ack.total).toBe(1000);
    const [listed] = yield* rpc.listSalesOrders({ customerCode });
    expect(listed!.outstandingValue).toBe(1000);
  });

  it("prints and marks acknowledgements for a range of orders", function* () {
    const first = yield* newOrder({ quantity: 500 });
    const place = () => orderItem(first.specNo, { quantity: 500 });
    const second = yield* place();
    const third = yield* place();
    yield* rpc.cancelOrderLine({ lineId: second.lineId });
    const range = { fromOrderNo: first.orderNo, toOrderNo: third.orderNo };

    // Cancelled orders are left out; lowest number first.
    const batch = yield* rpc.listOrderAcknowledgements(range);
    const ours = batch.filter((a) => [first.orderNo, third.orderNo].includes(a.orderNo));
    expect(ours).toMatchObject([{ orderNo: first.orderNo }, { orderNo: third.orderNo }]);
    expect(batch.map((a) => a.orderNo)).not.toContain(second.orderNo);
    expect(ours[0]!.lines).toHaveLength(1);

    // Mark them sent in one go: none awaits any more.
    const marked = yield* rpc.markOrderAcknowledgementsSent({
      orderNos: [third.orderNo, first.orderNo],
    });
    expect(marked.map((a) => [a.orderNo, a.ackSentAt !== null])).toEqual([
      [first.orderNo, true],
      [third.orderNo, true],
    ]);
    const awaiting = yield* rpc.listOrderAcknowledgements({ ...range, awaitingOnly: true });
    expect(awaiting.map((a) => a.orderNo)).not.toContain(first.orderNo);
    expect(awaiting.map((a) => a.orderNo)).not.toContain(third.orderNo);

    // One that doesn't exist refuses, and nothing in the batch is marked.
    const fourth = yield* place();
    yield* rpc
      .markOrderAcknowledgementsSent({ orderNos: [fourth.orderNo, 2_000_000_000] })
      .pipe(refusedAs("NotFound"));
    const [stillUnsent] = yield* rpc.listOrderAcknowledgements({
      fromOrderNo: fourth.orderNo,
      toOrderNo: fourth.orderNo,
    });
    expect(stillUnsent!.ackSentAt).toBeNull();

    yield* rpc.listOrderAcknowledgements({}).pipe(refusedAs("ValidationFailed"));
  });

  it("lists the spec documents to send with the acknowledgement", function* () {
    const { specId, orderNo, partId } = yield* newOrder();
    const proof = {
      reference: "ZZ artwork proof",
      url: "https://example.com/zz.pdf",
      notes: "Sign and return",
    };
    yield* insert("spec_documents", { specId, ...proof, remindOnAcknowledgement: true });
    yield* insert("spec_documents", { specId, reference: "ZZ quote sheet" });
    yield* rpc.addOrderLine({ orderNo, partId, quantity: 500, dueOn: day("2033-03-11") });
    const ack = yield* rpc.getOrderAcknowledgement({ orderNo });
    // Once, with both lines it is for; the one not marked for it is left off.
    expect(ack.documents).toEqual([{ lineNos: [1, 2], ...proof }]);
  });
});
