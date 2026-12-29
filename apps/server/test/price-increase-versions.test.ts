import { expect, layer } from "@effect/vitest";
import { type IsoDate, OrderEntryRpcs, QuoteRpcs, SalesOrderRpcs, SpecRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * A customer price increase and the versions of an item (docs/departures.md, "Price increases
 * can be undone, and take effect on their date"): an order dated before the increase pays the
 * old price and one dated on or after it the new, whichever version is ordered. Rolled back,
 * so other files' increase impact never sees these.
 */

const day = (s: string) => s as IsoDate;
const BEFORE = day("2031-02-28");
const EFFECTIVE = day("2031-03-01");
const DUE = day("2034-07-15");

const clients = Effect.all({
  orders: RpcTest.makeClient(SalesOrderRpcs),
  entry: RpcTest.makeClient(OrderEntryRpcs),
  quotes: RpcTest.makeClient(QuoteRpcs),
  specs: RpcTest.makeClient(SpecRpcs),
});

/** A customer with an approved item: breaks 500 at 2.00 and 1,000 at 1.50 each. */
const setup = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Versions" });
  const spec = yield* fixtures.spec(customerCode, { machines: [yield* fixtures.machine()] });
  return { customerCode, ...spec };
});

/**
 * Approves a 10% increase from `EFFECTIVE`, then moves the customer's items and the approval
 * back a day: one rolled-back transaction has one time, and undo and the letters tell what was
 * made after an approval from what was there.
 */
const approveIncrease = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { quotes } = yield* clients;
    const draft = yield* quotes.savePriceIncrease({
      kind: "customer",
      name: "ZZ 10%",
      effectiveDate: EFFECTIVE,
      defaultPct: 10,
      customers: [{ customerCode, pct: 10, reason: "" }],
    });
    yield* quotes.applyPriceIncrease({ id: draft.id });
    yield* sql`
      UPDATE price_increases SET applied_at = applied_at - interval '1 day' WHERE id = ${draft.id}
    `;
    yield* sql`
      UPDATE spec_versions SET created_at = created_at - interval '1 day'
      WHERE spec_id IN (SELECT id FROM specs WHERE customer_code = ${customerCode})
    `;
    yield* sql`
      UPDATE specs SET created_at = created_at - interval '1 day'
      WHERE customer_code = ${customerCode}
    `;
    return draft.id;
  });

/** What 500 and 1,000 of a version cost, ordered on a date. */
const pricesOn = (specNo: string, versionNo: number, orderDate: IsoDate) =>
  Effect.gen(function* () {
    const { entry } = yield* clients;
    return yield* Effect.forEach([500, 1000], (quantity) =>
      entry
        .previewOrderLine({ specNo, versionNo, quantity, orderDate })
        .pipe(Effect.map((p) => p.price)),
    );
  });

/** A version's break prices and markups on file, whatever the date. */
const breaksOf = (specNo: string, versionNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ price: number; markup: number }>`
      SELECT b.price_each::float8 AS price, b.markup_pct::float8 AS markup
      FROM spec_qty_breaks b
      JOIN spec_versions v ON v.id = b.spec_version_id JOIN specs s ON s.id = v.spec_id
      WHERE s.item_no = ${specNo} AND v.version_no = ${versionNo} ORDER BY b.seq
    `;
    return rows.map((r) => [r.price, r.markup]);
  });

const ORIGINAL = [
  [2, 53.85],
  [1.5, 50],
];
const RAISED = [
  [2.2, 69.23],
  [1.65, 65],
];

layer(
  testLayer(Layer.mergeAll(SalesOrderHandlers, OrderEntryHandlers, SpecHandlers, QuoteHandlers)),
)("customer price increases and item versions", (it) => {
  it.effect("keeps the old price on a new version until the approved increase takes effect", () =>
    rolledBack(
      Effect.gen(function* () {
        const { orders, quotes, specs } = yield* clients;
        const { customerCode, specNo } = yield* setup;
        const increase = yield* approveIncrease(customerCode);
        yield* specs.raiseSpecVersion({ specNo, versionReason: "ZZ new print" });
        yield* specs.setSpecStatus({ specNo, status: "approved" });

        for (const versionNo of [1, 2]) {
          expect(yield* pricesOn(specNo, versionNo, BEFORE)).toEqual([2, 1.5]);
          expect(yield* pricesOn(specNo, versionNo, EFFECTIVE)).toEqual([2.2, 1.65]);
        }
        // 500 of the new version ordered today, before the increase: 500 x 2.00.
        const { line } = yield* orders.createOrderFromSpec({ specNo, quantity: 500, dueOn: DUE });
        expect({ price: line.price, value: line.lineValue }).toEqual({ price: 2, value: 1000 });

        // Undo puts both versions back.
        yield* quotes.undoPriceIncrease({ id: increase });
        expect(yield* breaksOf(specNo, 1)).toEqual(ORIGINAL);
        expect(yield* breaksOf(specNo, 2)).toEqual(ORIGINAL);
        expect(yield* pricesOn(specNo, 2, EFFECTIVE)).toEqual([2, 1.5]);
      }),
    ),
  );

  it.effect("keeps an approved increase on its breaks when the item's breaks change", () =>
    rolledBack(
      Effect.gen(function* () {
        const { quotes, specs } = yield* clients;
        const { customerCode, specNo } = yield* setup;
        const increase = yield* approveIncrease(customerCode);
        // A break of 250 goes in before the two raised ones, which move down a place.
        const raised = [
          { quantity: 500, totalCostPer1000: 1300, priceEach: 2.2 },
          { quantity: 1000, totalCostPer1000: 1000, priceEach: 1.65 },
        ];
        yield* specs.setSpecQtyBreaks({
          specNo,
          breaks: [{ quantity: 250, priceEach: 3 }, ...raised],
        });
        expect(yield* pricesOn(specNo, 1, BEFORE)).toEqual([2, 1.5]);
        expect(yield* pricesOn(specNo, 1, EFFECTIVE)).toEqual([2.2, 1.65]);

        // With a raised break gone there is nothing to put its old price back on.
        yield* specs.setSpecQtyBreaks({ specNo, breaks: raised.slice(1) });
        const refused = yield* quotes.undoPriceIncrease({ id: increase }).pipe(Effect.flip);
        expect(refused).toMatchObject({ _tag: "InvalidState" });
      }),
    ),
  );

  it.effect("prices a copy of an item as the item, and another customer's at today's price", () =>
    rolledBack(
      Effect.gen(function* () {
        const { quotes, specs } = yield* clients;
        const { customerCode, specNo } = yield* setup;
        const increase = yield* approveIncrease(customerCode);
        const copy = yield* specs.cloneSpec({ specNo });
        expect(yield* pricesOn(copy.specNo, 1, BEFORE)).toEqual([2, 1.5]);
        expect(yield* pricesOn(copy.specNo, 1, EFFECTIVE)).toEqual([2.2, 1.65]);

        // The increase is not the other customer's: they pay the old price on any date.
        const other = yield* fixtures.customer(zz("C"), { name: "ZZ Other" });
        const theirs = yield* specs.cloneSpec({ specNo, customerCode: other });
        expect(yield* breaksOf(theirs.specNo, 1)).toEqual(ORIGINAL);
        expect(yield* pricesOn(theirs.specNo, 1, EFFECTIVE)).toEqual([2, 1.5]);

        // The letter says what the increase set when it was approved, not the copy.
        const [letter] = yield* quotes.priceIncreaseLetters({ id: increase });
        expect(letter!.items.map((i) => [i.partNo, i.oldPrice, i.newPrice])).toEqual([
          [specNo, 2, 2.2],
          [specNo, 1.5, 1.65],
        ]);

        yield* quotes.undoPriceIncrease({ id: increase });
        expect(yield* breaksOf(specNo, 1)).toEqual(ORIGINAL);
        expect(yield* breaksOf(copy.specNo, 1)).toEqual(ORIGINAL);
      }),
    ),
  );

  it.effect("raises the version on sale, and a newer draft's prices that nobody has changed", () =>
    rolledBack(
      Effect.gen(function* () {
        const { entry, quotes, specs } = yield* clients;
        const { customerCode, specNo } = yield* setup;
        // Version 2 is started: its 1,000 price is already set to 1.80, its 500 is as before.
        yield* specs.raiseSpecVersion({ specNo, versionReason: "ZZ new print" });
        yield* specs.setSpecQtyBreaks({
          specNo,
          breaks: [
            { quantity: 500, totalCostPer1000: 1300, priceEach: 2 },
            { quantity: 1000, totalCostPer1000: 1000, priceEach: 1.8 },
          ],
        });
        const draft = yield* breaksOf(specNo, 2);

        const increase = yield* approveIncrease(customerCode);
        const [item] = yield* entry.listOrderItems({ customerCode });
        expect(item).toMatchObject({ specNo, versionNo: 1, latestVersion: 2 });
        expect(yield* pricesOn(specNo, 1, BEFORE)).toEqual([2, 1.5]);
        expect(yield* pricesOn(specNo, 1, EFFECTIVE)).toEqual([2.2, 1.65]);
        expect(yield* pricesOn(specNo, 2, BEFORE)).toEqual([2, 1.8]);
        expect(yield* pricesOn(specNo, 2, EFFECTIVE)).toEqual([2.2, 1.8]);

        // One item raised, and one set of prices in the letter: those of the version on sale.
        const impact = yield* quotes.priceIncreaseImpact({ id: increase });
        expect(impact.rows[0]!.specCount).toBe(1);
        const [letter] = yield* quotes.priceIncreaseLetters({ id: increase });
        expect(letter!.items.map((i) => [i.partNo, i.quantity, i.newPrice])).toEqual([
          [specNo, 500, 2.2],
          [specNo, 1000, 1.65],
        ]);

        yield* quotes.undoPriceIncrease({ id: increase });
        expect(yield* breaksOf(specNo, 1)).toEqual(ORIGINAL);
        expect(yield* breaksOf(specNo, 2)).toEqual(draft);
      }),
    ),
  );

  it.effect("refuses to undo once a newer version has raised prices it cannot put back", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { quotes, specs } = yield* clients;
        const { customerCode, specId, specNo } = yield* setup;
        const increase = yield* approveIncrease(customerCode);
        yield* specs.raiseSpecVersion({ specNo, versionReason: "ZZ new print" });
        // As a won requote's version is, or one raised before versions kept their increases.
        yield* sql`
          DELETE FROM price_increase_changes WHERE spec_version_id =
            (SELECT id FROM spec_versions WHERE spec_id = ${specId} AND version_no = 2)
        `;
        const refused = yield* quotes.undoPriceIncrease({ id: increase }).pipe(Effect.flip);
        expect(refused).toMatchObject({ _tag: "InvalidState" });
        expect(yield* breaksOf(specNo, 1)).toEqual(RAISED);
      }),
    ),
  );
});
