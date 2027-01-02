import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { deliveryAddress, newSpec } from "./records.ts";
import { asRoles, day, fixtures, refusedAs, rpc, sql, suite, update } from "./support.ts";

/**
 * Order entry as the owner answered the go-live questionnaire (2026-12-14): S1 one order with
 * many lines, each with its own due date; Q2 breaks for a first order, bands for repeats; Q5
 * approved and live specs only; Q6 minimum order values; S6 deliver-to prices and call-offs.
 */

const DUE = day("2034-07-15");
const LATER_DUE = day("2034-08-20");
/** In the past, so other tests' impact windows do not move (selling-prices.test.ts). */
const BEFORE = day("2021-05-31");
const EFFECTIVE = day("2021-06-01");

const tooSmall = { line: 1, reason: "BelowMinimumOrderValue" };

type Entry = Parameters<typeof rpc.enterSalesOrder>[0];

/** A customer with two approved specs, breaks 500 at 2.00 and 1000 at 1.50 each, and orders of theirs. */
const setup = Effect.gen(function* () {
  const a = yield* newSpec({ machines: 1 });
  const { customerCode, machines } = a;
  const b = yield* fixtures.spec(customerCode, { machines });
  const enter = (lines: Entry["lines"], more: Partial<Entry> = {}) =>
    rpc.enterSalesOrder({ customerCode, lines, ...more });
  return { customerCode, a, b, enter };
});

/** An item nothing prices. */
const unpricedItem = (customerCode: string) =>
  Effect.gen(function* () {
    const spec = yield* fixtures.spec(customerCode);
    yield* sql`DELETE FROM spec_qty_breaks WHERE spec_version_id = ${spec.specVersionId}`;
    return spec;
  });

/** The least an order may be worth, at each of an item's two breaks. */
const setMinimums = (specNo: string, from500: number, from1000: number | null = null) =>
  rpc.setSpecMinOrderValues({
    specNo,
    minimums: [
      { quantity: 500, minOrderValue: from500 },
      { quantity: 1000, minOrderValue: from1000 },
    ],
  });

/** An applied 10% increase for the customer, in effect from `EFFECTIVE`. */
const increase = (customerCode: string) =>
  Effect.gen(function* () {
    const draft = yield* rpc.savePriceIncrease({
      kind: "customer",
      name: "ZZ increase 10%",
      effectiveDate: EFFECTIVE,
      defaultPct: 10,
      customers: [{ customerCode, pct: 10, reason: "" }],
    });
    return yield* rpc.applyPriceIncrease({ id: draft.id });
  });

suite("order entry", (it) => {
  it("enters one order with several lines, each with its own due date and job (S1)", function* () {
    const { customerCode, a, b, enter } = yield* setup;
    const header = {
      customerPo: "ZZPO-1",
      deliveryAddressId: yield* deliveryAddress(customerCode, 2),
      specialInstructions: "ZZ dock 4",
    };
    const order = yield* enter(
      [
        { specNo: a.specNo, quantity: 500, dueOn: DUE },
        {
          specNo: b.specNo,
          quantity: 1000,
          price: 1.45,
          priceReason: "ZZ agreed",
          dueOn: LATER_DUE,
          customerPo: "ZZPO-2",
          callOffs: [
            { dueOn: LATER_DUE, quantity: 600 },
            { dueOn: DUE, quantity: 400, reference: "ZZ first" },
          ],
        },
      ],
      { ...header, charges: [{ description: "ZZ cutting die", value: 350 }] },
    );
    expect(order).toMatchObject({ customerCode, ...header });
    expect(
      order.lines.map((l) => [l.quantity, l.price, l.priceSource, l.dueOn, l.customerPo]),
    ).toEqual([
      [500, 2, "break", DUE, "ZZPO-1"],
      [1000, 1.45, "manual", LATER_DUE, "ZZPO-2"],
    ]);
    // A job per line, numbered in turn.
    const [job1, job2] = order.lines.map((l) => l.worksOrderNo);
    expect(job1).toBeGreaterThanOrEqual(10_001);
    expect(job2).toBeGreaterThan(job1!);
    expect(order.charges.map((c) => [c.description, c.value, c.recurring])).toEqual([
      ["ZZ cutting die", 350, false],
    ]);
    const [schedule] = yield* rpc.listCallOffs({ orderNo: order.orderNo });
    expect(schedule!.callOffs.map((c) => [c.seq, c.dueOn, c.quantity])).toEqual([
      [1, DUE, 400],
      [2, LATER_DUE, 600],
    ]);
  });

  it("saves nothing when one line is refused, and says which", function* () {
    const { customerCode, a, b, enter } = yield* setup;
    const pending = yield* fixtures.spec(customerCode, { status: "pending" });
    const line = { specNo: a.specNo, quantity: 500, dueOn: DUE };
    const refuse = (second: Partial<Entry["lines"][number]>, reason: object) =>
      enter([line, { ...line, ...second }]).pipe(
        refusedAs("OrderLineRefused", { line: 2, ...reason }),
      );

    // Q5: only approved and live specs.
    yield* refuse({ specNo: pending.specNo }, { reason: "InvalidState" });
    // No price on file at all: one must be given.
    const unpriced = yield* unpricedItem(customerCode);
    yield* refuse(
      { specNo: unpriced.specNo },
      { reason: "ValidationFailed", message: "price required: the item has no price on file" },
    );
    // Another customer's spec.
    const other = yield* newSpec();
    yield* refuse({ specNo: other.specNo }, { reason: "ValidationFailed" });
    // Call-offs beyond the line.
    const callOffs = [{ dueOn: DUE, quantity: 501 }];
    yield* refuse({ specNo: b.specNo, callOffs }, { reason: "ValidationFailed" });
    expect(yield* rpc.listSalesOrders({ customerCode })).toEqual([]);

    // Another customer's address stops the order itself.
    const elsewhere = yield* deliveryAddress(other.customerCode, 1);
    yield* enter([line], { deliveryAddressId: elsewhere }).pipe(refusedAs("ValidationFailed"));
  });

  it("refuses prospects and accounts on stop", function* () {
    const { customerCode: code, a, enter } = yield* setup;
    const refused = enter([{ specNo: a.specNo, quantity: 500, dueOn: DUE }]).pipe(
      refusedAs("InvalidState"),
    );
    yield* update("customers", { code }, { accountType: "prospect" });
    yield* refused;
    yield* update("customers", { code }, { accountType: "customer", creditStatus: "on_stop" });
    yield* refused;
  });

  it("proposes the quoted break for a first order and the bands for a repeat (Q2)", function* () {
    const { customerCode, a, enter } = yield* setup;
    const ask = (quantity: number, deliveryAddressId: number | null = null) =>
      rpc.previewOrderLine({ specNo: a.specNo, versionNo: 1, quantity, deliveryAddressId });

    expect(yield* ask(1000)).toMatchObject({
      firstOrder: true,
      price: 1.5,
      lineValue: 1500,
      proposed: { source: "break", price: 1.5, fromQuantity: 1000 },
    });
    // Between breaks, the break below prices it.
    const between = yield* ask(750);
    expect(between).toMatchObject({
      proposed: { source: "break", price: 2, fromQuantity: 500 },
      price: 2,
      lineValue: 1500,
    });
    expect(between.options).toMatchObject([{ source: "break", price: 2, fromQuantity: 500 }]);

    const line = { specNo: a.specNo, quantity: 900, dueOn: DUE };
    const order = yield* enter([{ ...line, quantity: 1000 }]);
    const partId = order.lines[0]!.partId;
    const bands = [
      { fromQty: 0, priceEach: 1.7 },
      { fromQty: 800, priceEach: 1.4 },
    ];
    yield* rpc.setCustomerPriceBands({ customerCode, partId, bands, reason: "ZZ bands" });

    const repeat = yield* ask(900);
    expect(repeat).toMatchObject({
      firstOrder: false,
      proposed: { source: "band", price: 1.4, fromQuantity: 800, deliverTo: null },
    });
    expect(repeat.options).toMatchObject([
      { source: "band", price: 1.4 },
      { source: "break", price: 2 },
    ]);
    // A quantity the spec is quoted at keeps its quoted price.
    expect((yield* ask(1000)).proposed).toMatchObject({ source: "break", price: 1.5 });

    // S6: the delivery address's own list comes first.
    const depot = yield* deliveryAddress(customerCode, 2);
    yield* rpc.setCustomerPriceBands({
      customerCode,
      partId,
      deliveryAddressId: depot,
      bands: [{ fromQty: 0, priceEach: 1.9 }],
      reason: "ZZ depot",
    });
    expect((yield* ask(900, depot)).proposed).toMatchObject({
      source: "band",
      price: 1.9,
      deliverTo: { id: depot, number: 2, name: "ZZ Site 2" },
    });

    // The price saved is the one shown, with its source; the list is never changed (Q3).
    const save = (typed: { price?: number; priceReason?: string }) =>
      enter([{ ...line, ...typed }], { deliveryAddressId: depot }).pipe(
        Effect.map(({ lines: [l] }) => [l!.price, l!.priceSource]),
      );
    expect(yield* save({})).toEqual([1.9, "band"]);
    expect(yield* save({ price: 1.9, priceReason: "ZZ" })).toEqual([1.9, "band"]);
    expect(yield* save({ price: 2, priceReason: "ZZ" })).toEqual([2, "break"]);
    expect(yield* save({ price: 1.33, priceReason: "ZZ" })).toEqual([1.33, "manual"]);
    expect((yield* ask(900, depot)).price).toBe(1.9);
  });

  it("prices a quantity below the first break at the first break, and says so", function* () {
    const { customerCode, a, b, enter } = yield* setup;
    const ask = (specNo: string, quantity: number, otherQuantity = 0) =>
      rpc.previewOrderLine({ specNo, versionNo: 1, quantity, otherQuantity });

    // `fromQuantity` above the quantity is what tells staff to check the price.
    const below = yield* ask(a.specNo, 132);
    expect(below).toMatchObject({
      orderQuantity: 132,
      price: 2,
      lineValue: 264,
      proposed: { source: "break", price: 2, fromQuantity: 500 },
    });
    expect(below.options).toMatchObject([{ source: "break", price: 2, fromQuantity: 500 }]);
    // Lines of one item share the break that all of them come to.
    expect((yield* ask(a.specNo, 300, 900)).proposed).toMatchObject({
      price: 1.5,
      fromQuantity: 1000,
    });

    // The minimum order value of the first break still holds.
    yield* setMinimums(a.specNo, 900);
    const small = { specNo: a.specNo, quantity: 132, dueOn: DUE };
    yield* enter([small]).pipe(refusedAs("OrderLineRefused", tooSmall));
    const order = yield* enter([{ ...small, acceptBelowMinimum: true }]);
    expect(order.lines).toMatchObject([{ quantity: 132, price: 2, priceSource: "break" }]);

    // Added to that order, by the same rule; an item with no price is refused without one.
    const more = { specNo: b.specNo, quantity: 200, dueOn: DUE };
    const added = yield* rpc.addSalesOrderLines({ orderNo: order.orderNo, lines: [more] });
    expect(added.lines[1]).toMatchObject({ quantity: 200, price: 2, priceSource: "break" });
    const unpriced = yield* unpricedItem(customerCode);
    expect(yield* ask(unpriced.specNo, 200)).toMatchObject({
      proposed: null,
      price: null,
      options: [],
    });
    const none = { ...more, specNo: unpriced.specNo };
    yield* rpc
      .addSalesOrderLines({ orderNo: order.orderNo, lines: [none] })
      .pipe(refusedAs("OrderLineRefused", "price required: the item has no price on file"));
  });

  it("rolls a price increase back on entry, with the reason", function* () {
    const { customerCode, a, b, enter } = yield* setup;
    const { id } = yield* increase(customerCode);
    const preview = yield* rpc.previewOrderLine({
      specNo: a.specNo,
      versionNo: 1,
      quantity: 500,
      orderDate: EFFECTIVE,
    });
    expect(preview.proposed).toMatchObject({
      price: 2.2,
      increase: { id, name: "ZZ increase 10%", priceBefore: 2 },
    });

    // The minimum is checked at the price the line ends at.
    yield* setMinimums(a.specNo, 1050);
    const rolledBack = {
      specNo: a.specNo,
      quantity: 500,
      price: 2,
      rollBackReason: "ZZ agreed to hold the price",
      dueOn: DUE,
    };
    yield* enter([rolledBack], { orderDate: EFFECTIVE }).pipe(
      refusedAs("OrderLineRefused", tooSmall),
    );

    const order = yield* enter(
      [
        { ...rolledBack, acceptBelowMinimum: true },
        { specNo: b.specNo, quantity: 500, price: 2.2, dueOn: DUE },
      ],
      { orderDate: EFFECTIVE },
    );
    expect(order.lines[0]).toMatchObject({
      price: 2,
      rolledBackFrom: 2.2,
      rollbackReason: "ZZ agreed to hold the price",
    });
    // The other line keeps the increase.
    expect(order.lines[1]).toMatchObject({ price: 2.2, priceIncreaseId: id });

    // Nothing to roll back before the increase's date.
    yield* enter([rolledBack], { orderDate: BEFORE }).pipe(
      refusedAs("OrderLineRefused", { line: 1, reason: "ValidationFailed" }),
    );
  });

  it("warns below the minimum order value and takes the line once accepted (Q6)", function* () {
    const { a, enter } = yield* setup;
    yield* setMinimums(a.specNo, 1200);
    const ask = { specNo: a.specNo, versionNo: 1, quantity: 500 };
    expect(yield* rpc.previewOrderLine(ask)).toMatchObject({
      minimum: { breakQuantity: 500, minOrderValue: 1200 },
      belowMinimum: true,
    });
    expect((yield* rpc.previewOrderLine({ ...ask, price: 2.4 })).belowMinimum).toBe(false);

    const line = { specNo: a.specNo, quantity: 500, dueOn: DUE };
    yield* enter([line]).pipe(refusedAs("OrderLineRefused", tooSmall));
    const order = yield* enter([{ ...line, acceptBelowMinimum: true }]);
    expect(order.lines[0]!.belowMinOrderValue).toBe(1200);
  });

  it("re-prices an amended line by the same rule as a new one", function* () {
    const { customerCode, a, enter } = yield* setup;
    const ordered = (quantity: number, deliveryAddressId: number | null = null) =>
      enter([{ specNo: a.specNo, quantity, dueOn: DUE }], { deliveryAddressId }).pipe(
        Effect.map(({ lines: [line] }) => line!),
      );
    const { partId } = yield* ordered(1000);
    const depot = yield* deliveryAddress(customerCode, 2);
    const other = yield* deliveryAddress(customerCode, 3);
    const list = (priceEach: number, deliveryAddressId?: number) =>
      rpc.setCustomerPriceBands({
        customerCode,
        partId,
        ...(deliveryAddressId === undefined ? {} : { deliveryAddressId }),
        bands: [{ fromQty: 0, priceEach }],
        reason: "ZZ bands",
      });
    yield* list(1.6);
    yield* list(1.2, other);

    // The customer's band, not the 2.00 quoted for 500 nor another address's price.
    const plain = yield* ordered(900);
    expect(plain).toMatchObject({ price: 1.6, priceSource: "band" });
    const reprice = (lineId: number, quantity: number) =>
      Effect.gen(function* () {
        const preview = yield* rpc.previewOrderLineAmendment({ lineId, quantity });
        const order = yield* rpc.amendOrderLine({ lineId, quantity, priceOption: "reprice" });
        const [line] = order.lines;
        expect(line!.price).toBe(preview.repricedPrice);
        return [line!.price, line!.priceSource];
      });
    expect(yield* reprice(plain.id, 800)).toEqual([1.6, "band"]);
    expect(yield* reprice(plain.id, 500)).toEqual([2, "break"]);

    // An order for an address with its own list is priced from that list.
    yield* list(1.9, depot);
    const delivered = yield* ordered(900, depot);
    expect(delivered.price).toBe(1.9);
    expect(yield* reprice(delivered.id, 700)).toEqual([1.9, "band"]);
  });

  it("costs a line at its break, else the nearest break that has a cost", function* () {
    const { specNo } = yield* newSpec({ machines: 1, status: "pending" });
    yield* rpc.setSpecQtyBreaks({
      specNo,
      breaks: [
        { quantity: 500, totalCostPer1000: 1300, priceEach: 2 },
        { quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 },
        // Its price was typed without a cost.
        { quantity: 5000, priceEach: 1.2 },
      ],
    });
    yield* rpc.setSpecStatus({ specNo, status: "approved" });
    const enter = (quantity: number) =>
      rpc
        .createOrderFromSpec({ specNo, quantity, price: 2.5, dueOn: DUE })
        .pipe(Effect.map((o) => o.line));
    expect((yield* enter(500)).costPrice).toBe(1.3);
    expect((yield* enter(1200)).costPrice).toBe(1);
    expect((yield* enter(5000)).costPrice).toBe(1);

    // Under the smallest break, entered, added to an order or amended to.
    const small = yield* enter(400);
    expect(small.costPrice).toBe(1.3);
    const repeat = { orderNo: small.orderNo, partId: small.partId, quantity: 300, dueOn: DUE };
    const added = yield* rpc.addOrderLine({ ...repeat, price: 2.5 });
    expect(added.line.costPrice).toBe(1.3);
    const amended = yield* rpc.amendOrderLine({ lineId: small.id, quantity: 450 });
    expect(amended.lines[0]).toMatchObject({ quantity: 450, costPrice: 1.3 });
  });

  it("checks the minimum order value again when a line is amended (Q6)", function* () {
    const { a, enter } = yield* setup;
    const { lines } = yield* enter([{ specNo: a.specNo, quantity: 1000, dueOn: DUE }]);
    const lineId = lines[0]!.id;
    yield* setMinimums(a.specNo, 1000, 1400);

    // 600 at 1.50 is 900, below the 1,000 of the 500 break.
    expect(yield* rpc.previewOrderLineAmendment({ lineId, quantity: 600 })).toMatchObject({
      minimum: { breakQuantity: 500, minOrderValue: 1000 },
      priceUnitPer: 1,
    });
    const cut = { lineId, quantity: 600 };
    const tooLow = { minOrderValue: 1000, lineValue: 900 };
    yield* rpc.amendOrderLine(cut).pipe(refusedAs("BelowMinimumOrderValue", tooLow));
    yield* rpc.updateOrderLine(cut).pipe(refusedAs("BelowMinimumOrderValue", tooLow));
    // A lower price alone is checked too; a new due date alone is not.
    const cheap = { lineId, priceOption: "set", price: 1.3, note: "ZZ" } as const;
    yield* rpc.amendOrderLine(cheap).pipe(refusedAs("BelowMinimumOrderValue"));

    const accepted = yield* rpc.amendOrderLine({ ...cut, acceptBelowMinimum: true });
    expect(accepted.lines[0]).toMatchObject({ quantity: 600, belowMinOrderValue: 1000 });
    const moved = yield* rpc.amendOrderLine({ lineId, dueOn: LATER_DUE });
    expect(moved.lines[0]).toMatchObject({ dueOn: LATER_DUE, belowMinOrderValue: 1000 });
    const back = yield* rpc.amendOrderLine({ lineId, quantity: 1000 });
    expect(back.lines[0]).toMatchObject({ quantity: 1000, belowMinOrderValue: null });
  });

  it("ends a roll-back when the line's price changes", function* () {
    const { customerCode, a, b, enter } = yield* setup;
    const { id } = yield* increase(customerCode);
    const line = { quantity: 500, price: 2, rollBackReason: "ZZ held", dueOn: DUE };
    const { lines } = yield* enter(
      [
        { ...line, specNo: a.specNo },
        { ...line, specNo: b.specNo },
      ],
      { orderDate: EFFECTIVE },
    );
    const [first, second] = [lines[0]!, lines[1]!];
    const after = (order: { readonly lines: ReadonlyArray<typeof first> }, lineId: number) =>
      order.lines.find((l) => l.id === lineId);

    // The same price keeps it.
    const resized = yield* rpc.amendOrderLine({ lineId: first.id, quantity: 600 });
    expect(after(resized, first.id)).toMatchObject({ price: 2, rolledBackFrom: 2.2 });

    const typed = yield* rpc.amendOrderLine({ lineId: first.id, priceOption: "set", price: 2.1 });
    expect(after(typed, first.id)).toMatchObject({
      price: 2.1,
      rolledBackFrom: null,
      rollbackReason: "",
    });
    const repriced = yield* rpc.amendOrderLine({
      lineId: second.id,
      priceOption: "reprice",
    });
    expect(after(repriced, second.id)).toMatchObject({
      price: 2.2,
      priceIncreaseId: id,
      rolledBackFrom: null,
    });
  });

  it("refuses archived items however they are ordered (Q5)", function* () {
    const { customerCode, a, b, enter } = yield* setup;
    const c = yield* fixtures.spec(customerCode);
    const line = { specNo: b.specNo, quantity: 500, dueOn: DUE };
    const ordered = yield* enter([{ ...line, specNo: a.specNo }]);
    const open = yield* enter([{ ...line, specNo: c.specNo }]);
    yield* sql`UPDATE specs SET archived = true WHERE id IN (${a.specId}, ${b.specId})`;
    yield* enter([line]).pipe(refusedAs("OrderLineRefused", { reason: "InvalidState" }));
    yield* rpc.createOrderFromSpec(line).pipe(refusedAs("InvalidState"));
    const { partId } = ordered.lines[0]!;
    const repeat = { orderNo: open.orderNo, partId, quantity: 500, dueOn: DUE };
    yield* rpc.addOrderLine(repeat).pipe(refusedAs("InvalidState"));
  });

  it("lets sales enter orders, but not roll an increase back", function* () {
    const { customerCode, a, enter } = yield* setup;
    yield* increase(customerCode);
    const line = { specNo: a.specNo, quantity: 500, dueOn: DUE };
    const held = { ...line, price: 2, rollBackReason: "ZZ held" };
    yield* enter([held], { orderDate: EFFECTIVE }).pipe(
      asRoles(["sales"]),
      refusedAs("Forbidden", { permission: "prices.edit" }),
    );
    const plain = enter([line], { orderDate: EFFECTIVE });
    const order = yield* plain.pipe(asRoles(["sales"]));
    expect(order.lines[0]!.price).toBe(2.2);
    yield* plain.pipe(
      asRoles(["shopfloor"]),
      refusedAs("Forbidden", { permission: "orders.edit" }),
    );
  });

  it("adds lines and charges to an open order", function* () {
    const { a, b, enter } = yield* setup;
    const { orderNo } = yield* enter([{ specNo: a.specNo, quantity: 500, dueOn: DUE }], {
      customerPo: "ZZPO-9",
      charges: [{ description: "ZZ freight", value: 40, recurring: true }],
    });
    const add = {
      orderNo,
      lines: [{ specNo: b.specNo, quantity: 1000, dueOn: LATER_DUE }],
      charges: [{ description: "ZZ plates", value: 120 }],
    } as const;
    const after = yield* rpc.addSalesOrderLines(add);
    expect(after.lines).toMatchObject([
      { lineNo: 1, price: 2, dueOn: DUE, customerPo: "ZZPO-9" },
      { lineNo: 2, price: 1.5, dueOn: LATER_DUE, customerPo: "ZZPO-9" },
    ]);
    expect(after.charges.map((c) => c.description)).toEqual(["ZZ freight", "ZZ plates"]);

    // The same item again is another line with its own job.
    const repeated = yield* rpc.addSalesOrderLines({ ...add, charges: [] });
    const [first, second] = after.lines.map((l) => l.partId);
    expect(repeated.lines.map((l) => l.partId)).toEqual([first, second, second]);
    expect(new Set(repeated.lines.map((l) => l.worksOrderNo)).size).toBe(3);
    yield* update("sales_orders", { orderNo }, { status: "complete" });
    const message = `Order ${orderNo} is complete, so nothing can be added to it`;
    yield* rpc.addSalesOrderLines(add).pipe(refusedAs("InvalidState", { message }));
    yield* rpc.addSalesOrderLines({ ...add, orderNo: 2_000_000_000 }).pipe(refusedAs("NotFound"));
  });

  it("lists what a customer can order, most recently ordered first", function* () {
    const { customerCode, a, b, enter } = yield* setup;
    yield* fixtures.spec(customerCode, { status: "pending" });
    const archived = yield* fixtures.spec(customerCode);
    yield* update("specs", { id: archived.specId }, { archived: true });
    yield* update("spec_versions", { id: b.specVersionId }, { customerRef: "ZZREF-7" });
    // Spec a was quoted with a die; its rework is version 2, not approved yet.
    // The die is 350, 300 from 1,000 off; the plate is charged only from 5,000 off.
    yield* sql`
      INSERT INTO spec_charges (spec_version_id, description, price, amounts)
      VALUES (${a.specVersionId}, 'ZZ die', 350, '[{"quantity": 1000, "amount": 300}]'),
             (${a.specVersionId}, 'ZZ plate', 0, '[{"quantity": 5000, "amount": 80}]'),
             (${a.specVersionId}, 'ZZ nothing', 0, '[]')
    `;
    yield* sql`
      INSERT INTO quotes (quote_no, quote_type, customer_code, status, spec_id)
      VALUES (next_number('quote'), 'custom', ${customerCode}, 'won', ${a.specId})
    `;
    // Its type must be a real one: test files share the database, and the quote list reads it.
    // The quote has no inputs, so its page could not open: leave none behind.
    yield* Effect.addFinalizer(() => sql`DELETE FROM quotes WHERE customer_code = ${customerCode}`);
    const list = (filter: { search?: string; specNo?: string } = {}) =>
      rpc.listOrderItems({ customerCode, ...filter });

    const before = yield* list();
    expect(before.map((i) => i.specNo).sort()).toEqual([a.specNo, b.specNo].sort());
    expect(before.find((i) => i.specNo === a.specNo)).toMatchObject({
      partNo: a.specNo,
      partId: null,
      status: "approved",
      lastOrderedOn: null,
      breaks: [
        { quantity: 500, price: 2, minOrderValue: null },
        { quantity: 1000, price: 1.5, minOrderValue: null },
      ],
      quoteCharges: [
        {
          description: "ZZ die",
          chargeType: "DIE",
          value: 350,
          amounts: [{ quantity: 1000, amount: 300 }],
        },
        {
          description: "ZZ plate",
          chargeType: "PLATE",
          value: 0,
          amounts: [{ quantity: 5000, amount: 80 }],
        },
      ],
    });
    expect(yield* list({ search: "zzref" })).toMatchObject([{ specNo: b.specNo }]);
    expect(yield* list({ specNo: a.specNo })).toMatchObject([{ specNo: a.specNo }]);

    yield* enter([{ specNo: a.specNo, quantity: 500, dueOn: DUE }]);
    const [top] = yield* list();
    // Ordered now: first in the list, live, and its die is billed only once.
    expect(top).toMatchObject({ specNo: a.specNo, status: "live", quoteCharges: [] });
    expect(top!.lastOrderedOn).not.toBeNull();
    expect(yield* list({ search: a.specNo })).toMatchObject([{ specNo: a.specNo }]);
  });
});
