import { expect, layer } from "@effect/vitest";
import { businessDate, SpecRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, testLayer } from "./support.ts";

const client = RpcTest.makeClient(SpecRpcs);

/** Today plus `offset` days, as an ISO date. */
const day = (offset: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ d: string }>`
      SELECT (${businessDate()}::date + ${offset}::int)::text AS d
    `;
    return row!.d;
  }).pipe(Effect.orDie);

/** A customer price increase effective `offset` days from today, for one customer at `pct`. */
const increase = (
  customerCode: string,
  name: string,
  offset: number,
  pct: number,
  status: "applied" | "draft" = "applied",
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO price_increases (kind, name, status, effective_date, default_pct)
      VALUES ('customer', ${name}, ${status}, ${yield* day(offset)}::date, 0)
      RETURNING id
    `;
    yield* sql`
      INSERT INTO price_increase_customers (increase_id, customer_code, pct)
      VALUES (${row!.id}, ${customerCode}, ${pct})
    `;
  }).pipe(Effect.orDie);

/** A quoted price for an item, `offset` days from today. */
const priced = (
  specId: number,
  offset: number,
  quantity: number,
  price: number,
  extra: { increasePct?: number; currency?: "CAD" | "USD" } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO spec_price_history (spec_id, priced_on, quantity, price, currency_code,
                                      increase_pct, source)
      VALUES (${specId}, ${yield* day(offset)}::date, ${quantity}, ${price},
              ${extra.currency ?? "CAD"}, ${extra.increasePct ?? null}, 'ZZ quote letter.xlsx')
    `;
  }).pipe(Effect.orDie);

layer(testLayer(SpecHandlers))("item price history", (it) => {
  it.effect("reads the history in date order with the increases since the latest date", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      // Inserted out of order: read back oldest date first, then by quantity.
      yield* priced(spec.specId, -100, 50, 14.689, { increasePct: 12 });
      yield* priced(spec.specId, -100, 25, 4.2, { increasePct: 12 });
      yield* priced(spec.specId, -100, 100, 9.5, { increasePct: 12, currency: "USD" });
      yield* priced(spec.specId, -200, 50, 13.115);
      // Before the latest date, in the future, a draft and another customer's: none count.
      yield* increase(customerCode, "ZZ before", -150, 4);
      yield* increase(customerCode, "ZZ future", 10, 6);
      yield* increase(customerCode, "ZZ draft", -20, 9, "draft");
      yield* increase(yield* fixtures.customer(), "ZZ other", -30, 7);
      yield* increase(customerCode, "ZZ second", -10, 3);
      yield* increase(customerCode, "ZZ first", -50, 5);

      const detail = yield* rpc.getSpec({ specNo: spec.specNo });
      const earlier = yield* day(-200);
      const latest = yield* day(-100);
      expect(
        detail.priceHistory.map((r) => [r.pricedOn, r.quantity, r.price, r.currencyCode]),
      ).toEqual([
        [earlier, 50, 13.115, "CAD"],
        [latest, 25, 4.2, "CAD"],
        [latest, 50, 14.689, "CAD"],
        [latest, 100, 9.5, "USD"],
      ]);
      expect(detail.priceHistory[0]).toMatchObject({
        priceUnitCode: "EAC",
        increasePct: null,
        source: "ZZ quote letter.xlsx",
      });
      expect(detail.priceHistory[1]!.increasePct).toBe(12);

      const last = detail.lastPriced!;
      expect(last.pricedOn).toBe(latest);
      expect(last.increasesSince.map((i) => [i.name, i.pct])).toEqual([
        ["ZZ first", 5],
        ["ZZ second", 3],
      ]);
      // +5% then +3% compounds to +8.15%.
      expect(last.increasePct).toBeCloseTo(8.15, 6);
      // Rounded once as a unit price: 3 decimals; USD stays USD.
      expect(
        last.breaks.map((b) => [b.quantity, b.currencyCode, b.price, b.priceWithIncreases]),
      ).toEqual([
        [25, "CAD", 4.2, 4.542],
        [50, "CAD", 14.689, 15.886],
        [100, "USD", 9.5, 10.274],
      ]);
    }),
  );

  it.effect("reads the quotes sent from RL One and the price letters applied, until undone", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      yield* priced(spec.specId, -200, 500, 1.5);
      yield* priced(spec.specId, -90, 500, 1.55);
      const sentQuote = (offset: number, prices: ReadonlyArray<readonly [number, number]>) =>
        Effect.gen(function* () {
          const [quote] = yield* sql<{ id: number; reference: string }>`
            INSERT INTO quotes (quote_no, quote_type, customer_code, spec_id, quote_date, status)
            VALUES (next_number('quote'), 'custom', ${customerCode}, ${spec.specId},
                    ${yield* day(offset)}::date, 'sent')
            RETURNING id, reference
          `;
          yield* sql`
            INSERT INTO quote_sends (quote_id, prices)
            VALUES (${quote!.id}, ${JSON.stringify(
              prices.map(([quantity, unitPrice], seq) => ({
                seq: seq + 1,
                quantity,
                unitPrice,
                total: quantity * unitPrice,
              })),
            )}::jsonb)
          `;
          return quote!.reference;
        }).pipe(Effect.orDie);
      // A quote on the same day as an old letter wins at the quantity both give.
      const reference = yield* sentQuote(-90, [
        [500, 1.6],
        [1000, 1.2],
      ]);
      yield* increase(customerCode, "ZZ letter", -10, 10);
      yield* sql`
        INSERT INTO price_increase_changes
          (increase_id, target, customer_code, spec_version_id, seq, old_price, new_price)
        SELECT pi.id, 'spec_break', ${customerCode}, b.spec_version_id, b.seq, 1.6, 1.76
        FROM price_increases pi
        JOIN price_increase_customers pc ON pc.increase_id = pi.id
        CROSS JOIN spec_versions v JOIN spec_qty_breaks b ON b.spec_version_id = v.id
        WHERE pc.customer_code = ${customerCode} AND v.spec_id = ${spec.specId}
          AND b.quantity = 500
      `;
      const history = Effect.map(rpc.getSpec({ specNo: spec.specNo }), (d) =>
        d.priceHistory.map((r) => [r.pricedOn, r.quantity, r.price, r.source]),
      );
      const before = [
        [yield* day(-200), 500, 1.5, "ZZ quote letter.xlsx"],
        [yield* day(-90), 500, 1.6, `Quote ${reference}`],
        [yield* day(-90), 1000, 1.2, `Quote ${reference}`],
      ];
      expect(yield* history).toEqual([...before, [yield* day(-10), 500, 1.76, "ZZ letter"]]);

      // Undoing the increase takes its prices back out.
      yield* sql`
        UPDATE price_increases SET status = 'draft'
        WHERE id IN (SELECT increase_id FROM price_increase_customers
                     WHERE customer_code = ${customerCode})
      `;
      expect(yield* history).toEqual(before);
    }),
  );

  it.effect("has no increase since when none took effect after the latest date", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      yield* priced(spec.specId, -30, 50, 2.5);
      yield* increase(customerCode, "ZZ old", -60, 5);

      const last = (yield* rpc.getSpec({ specNo: spec.specNo })).lastPriced!;
      expect(last).toMatchObject({ increasesSince: [], increasePct: 0 });
      expect(last.breaks.map((b) => [b.price, b.priceWithIncreases])).toEqual([[2.5, null]]);
    }),
  );

  it.effect("hides the prices and increases from staff without prices.view", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      yield* priced(spec.specId, -100, 50, 14.689, { increasePct: 12 });
      yield* increase(customerCode, "ZZ rise", -10, 5);

      const shopfloor = yield* rpc.getSpec({ specNo: spec.specNo }).pipe(asRoles(["shopfloor"]));
      expect(shopfloor.priceHistory.map((r) => [r.quantity, r.price, r.increasePct])).toEqual([
        [50, null, null],
      ]);
      expect(shopfloor.lastPriced).toMatchObject({ increasesSince: [], increasePct: 0 });
      expect(
        shopfloor.lastPriced!.breaks.map((b) => [b.quantity, b.price, b.priceWithIncreases]),
      ).toEqual([[50, null, null]]);

      const sales = yield* rpc.getSpec({ specNo: spec.specNo }).pipe(asRoles(["sales"]));
      expect(sales.priceHistory[0]!.price).toBe(14.689);
      expect(sales.lastPriced!.breaks[0]!.priceWithIncreases).toBe(15.423);
    }),
  );

  it.effect("shows nothing for an item with no price history", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const spec = yield* fixtures.spec(yield* fixtures.customer());
      const detail = yield* rpc.getSpec({ specNo: spec.specNo });
      expect(detail.priceHistory).toEqual([]);
      expect(detail.lastPriced).toBeNull();
    }),
  );
});
