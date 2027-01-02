import { expect } from "@effect/vitest";
import { type IsoDate, QuoteRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { IncreasesLive, increasesHandlers } from "../src/quoting/increases-handlers.ts";
import { CallOffHandlers } from "../src/sales/call-off-handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * Order entry as the owner answered the go-live questionnaire (2026-12-14): S1 one order with
 * many lines, each with its own due date; Q2 breaks for a first order, bands for repeats; Q5
 * approved and live specs only; Q6 minimum order values; S6 deliver-to prices and call-offs.
 */

const IncreaseHandlers = QuoteRpcs.toLayer(
  Effect.gen(function* () {
    const placeholders = Object.fromEntries(
      [...QuoteRpcs.requests.keys()].map((tag) => [tag, todo(tag)]),
    ) as unknown as QuoteHandlerFns;
    return { ...placeholders, ...(yield* increasesHandlers) };
  }),
).pipe(Layer.provide(IncreasesLive));

const day = (s: string) => s as IsoDate;
const DUE = day("2034-07-15");
const LATER_DUE = day("2034-08-20");
/** In the past, so other tests' impact windows do not move (selling-prices.test.ts). */
const BEFORE = day("2021-05-31");
const EFFECTIVE = day("2021-06-01");

/** A customer with two approved specs: breaks 500 at 2.00 and 1000 at 1.50 each. */
const setup = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Order entry" });
  const machine = yield* fixtures.machine();
  const a = yield* fixtures.spec(customerCode, { machines: [machine] });
  const b = yield* fixtures.spec(customerCode, { machines: [machine] });
  return { customerCode, a, b };
});

const address = (customerCode: string, number: number) =>
  Effect.gen(function* () {
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO delivery_addresses (customer_code, number, name)
      VALUES (${customerCode}, ${number}, ${`ZZ depot ${number}`}) RETURNING id
    `;
    return row!.id;
  }).pipe(Effect.orDie);

const orderCount = (customerCode: string) =>
  Effect.gen(function* () {
    const [row] = yield* sql<{ n: number }>`
      SELECT count(*)::int AS n FROM sales_orders WHERE customer_code = ${customerCode}
    `;
    return row!.n;
  }).pipe(Effect.orDie);

/** Takes an item's quoted breaks away: nothing prices it. */
const unprice = (specVersionId: number) =>
  Effect.gen(function* () {
    yield* sql`DELETE FROM spec_qty_breaks WHERE spec_version_id = ${specVersionId}`;
  }).pipe(Effect.orDie);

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

layer(
  testLayer(
    Layer.mergeAll(
      OrderEntryHandlers,
      SalesOrderHandlers,
      CallOffHandlers,
      SpecHandlers,
      IncreaseHandlers,
    ),
  ),
)("order entry", (it) => {
  it("enters one order with several lines, each with its own due date and job (S1)", function* () {
    const { customerCode, a, b } = yield* setup;
    const depot = yield* address(customerCode, 2);
    const order = yield* rpc.enterSalesOrder({
      customerCode,
      customerPo: "ZZPO-1",
      deliveryAddressId: depot,
      specialInstructions: "ZZ dock 4",
      lines: [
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
      charges: [{ description: "ZZ cutting die", value: 350 }],
    });
    expect(order).toMatchObject({
      customerCode,
      customerPo: "ZZPO-1",
      deliveryAddressId: depot,
      specialInstructions: "ZZ dock 4",
    });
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
    const { customerCode, a, b } = yield* setup;
    const pending = yield* fixtures.spec(customerCode, { status: "pending" });
    const line = { specNo: a.specNo, quantity: 500, dueOn: DUE };
    const refuse = (second: Parameters<typeof entry.enterSalesOrder>[0]["lines"][number]) =>
      rpc.enterSalesOrder({ customerCode, lines: [line, second] }).pipe(Effect.flip);

    // Q5: only approved and live specs.
    expect(yield* refuse({ ...line, specNo: pending.specNo })).toMatchObject({
      _tag: "OrderLineRefused",
      line: 2,
      reason: "InvalidState",
    });
    // No price on file at all: one must be given.
    const unpriced = yield* fixtures.spec(customerCode);
    yield* unprice(unpriced.specVersionId);
    expect(yield* refuse({ ...line, specNo: unpriced.specNo })).toMatchObject({
      line: 2,
      reason: "ValidationFailed",
      message: "price required: the item has no price on file",
    });
    // Another customer's spec.
    const other = yield* setup;
    expect(yield* refuse({ ...line, specNo: other.a.specNo })).toMatchObject({
      line: 2,
      reason: "ValidationFailed",
    });
    // Call-offs beyond the line.
    expect(
      yield* refuse({
        ...line,
        specNo: b.specNo,
        callOffs: [{ dueOn: DUE, quantity: 501 }],
      }),
    ).toMatchObject({ line: 2, reason: "ValidationFailed" });
    expect(yield* orderCount(customerCode)).toBe(0);

    // Another customer's address stops the order itself.
    const elsewhere = yield* address(other.customerCode, 1);
    yield* rpc
      .enterSalesOrder({ customerCode, deliveryAddressId: elsewhere, lines: [line] })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("refuses prospects and accounts on stop", function* () {
    const { customerCode, a } = yield* setup;
    const enter = rpc
      .enterSalesOrder({
        customerCode,
        lines: [{ specNo: a.specNo, quantity: 500, dueOn: DUE }],
      })
      .pipe(Effect.flip);
    yield* sql`UPDATE customers SET account_type = 'prospect' WHERE code = ${customerCode}`;
    expect((yield* enter)._tag).toBe("InvalidState");
    yield* sql`
        UPDATE customers SET account_type = 'customer', credit_status = 'on_stop'
        WHERE code = ${customerCode}
      `;
    expect((yield* enter)._tag).toBe("InvalidState");
  });

  it("proposes the quoted break for a first order and the bands for a repeat (Q2)", function* () {
    const { customerCode, a } = yield* setup;
    const ask = (quantity: number, deliveryAddressId: number | null = null) =>
      rpc.previewOrderLine({ specNo: a.specNo, versionNo: 1, quantity, deliveryAddressId });

    const first = yield* ask(1000);
    expect(first).toMatchObject({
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
    expect(between.options.map((o) => [o.source, o.price, o.fromQuantity])).toEqual([
      ["break", 2, 500],
    ]);

    const line = { specNo: a.specNo, quantity: 900, dueOn: DUE };
    const order = yield* rpc.enterSalesOrder({
      customerCode,
      lines: [{ ...line, quantity: 1000 }],
    });
    const partId = order.lines[0]!.partId;
    yield* rpc.setCustomerPriceBands({
      customerCode,
      partId,
      bands: [
        { fromQty: 0, priceEach: 1.7 },
        { fromQty: 800, priceEach: 1.4 },
      ],
      reason: "ZZ bands",
    });

    const repeat = yield* ask(900);
    expect(repeat).toMatchObject({
      firstOrder: false,
      proposed: { source: "band", price: 1.4, fromQuantity: 800, deliverTo: null },
    });
    expect(repeat.options.map((o) => [o.source, o.price])).toEqual([
      ["band", 1.4],
      ["break", 2],
    ]);
    // A quantity the spec is quoted at keeps its quoted price.
    expect((yield* ask(1000)).proposed).toMatchObject({ source: "break", price: 1.5 });

    // S6: the delivery address's own list comes first.
    const depot = yield* address(customerCode, 2);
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
      deliverTo: { id: depot, number: 2, name: "ZZ depot 2" },
    });

    // The price saved is the one shown, with its source; the list is never changed (Q3).
    const save = (price?: number) =>
      rpc
        .enterSalesOrder({
          customerCode,
          deliveryAddressId: depot,
          lines: [{ ...line, ...(price === undefined ? {} : { price, priceReason: "ZZ" }) }],
        })
        .pipe(Effect.map(({ lines: [l] }) => [l!.price, l!.priceSource]));
    expect(yield* save()).toEqual([1.9, "band"]);
    expect(yield* save(1.9)).toEqual([1.9, "band"]);
    expect(yield* save(2)).toEqual([2, "break"]);
    expect(yield* save(1.33)).toEqual([1.33, "manual"]);
    expect((yield* ask(900, depot)).price).toBe(1.9);
  });

  it("prices a quantity below the first break at the first break, and says so", function* () {
    const { customerCode, a, b } = yield* setup;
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
    expect(below.options.map((o) => [o.source, o.price, o.fromQuantity])).toEqual([
      ["break", 2, 500],
    ]);
    // Lines of one item share the break that all of them come to.
    expect((yield* ask(a.specNo, 300, 900)).proposed).toMatchObject({
      price: 1.5,
      fromQuantity: 1000,
    });

    // The minimum order value of the first break still holds.
    yield* rpc.setSpecMinOrderValues({
      specNo: a.specNo,
      minimums: [
        { quantity: 500, minOrderValue: 900 },
        { quantity: 1000, minOrderValue: null },
      ],
    });
    const small = { specNo: a.specNo, quantity: 132, dueOn: DUE };
    expect(
      yield* rpc.enterSalesOrder({ customerCode, lines: [small] }).pipe(Effect.flip),
    ).toMatchObject({ line: 1, reason: "BelowMinimumOrderValue" });
    const order = yield* rpc.enterSalesOrder({
      customerCode,
      lines: [{ ...small, acceptBelowMinimum: true }],
    });
    expect(order.lines.map((l) => [l.quantity, l.price, l.priceSource])).toEqual([
      [132, 2, "break"],
    ]);

    // Added to that order, by the same rule; an item with no price is refused without one.
    const more = { specNo: b.specNo, quantity: 200, dueOn: DUE };
    const added = yield* rpc.addSalesOrderLines({ orderNo: order.orderNo, lines: [more] });
    expect(added.lines[1]).toMatchObject({ quantity: 200, price: 2, priceSource: "break" });
    const unpriced = yield* fixtures.spec(customerCode);
    yield* unprice(unpriced.specVersionId);
    expect(yield* ask(unpriced.specNo, 200)).toMatchObject({
      proposed: null,
      price: null,
      options: [],
    });
    expect(
      yield* rpc
        .addSalesOrderLines({
          orderNo: order.orderNo,
          lines: [{ ...more, specNo: unpriced.specNo }],
        })
        .pipe(Effect.flip),
    ).toMatchObject({ message: "price required: the item has no price on file" });
  });

  it("rolls a price increase back on entry, with the reason", function* () {
    const { customerCode, a, b } = yield* setup;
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
    yield* rpc.setSpecMinOrderValues({
      specNo: a.specNo,
      minimums: [
        { quantity: 500, minOrderValue: 1050 },
        { quantity: 1000, minOrderValue: null },
      ],
    });
    const rolledBack = {
      specNo: a.specNo,
      quantity: 500,
      price: 2,
      rollBackReason: "ZZ agreed to hold the price",
      dueOn: DUE,
    };
    const below = yield* rpc
      .enterSalesOrder({ customerCode, orderDate: EFFECTIVE, lines: [rolledBack] })
      .pipe(Effect.flip);
    expect(below).toMatchObject({ line: 1, reason: "BelowMinimumOrderValue" });

    const order = yield* rpc.enterSalesOrder({
      customerCode,
      orderDate: EFFECTIVE,
      lines: [
        { ...rolledBack, acceptBelowMinimum: true },
        { specNo: b.specNo, quantity: 500, price: 2.2, dueOn: DUE },
      ],
    });
    expect(order.lines[0]).toMatchObject({
      price: 2,
      rolledBackFrom: 2.2,
      rollbackReason: "ZZ agreed to hold the price",
    });
    // The other line keeps the increase.
    expect(order.lines[1]).toMatchObject({ price: 2.2, priceIncreaseId: id });

    // Nothing to roll back before the increase's date.
    const none = yield* rpc
      .enterSalesOrder({ customerCode, orderDate: BEFORE, lines: [rolledBack] })
      .pipe(Effect.flip);
    expect(none).toMatchObject({ line: 1, reason: "ValidationFailed" });
  });

  it("warns below the minimum order value and takes the line once accepted (Q6)", function* () {
    const { customerCode, a } = yield* setup;
    yield* rpc.setSpecMinOrderValues({
      specNo: a.specNo,
      minimums: [
        { quantity: 500, minOrderValue: 1200 },
        { quantity: 1000, minOrderValue: null },
      ],
    });
    const ask = { specNo: a.specNo, versionNo: 1, quantity: 500 };
    expect(yield* rpc.previewOrderLine(ask)).toMatchObject({
      minimum: { breakQuantity: 500, minOrderValue: 1200 },
      belowMinimum: true,
    });
    expect((yield* rpc.previewOrderLine({ ...ask, price: 2.4 })).belowMinimum).toBe(false);

    const line = { specNo: a.specNo, quantity: 500, dueOn: DUE };
    const refused = yield* rpc.enterSalesOrder({ customerCode, lines: [line] }).pipe(Effect.flip);
    expect(refused).toMatchObject({ line: 1, reason: "BelowMinimumOrderValue" });
    const order = yield* rpc.enterSalesOrder({
      customerCode,
      lines: [{ ...line, acceptBelowMinimum: true }],
    });
    expect(order.lines[0]!.belowMinOrderValue).toBe(1200);
  });

  it("re-prices an amended line by the same rule as a new one", function* () {
    const { customerCode, a } = yield* setup;
    const enter = (quantity: number, deliveryAddressId: number | null = null) =>
      rpc
        .enterSalesOrder({
          customerCode,
          deliveryAddressId,
          lines: [{ specNo: a.specNo, quantity, dueOn: DUE }],
        })
        .pipe(Effect.map(({ lines: [line] }) => line!));
    const { partId } = yield* enter(1000);
    const depot = yield* address(customerCode, 2);
    const other = yield* address(customerCode, 3);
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
    const plain = yield* enter(900);
    expect([plain.price, plain.priceSource]).toEqual([1.6, "band"]);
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
    const delivered = yield* enter(900, depot);
    expect(delivered.price).toBe(1.9);
    expect(yield* reprice(delivered.id, 700)).toEqual([1.9, "band"]);
  });

  it("costs a line at its break, else the nearest break that has a cost", function* () {
    const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Order entry" });
    const { specNo } = yield* fixtures.spec(customerCode, {
      machines: [yield* fixtures.machine()],
      status: "pending",
    });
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
    const { customerCode, a } = yield* setup;
    const { lines } = yield* rpc.enterSalesOrder({
      customerCode,
      lines: [{ specNo: a.specNo, quantity: 1000, dueOn: DUE }],
    });
    const lineId = lines[0]!.id;
    yield* rpc.setSpecMinOrderValues({
      specNo: a.specNo,
      minimums: [
        { quantity: 500, minOrderValue: 1000 },
        { quantity: 1000, minOrderValue: 1400 },
      ],
    });

    // 600 at 1.50 is 900, below the 1,000 of the 500 break.
    const preview = yield* rpc.previewOrderLineAmendment({ lineId, quantity: 600 });
    expect(preview).toMatchObject({
      minimum: { breakQuantity: 500, minOrderValue: 1000 },
      priceUnitPer: 1,
    });
    const cut = { lineId, quantity: 600 };
    const tooLow = { _tag: "BelowMinimumOrderValue", minOrderValue: 1000, lineValue: 900 };
    expect(yield* rpc.amendOrderLine(cut).pipe(Effect.flip)).toMatchObject(tooLow);
    expect(yield* rpc.updateOrderLine(cut).pipe(Effect.flip)).toMatchObject(tooLow);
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
    const { customerCode, a, b } = yield* setup;
    const { id } = yield* increase(customerCode);
    const line = { quantity: 500, price: 2, rollBackReason: "ZZ held", dueOn: DUE };
    const { lines } = yield* rpc.enterSalesOrder({
      customerCode,
      orderDate: EFFECTIVE,
      lines: [
        { ...line, specNo: a.specNo },
        { ...line, specNo: b.specNo },
      ],
    });
    const [first, second] = [lines[0]!, lines[1]!];
    const after = (order: { readonly lines: ReadonlyArray<typeof first> }, lineId: number) =>
      order.lines.find((l) => l.id === lineId);

    // The same price keeps it.
    const resized = yield* rpc.amendOrderLine({ lineId: first.id, quantity: 600 });
    expect(after(resized, first.id)).toMatchObject({ price: 2, rolledBackFrom: 2.2 });

    const typed = yield* rpc.amendOrderLine({
      lineId: first.id,
      priceOption: "set",
      price: 2.1,
    });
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
    const { customerCode, a, b } = yield* setup;
    const c = yield* fixtures.spec(customerCode);
    const enter = (specNo: string) =>
      rpc.enterSalesOrder({ customerCode, lines: [{ specNo, quantity: 500, dueOn: DUE }] });
    const ordered = yield* enter(a.specNo);
    const open = yield* enter(c.specNo);
    yield* sql`UPDATE specs SET archived = true WHERE id IN (${a.specId}, ${b.specId})`;
    const line = { specNo: b.specNo, quantity: 500, dueOn: DUE };
    expect(yield* enter(b.specNo).pipe(Effect.flip)).toMatchObject({
      _tag: "OrderLineRefused",
      reason: "InvalidState",
    });
    yield* rpc.createOrderFromSpec(line).pipe(refusedAs("InvalidState"));
    const { partId } = ordered.lines[0]!;
    const repeat = { orderNo: open.orderNo, partId, quantity: 500, dueOn: DUE };
    yield* rpc.addOrderLine(repeat).pipe(refusedAs("InvalidState"));
  });

  it("lets sales enter orders, but not roll an increase back", function* () {
    const { customerCode, a } = yield* setup;
    yield* increase(customerCode);
    const line = { specNo: a.specNo, quantity: 500, dueOn: DUE };
    const enter = (extra: { price?: number; rollBackReason?: string }) =>
      rpc.enterSalesOrder({
        customerCode,
        orderDate: EFFECTIVE,
        lines: [{ ...line, ...extra }],
      });
    yield* enter({ price: 2, rollBackReason: "ZZ held" }).pipe(
      asRoles(["sales"]),
      refusedAs("Forbidden", { permission: "prices.edit" }),
    );
    const order = yield* enter({}).pipe(asRoles(["sales"]));
    expect(order.lines[0]!.price).toBe(2.2);
    yield* enter({}).pipe(
      asRoles(["shopfloor"]),
      refusedAs("Forbidden", { permission: "orders.edit" }),
    );
  });

  it("adds lines and charges to an open order", function* () {
    const { customerCode, a, b } = yield* setup;
    const order = yield* rpc.enterSalesOrder({
      customerCode,
      customerPo: "ZZPO-9",
      lines: [{ specNo: a.specNo, quantity: 500, dueOn: DUE }],
      charges: [{ description: "ZZ freight", value: 40, recurring: true }],
    });
    const add = {
      orderNo: order.orderNo,
      lines: [{ specNo: b.specNo, quantity: 1000, dueOn: LATER_DUE }],
      charges: [{ description: "ZZ plates", value: 120 }],
    } as const;
    const after = yield* rpc.addSalesOrderLines(add);
    expect(after.lines.map((l) => [l.lineNo, l.price, l.dueOn, l.customerPo])).toEqual([
      [1, 2, DUE, "ZZPO-9"],
      [2, 1.5, LATER_DUE, "ZZPO-9"],
    ]);
    expect(after.charges.map((c) => c.description)).toEqual(["ZZ freight", "ZZ plates"]);

    // The same item again is another line with its own job.
    const repeated = yield* rpc.addSalesOrderLines({ ...add, charges: [] });
    expect(repeated.lines.map((l) => l.partId)).toEqual([
      after.lines[0]!.partId,
      after.lines[1]!.partId,
      after.lines[1]!.partId,
    ]);
    expect(new Set(repeated.lines.map((l) => l.worksOrderNo)).size).toBe(3);
    yield* sql`UPDATE sales_orders SET status = 'complete' WHERE order_no = ${order.orderNo}`;
    expect(yield* rpc.addSalesOrderLines(add).pipe(Effect.flip)).toMatchObject({
      _tag: "InvalidState",
      message: `Order ${order.orderNo} is complete, so nothing can be added to it`,
    });
    yield* rpc.addSalesOrderLines({ ...add, orderNo: 2_000_000_000 }).pipe(refusedAs("NotFound"));
  });

  it("lists what a customer can order, most recently ordered first", function* () {
    const { customerCode, a, b } = yield* setup;
    yield* fixtures.spec(customerCode, { status: "pending" });
    const archived = yield* fixtures.spec(customerCode);
    yield* sql`UPDATE specs SET archived = true WHERE id = ${archived.specId}`;
    yield* sql`UPDATE spec_versions SET customer_ref = 'ZZREF-7' WHERE id = ${b.specVersionId}`;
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
    const list = (search?: string) =>
      rpc.listOrderItems({ customerCode, ...(search === undefined ? {} : { search }) });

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
    expect((yield* list("zzref")).map((i) => i.specNo)).toEqual([b.specNo]);
    expect(
      (yield* rpc.listOrderItems({ customerCode, specNo: a.specNo })).map((i) => i.specNo),
    ).toEqual([a.specNo]);

    yield* rpc.enterSalesOrder({
      customerCode,
      lines: [{ specNo: a.specNo, quantity: 500, dueOn: DUE }],
    });
    const [top] = yield* list();
    // Ordered now: first in the list, live, and its die is billed only once.
    expect(top).toMatchObject({ specNo: a.specNo, status: "live", quoteCharges: [] });
    expect(top!.lastOrderedOn).not.toBeNull();
    expect((yield* list(a.specNo)).map((i) => i.specNo)).toEqual([a.specNo]);
  });
});
