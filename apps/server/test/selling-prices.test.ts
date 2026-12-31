import { expect, layer } from "@effect/vitest";
import { type IsoDate, OrderEntryRpcs, QuoteRpcs, SalesOrderRpcs, SpecRpcs } from "@rl-one/domain";
import { roundUnitPrice } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { IncreasesLive, increasesHandlers } from "../src/quoting/increases-handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, testUser, ZZ_GRADE, zz } from "./support.ts";

/**
 * Selling prices, as the owner answered the go-live questionnaire (2026-12-14):
 * Q1 the won price plus increases, no recosting; Q2 quantity breaks first, price bands after,
 * both raised by increases; Q3 a line's price never changes the price list; Q6 a minimum
 * order value per quantity break; Q7 increases take effect on their effective date, with a
 * letter per customer and roll-backs as exceptions.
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

/**
 * Prices go by the order date, not today, so these dates are in the past: an applied customer
 * increase dated after today would move other tests' impact window (quoting-increases).
 */
const BEFORE = day("2021-05-31");
const EFFECTIVE = day("2021-06-01");
const LATER = day("2021-09-01");
const DUE = day("2034-07-15");

/** A customer with an approved spec: breaks 500 at 2.00 and 1000 at 1.50 each. */
const setup = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Selling" });
  const machine = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
  return { customerCode, ...spec };
});

/** A made-up book with the shape every book has. */
const validBook = {
  tiers: [{ key: "t1", label: "Tier 1", minMsf: 0 }],
  grades: [
    {
      id: "g1",
      key: ZZ_GRADE,
      label: "ZZ 32",
      wall: "SW",
      flutes: ["C"],
      liner: "kraft",
      prices: [100],
    },
  ],
  adders: [],
  surcharges: [],
  sizeAdders: [],
  setup: [],
};

const clients = Effect.all({
  orders: RpcTest.makeClient(SalesOrderRpcs),
  entry: RpcTest.makeClient(OrderEntryRpcs),
  quotes: RpcTest.makeClient(QuoteRpcs),
  specs: RpcTest.makeClient(SpecRpcs),
});

/** A customer increase of `pct` % for one customer, saved as a draft. */
const draftIncrease = (customerCode: string, pct: number, effectiveDate: IsoDate = EFFECTIVE) =>
  Effect.gen(function* () {
    const { quotes } = yield* clients;
    return yield* quotes.savePriceIncrease({
      kind: "customer",
      name: `ZZ increase ${pct}%`,
      effectiveDate,
      defaultPct: pct,
      customers: [{ customerCode: customerCode, pct, reason: "" }],
    });
  });

const bandPrices = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ fromQty: number; price: number }>`
      SELECT b.from_qty AS "fromQty", b.price_each::float8 AS price
      FROM customer_prices cp JOIN customer_price_bands b ON b.customer_price_id = cp.id
      WHERE cp.customer_code = ${customerCode} ORDER BY b.from_qty
    `;
    return rows.map((r) => [r.fromQty, r.price]);
  }).pipe(Effect.orDie);

const breakPrices = (specVersionId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ price: number }>`
      SELECT price_each::float8 AS price FROM spec_qty_breaks
      WHERE spec_version_id = ${specVersionId} ORDER BY seq
    `;
    return rows.map((r) => r.price);
  }).pipe(Effect.orDie);

layer(
  testLayer(Layer.mergeAll(SalesOrderHandlers, OrderEntryHandlers, SpecHandlers, IncreaseHandlers)),
)("selling prices", (it) => {
  it.effect(
    "prices first orders and repeats alike from the breaks, until staff agree a price list (Q2)",
    () =>
      Effect.gen(function* () {
        const { orders, specs } = yield* clients;
        const { customerCode, specNo, specVersionId } = yield* setup;

        const first = yield* orders.createOrderFromSpec({
          specNo,
          quantity: 1000,
          dueOn: DUE,
          orderDate: BEFORE,
        });
        expect(first.line.price).toBe(1.5);
        expect(first.line.priceSource).toBe("break");
        // The price list starts at the first order's price.
        expect(yield* bandPrices(customerCode)).toEqual([[0, 1.5]]);

        // What that order paid never prices another quantity: 600 takes the 500 break, and
        // 2,000 the 1,000 break.
        const repeat = yield* orders.createOrderFromSpec({
          specNo,
          quantity: 600,
          dueOn: DUE,
          orderDate: BEFORE,
        });
        expect(repeat.line.price).toBe(2);
        expect(repeat.line.priceSource).toBe("break");
        // A repeat line on another order of theirs: the break too.
        const machine = yield* fixtures.machine();
        const other = yield* fixtures.spec(customerCode, { machines: [machine] });
        const second = yield* orders.createOrderFromSpec({
          specNo: other.specNo,
          quantity: 500,
          dueOn: DUE,
        });
        const added = yield* orders.addOrderLine({
          orderNo: second.order.orderNo,
          partId: first.line.partId,
          quantity: 400,
          dueOn: DUE,
        });
        // 400 is below the first break: the first break's price, never the cheaper one paid once.
        expect(added.line).toMatchObject({ price: 2, priceSource: "break" });

        // Saved by staff, the same list is an agreed price and goes before the breaks.
        yield* specs.setCustomerPriceBands({
          customerCode,
          partId: first.line.partId!,
          bands: [{ fromQty: 0, priceEach: 1.5 }],
          reason: "ZZ agreed for any quantity",
        });
        const agreed = yield* orders.createOrderFromSpec({ specNo, quantity: 600, dueOn: DUE });
        expect(agreed.line).toMatchObject({ price: 1.5, priceSource: "band" });
        expect(yield* breakPrices(specVersionId)).toEqual([2, 1.5]);
      }),
  );

  it.effect("never writes a line's price back to the price list or breaks (Q3)", () =>
    Effect.gen(function* () {
      const { orders } = yield* clients;
      const { customerCode, specNo, specVersionId } = yield* setup;
      const { line } = yield* orders.createOrderFromSpec({ specNo, quantity: 1000, dueOn: DUE });

      const changed = yield* orders.updateOrderLine({
        lineId: line.id,
        price: 1.25,
        priceReason: "ZZ agreed",
      });
      expect(changed.price).toBe(1.25);
      expect(changed.priceSource).toBe("manual");
      expect(yield* bandPrices(customerCode)).toEqual([[0, 1.5]]);
      expect(yield* breakPrices(specVersionId)).toEqual([2, 1.5]);

      // A price keyed at entry does not start or change the price list either.
      const other = yield* setup;
      yield* orders.createOrderFromSpec({
        specNo: other.specNo,
        quantity: 1000,
        price: 1.75,
        dueOn: DUE,
      });
      expect(yield* bandPrices(other.customerCode)).toEqual([[0, 1.75]]);
      yield* orders.createOrderFromSpec({
        specNo: other.specNo,
        quantity: 1000,
        price: 1.1,
        priceReason: "ZZ agreed",
        dueOn: DUE,
      });
      expect(yield* bandPrices(other.customerCode)).toEqual([[0, 1.75]]);
    }),
  );

  it.effect("raises won prices only by increases, never by board price changes (Q1)", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { quotes } = yield* clients;
      const { specVersionId } = yield* setup;
      const book = zz("B");
      yield* sql`
          INSERT INTO board_price_books (code, name, effective_date, body)
          VALUES (${book}, 'ZZ book', '2026-01-01', ${JSON.stringify(validBook)}::jsonb)
        `;
      const supplier = yield* quotes.savePriceIncrease({
        kind: "supplier",
        name: "ZZ board up",
        effectiveDate: day("2026-12-01"),
        defaultPct: 10,
        bookCode: book,
      });
      yield* quotes.applyPriceIncrease({ id: supplier.id });
      expect(yield* breakPrices(specVersionId)).toEqual([2, 1.5]);
    }),
  );

  it.effect("takes an approved increase on its effective date, not before (Q7)", () =>
    Effect.gen(function* () {
      const { orders, quotes } = yield* clients;
      const { customerCode, specNo, specVersionId } = yield* setup;
      const draft = yield* draftIncrease(customerCode, 10);
      expect(draft.inEffect).toBe(false);
      const approved = yield* quotes.applyPriceIncrease({ id: draft.id });
      expect(approved.status).toBe("applied");
      // Its date has passed; the order date decides each order's price.
      expect(approved.inEffect).toBe(true);
      // The spec's breaks hold the new prices from approval.
      expect(yield* breakPrices(specVersionId)).toEqual([2.2, 1.65]);

      // A first order dated the day before: the old break price, and the price list
      // starts at today's break price carrying the increase.
      const before = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: DUE,
        orderDate: BEFORE,
      });
      expect(before.line.price).toBe(1.5);
      expect(before.line.priceIncreaseId).toBeNull();
      expect(yield* bandPrices(customerCode)).toEqual([[0, 1.65]]);

      // Repeats: before the date the old price, from the date the new one.
      const repeatBefore = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 2000,
        dueOn: DUE,
        orderDate: BEFORE,
      });
      expect(repeatBefore.line.price).toBe(1.5);
      const repeatAfter = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 2000,
        dueOn: DUE,
        orderDate: EFFECTIVE,
      });
      expect(repeatAfter.line).toMatchObject({
        price: 1.65,
        priceSource: "break",
        priceIncreaseId: draft.id,
        priceIncreaseName: draft.name,
        preIncreasePrice: 1.5,
      });
      // A break-priced order on the date.
      const breakAfter = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 500,
        dueOn: DUE,
        orderDate: EFFECTIVE,
      });
      expect(breakAfter.line).toMatchObject({
        price: 2.2,
        priceSource: "break",
        priceIncreaseId: draft.id,
        preIncreasePrice: 2,
      });

      // Undo still puts every price back, including the price list started in between.
      yield* quotes.undoPriceIncrease({ id: draft.id });
      expect(yield* breakPrices(specVersionId)).toEqual([2, 1.5]);
      expect(yield* bandPrices(customerCode)).toEqual([[0, 1.5]]);
      const afterUndo = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 2000,
        dueOn: DUE,
        orderDate: EFFECTIVE,
      });
      expect(afterUndo.line.price).toBe(1.5);
      expect(afterUndo.line.priceIncreaseId).toBeNull();
    }),
  );

  it.effect("takes increases in date order and lets a hand edit stand", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { orders, quotes } = yield* clients;
      const { customerCode, specNo, specVersionId } = yield* setup;
      const first = yield* draftIncrease(customerCode, 10);
      const second = yield* draftIncrease(customerCode, 10, LATER);
      yield* quotes.applyPriceIncrease({ id: second.id });
      const outOfOrder = yield* quotes.applyPriceIncrease({ id: first.id }).pipe(Effect.flip);
      expect(outOfOrder._tag).toBe("InvalidState");
      yield* quotes.undoPriceIncrease({ id: second.id });
      yield* quotes.applyPriceIncrease({ id: first.id });
      yield* quotes.applyPriceIncrease({ id: second.id });
      expect(yield* breakPrices(specVersionId)).toEqual([2.42, 1.815]);

      const priceOn = (orderDate: IsoDate) =>
        orders
          .createOrderFromSpec({ specNo, quantity: 500, dueOn: DUE, orderDate })
          .pipe(Effect.map(({ line }) => [line.price, line.priceIncreaseId]));
      expect(yield* priceOn(BEFORE)).toEqual([2, null]);
      expect(yield* priceOn(EFFECTIVE)).toEqual([2.2, first.id]);
      expect(yield* priceOn(LATER)).toEqual([2.42, second.id]);

      // A break edited by hand after the increases is taken as it is, on any date.
      yield* sql`
          UPDATE spec_qty_breaks SET price_each = 2.05
          WHERE spec_version_id = ${specVersionId} AND seq = 1
        `;
      expect(yield* priceOn(BEFORE)).toEqual([2.05, null]);
    }),
  );

  it.effect("keeps a price per 1,000 to the cent through an increase and its undo", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { orders, quotes, specs } = yield* clients;
      const { customerCode, specNo, specVersionId } = yield* setup;
      yield* sql`UPDATE spec_versions SET price_unit_code = 'THO' WHERE id = ${specVersionId}`;
      // An item with no quantity break: what its first order paid prices the next ones.
      yield* sql`DELETE FROM spec_qty_breaks WHERE spec_version_id = ${specVersionId}`;
      const order = { specNo, quantity: 750, dueOn: DUE };
      yield* orders.createOrderFromSpec({ ...order, price: 87.65 });
      expect(yield* bandPrices(customerCode)).toEqual([[0, 0.08765]]);

      const increase = yield* draftIncrease(customerCode, 20);
      yield* quotes.applyPriceIncrease({ id: increase.id });
      const priceOn = (orderDate: IsoDate) =>
        orders
          .createOrderFromSpec({ ...order, orderDate })
          .pipe(Effect.map(({ line }) => [line.price, line.preIncreasePrice]));
      expect(yield* priceOn(BEFORE)).toEqual([87.65, null]);
      expect(yield* priceOn(EFFECTIVE)).toEqual([105.18, 87.65]);
      yield* quotes.undoPriceIncrease({ id: increase.id });
      expect(yield* bandPrices(customerCode)).toEqual([[0, 0.08765]]);
      const history = yield* specs.listCustomerPriceHistory({ customerCode });
      expect(history.map((h) => [h.oldPrice, h.newPrice])).toEqual([
        [0.10518, 0.08765],
        [0.08765, 0.10518],
        [null, 0.08765],
      ]);
    }),
  );

  it.effect("rolls lines back to the pre-increase price, recorded on the line (Q7)", () =>
    Effect.gen(function* () {
      const { orders, quotes } = yield* clients;
      const { customerCode, specNo } = yield* setup;
      const increase = yield* draftIncrease(customerCode, 10);
      yield* quotes.applyPriceIncrease({ id: increase.id });
      const a = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 500,
        dueOn: DUE,
        orderDate: EFFECTIVE,
      });
      const b = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: DUE,
        orderDate: EFFECTIVE,
      });
      const manual = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 1000,
        price: 1.4,
        priceReason: "ZZ agreed",
        dueOn: DUE,
        orderDate: EFFECTIVE,
      });

      const noReason = yield* orders
        .rollBackOrderLinePrices({ lineIds: [a.line.id], reason: "  " })
        .pipe(Effect.flip);
      expect(noReason._tag).toBe("ValidationFailed");
      const notIncreased = yield* orders
        .rollBackOrderLinePrices({ lineIds: [a.line.id, manual.line.id], reason: "ZZ deal" })
        .pipe(Effect.flip);
      expect(notIncreased._tag).toBe("InvalidState");

      // Several orders at once.
      const lines = yield* orders.rollBackOrderLinePrices({
        lineIds: [a.line.id, b.line.id],
        reason: "ZZ agreed to hold the price",
      });
      expect(lines.map((l) => [l.price, l.rolledBackFrom])).toEqual([
        [2, 2.2],
        [1.5, 1.65],
      ]);
      expect(lines[0]).toMatchObject({
        rolledBackBy: testUser.name,
        rollbackReason: "ZZ agreed to hold the price",
        rolledBackIncreaseName: increase.name,
        priceIncreaseId: null,
        preIncreasePrice: null,
      });
      expect(lines[0]!.rolledBackAt).toBeInstanceOf(Date);
      const again = yield* orders
        .rollBackOrderLinePrices({ lineIds: [a.line.id], reason: "ZZ again" })
        .pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");

      // The increase's lines: priced at it or rolled back from it.
      const atIncrease = yield* orders.listOrderLines({ priceIncreaseId: increase.id });
      expect(atIncrease.map((l) => l.id).sort()).toEqual([a.line.id, b.line.id].sort());
    }),
  );

  it.effect("refuses a line below the break's minimum order value unless accepted (Q6)", () =>
    Effect.gen(function* () {
      const { orders, specs } = yield* clients;
      const { specNo } = yield* setup;
      // The spec is approved: minimums are set in place.
      const spec = yield* specs.setSpecMinOrderValues({
        specNo,
        minimums: [
          { quantity: 500, minOrderValue: 1200 },
          { quantity: 1000, minOrderValue: null },
        ],
      });
      expect(spec.qtyBreaks.map((b) => b.minOrderValue)).toEqual([1200, null]);
      // Minimums are selling terms: staff without prices.view see none.
      const blind = yield* specs.getSpec({ specNo }).pipe(asRoles(["readonly"]));
      expect(blind.qtyBreaks.map((b) => b.minOrderValue)).toEqual([null, null]);
      const unknown = yield* specs
        .setSpecMinOrderValues({ specNo, minimums: [{ quantity: 750, minOrderValue: 1 }] })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("ValidationFailed");

      // 550 at 2.00 = 1,100, in the 500 break.
      const refused = yield* orders
        .createOrderFromSpec({ specNo, quantity: 550, price: 2, dueOn: DUE })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "BelowMinimumOrderValue",
        breakQuantity: 500,
        minOrderValue: 1200,
        lineValue: 1100,
      });
      const accepted = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 550,
        price: 2,
        dueOn: DUE,
        acceptBelowMinimum: true,
      });
      expect(accepted.line).toMatchObject({
        belowMinOrderValue: 1200,
        belowMinAcceptedBy: testUser.name,
      });
      // At or above the minimum, and breaks with none, pass without a word.
      const ok = yield* orders.createOrderFromSpec({ specNo, quantity: 600, dueOn: DUE });
      expect(ok.line.belowMinOrderValue).toBeNull();
      const big = yield* orders.createOrderFromSpec({ specNo, quantity: 1000, dueOn: DUE });
      expect(big.line.belowMinOrderValue).toBeNull();
      // Below the smallest break the smallest break's minimum applies.
      const small = yield* orders
        .createOrderFromSpec({ specNo, quantity: 100, price: 2, dueOn: DUE })
        .pipe(Effect.flip);
      expect(small._tag).toBe("BelowMinimumOrderValue");
    }),
  );

  it.effect("shows the last order and the increases since, record-only ones included", () =>
    Effect.gen(function* () {
      const { entry, orders, quotes, specs } = yield* clients;
      const { customerCode, specNo, specVersionId } = yield* setup;
      const preview = (orderDate?: IsoDate) =>
        entry.previewOrderLine({
          specNo,
          versionNo: 1,
          quantity: 600,
          ...(orderDate ? { orderDate } : {}),
        });
      expect((yield* preview()).lastOrder).toBeNull();

      const first = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: DUE,
        orderDate: BEFORE,
      });

      // A later increase, approved first: one the prices do not include yet.
      const later = yield* draftIncrease(customerCode, 10, LATER);
      yield* quotes.applyPriceIncrease({ id: later.id });
      expect(yield* bandPrices(customerCode)).toEqual([[0, 1.65]]);

      // A past increase the prices already include: recorded, not applied. It changes no
      // price, sends no letter and is not held to the date order of applied increases.
      const past = yield* quotes.savePriceIncrease({
        kind: "customer",
        name: "ZZ past increase",
        effectiveDate: EFFECTIVE,
        defaultPct: 5,
        recordOnly: true,
        customers: [{ customerCode, pct: 5, reason: "" }],
      });
      expect(past.recordOnly).toBe(true);
      const recorded = yield* quotes.applyPriceIncrease({ id: past.id });
      expect(recorded.status).toBe("applied");
      expect(yield* bandPrices(customerCode)).toEqual([[0, 1.65]]);
      expect(yield* breakPrices(specVersionId)).toEqual([2.2, 1.65]);
      expect(yield* quotes.priceIncreaseLetters({ id: past.id })).toEqual([]);

      const today = (yield* preview()).lastOrder!;
      expect(today).toMatchObject({
        orderNo: first.order.orderNo,
        orderDate: BEFORE,
        versionNo: 1,
        quantity: 1000,
        priceUnitCode: first.line.priceUnitCode,
        price: 1.5,
      });
      expect(today.increasesSince.map((i) => [i.name, i.effectiveDate, i.pct])).toEqual([
        ["ZZ past increase", EFFECTIVE, 5],
        ["ZZ increase 10%", LATER, 10],
      ]);
      expect(today.increasePct).toBeCloseTo(15.5, 6);
      expect(today.priceWithIncreases).toBe(roundUnitPrice(1.5 * 1.05 * 1.1));

      // Priced as of an order date between the two: only the first counts.
      const between = (yield* preview(day("2021-07-01"))).lastOrder!;
      expect(between.increasesSince.map((i) => i.name)).toEqual(["ZZ past increase"]);
      expect(between.priceWithIncreases).toBe(roundUnitPrice(1.5 * 1.05));
      // Before the last order there was none.
      expect((yield* preview(day("2021-05-01"))).lastOrder).toBeNull();

      // The item shows it too.
      const spec = yield* specs.getSpec({ specNo });
      expect(spec.lastOrder?.orderNo).toBe(first.order.orderNo);
      expect(spec.lastOrder?.increasesSince).toHaveLength(2);

      // Undoing a record-only increase puts it back to a draft and changes no price.
      const undone = yield* quotes.undoPriceIncrease({ id: past.id });
      expect(undone.status).toBe("draft");
      expect(yield* bandPrices(customerCode)).toEqual([[0, 1.65]]);
      expect((yield* preview()).lastOrder!.increasesSince).toHaveLength(1);
    }),
  );

  it.effect("hides the last order's prices from staff who don't see prices", () =>
    Effect.gen(function* () {
      const { orders, specs } = yield* clients;
      const { specNo } = yield* setup;
      yield* orders.createOrderFromSpec({ specNo, quantity: 1000, dueOn: DUE, orderDate: BEFORE });
      const hidden = yield* specs.getSpec({ specNo }).pipe(asRoles(["production"]));
      expect(hidden.lastOrder).toMatchObject({
        quantity: 1000,
        price: null,
        increasesSince: [],
        priceWithIncreases: null,
      });
    }),
  );

  it.effect("writes one letter per customer with old and new prices (Q7)", () =>
    Effect.gen(function* () {
      const { orders, quotes } = yield* clients;
      const a = yield* setup;
      const b = yield* setup;
      // Customer A has ordered: their price list has that one break's price for every quantity,
      // while an order for 500 still takes the 500 break, so the letter tells them both.
      yield* orders.createOrderFromSpec({ specNo: a.specNo, quantity: 1000, dueOn: DUE });
      const increase = yield* quotes.savePriceIncrease({
        kind: "customer",
        name: "ZZ letters",
        effectiveDate: EFFECTIVE,
        defaultPct: 10,
        customers: [
          { customerCode: a.customerCode, pct: 10, reason: "" },
          { customerCode: b.customerCode, pct: 5, reason: "ZZ smaller" },
        ],
      });
      const draftLetters = yield* quotes.priceIncreaseLetters({ id: increase.id });
      const items = (code: string) =>
        draftLetters
          .find((l) => l.customerCode === code)!
          .items.map((i) => [i.basis, i.quantity, i.oldPrice, i.newPrice]);
      expect(items(a.customerCode)).toEqual([
        ["break", 500, 2, 2.2],
        ["break", 1000, 1.5, 1.65],
      ]);
      expect(items(b.customerCode)).toEqual([
        ["break", 500, 2, 2.1],
        ["break", 1000, 1.5, 1.575],
      ]);
      expect(draftLetters.find((l) => l.customerCode === b.customerCode)).toMatchObject({
        status: "draft",
        pct: 5,
        effectiveDate: EFFECTIVE,
        customerName: "ZZ Selling",
      });

      yield* quotes.applyPriceIncrease({ id: increase.id });
      const [only] = yield* quotes.priceIncreaseLetters({
        id: increase.id,
        customerCode: b.customerCode,
      });
      expect(only!.status).toBe("applied");
      expect(only!.items.map((i) => [i.partNo, i.oldPrice, i.newPrice])).toEqual([
        [b.specNo, 2, 2.1],
        [b.specNo, 1.5, 1.575],
      ]);
    }),
  );

  it.effect("tells a customer their breaks, and their price list where it says more", () =>
    Effect.gen(function* () {
      const { quotes, specs } = yield* clients;
      const { customerCode, specNo, specVersionId } = yield* setup;
      yield* specs.setCustomerPriceBands({
        customerCode,
        partId: yield* fixtures.finishedPart(specVersionId, customerCode),
        bands: [
          { fromQty: 0, priceEach: 1.5 },
          { fromQty: 5000, priceEach: 1.2 },
        ],
        reason: "ZZ agreed",
      });
      const increase = yield* draftIncrease(customerCode, 10);
      const told = quotes
        .priceIncreaseLetters({ id: increase.id })
        .pipe(
          Effect.map(([letter]) =>
            letter!.items.map((i) => [i.partNo, i.basis, i.quantity, i.oldPrice, i.newPrice]),
          ),
        );
      const expected = [
        [specNo, "break", 500, 2, 2.2],
        [specNo, "break", 1000, 1.5, 1.65],
        [specNo, "band", 5000, 1.2, 1.32],
      ];
      expect(yield* told).toEqual(expected);
      yield* quotes.applyPriceIncrease({ id: increase.id });
      expect(yield* told).toEqual(expected);
    }),
  );

  it.effect("shows today's price until an approved increase starts, and the one to come", () =>
    rolledBack(
      Effect.gen(function* () {
        const { entry, orders, quotes, specs } = yield* clients;
        const { customerCode, specNo } = yield* setup;
        yield* orders.createOrderFromSpec({ specNo, quantity: 1000, dueOn: DUE });
        const from = day("2034-06-01");
        const increase = yield* draftIncrease(customerCode, 10, from);
        yield* quotes.applyPriceIncrease({ id: increase.id });

        const { qtyBreaks } = yield* specs.getSpec({ specNo });
        expect(qtyBreaks.map((b) => [b.quantity, b.priceEach, b.beforeIncrease])).toEqual([
          [500, 2.2, { priceEach: 2, until: from }],
          [1000, 1.65, { priceEach: 1.5, until: from }],
        ]);
        const [list] = yield* specs.listCustomerPrices({ customerCode });
        expect(list!.bands).toMatchObject([
          { priceEach: 1.65, beforeIncrease: { priceEach: 1.5, until: from } },
        ]);

        const proposed = (orderDate: IsoDate) =>
          entry
            .previewOrderLine({ specNo, versionNo: 1, quantity: 500, orderDate })
            .pipe(Effect.map((p) => [p.proposed!.price, p.proposed!.toCome]));
        expect(yield* proposed(BEFORE)).toEqual([2, { price: 2.2, from }]);
        expect(yield* proposed(from)).toEqual([2.2, null]);

        const hidden = yield* specs.getSpec({ specNo }).pipe(asRoles(["production"]));
        expect(hidden.qtyBreaks.map((b) => b.beforeIncrease)).toEqual([null, null]);
      }),
    ),
  );

  it.effect("writes a US dollar customer's letter at the US dollar prices they are charged", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { entry, quotes, specs } = yield* clients;
        yield* sql`
          INSERT INTO quoting_settings (id, value) VALUES (1, '{"usdSell": 1.25}'::jsonb)
          ON CONFLICT (id) DO UPDATE
          SET value = quoting_settings.value || '{"usdSell": 1.25}'::jsonb
        `;
        const { customerCode, specNo } = yield* setup;
        yield* sql`UPDATE customers SET currency_code = 'USD' WHERE code = ${customerCode}`;
        // A second item with its own US dollar price list, which is not converted.
        const listed = yield* fixtures.spec(customerCode);
        yield* specs.setCustomerPriceBands({
          customerCode,
          partId: yield* fixtures.finishedPart(listed.specVersionId, customerCode),
          currencyCode: "USD",
          bands: [{ fromQty: 0, priceEach: 3 }],
          reason: "ZZ agreed",
        });

        const increase = yield* draftIncrease(customerCode, 10);
        const letterItems = () =>
          Effect.gen(function* () {
            const [letter] = yield* quotes.priceIncreaseLetters({ id: increase.id });
            expect(letter!.currencyCode).toBe("USD");
            return letter!.items.map((i) => [i.partNo, i.quantity, i.oldPrice, i.newPrice]);
          });
        // C$2.00 and C$1.50 at 1.25, and 10% more.
        const expected = [
          [specNo, 500, 1.6, 1.76],
          [specNo, 1000, 1.2, 1.32],
          [listed.specNo, 0, 3, 3.3],
        ];
        expect(yield* letterItems()).toEqual(expected);
        yield* quotes.applyPriceIncrease({ id: increase.id });
        expect(yield* letterItems()).toEqual(expected);

        const charged = (item: string, orderDate: IsoDate) =>
          entry
            .previewOrderLine({ specNo: item, versionNo: 1, quantity: 500, orderDate })
            .pipe(Effect.map((p) => p.price));
        expect([yield* charged(specNo, BEFORE), yield* charged(specNo, EFFECTIVE)]).toEqual([
          1.6, 1.76,
        ]);
        expect([
          yield* charged(listed.specNo, BEFORE),
          yield* charged(listed.specNo, EFFECTIVE),
        ]).toEqual([3, 3.3]);

        // Until an increase starts, the item page has today's US$ price and the one to come.
        const from = day("2034-06-01");
        yield* quotes.undoPriceIncrease({ id: increase.id });
        const later = yield* draftIncrease(customerCode, 10, from);
        yield* quotes.applyPriceIncrease({ id: later.id });
        const usd = yield* specs.getSpec({ specNo });
        expect(usd.usdPrices!.breaks.map((b) => [b.priceEach, b.toCome])).toEqual([
          [1.6, { priceEach: 1.76, from }],
          [1.2, { priceEach: 1.32, from }],
        ]);
      }),
    ),
  );
});
