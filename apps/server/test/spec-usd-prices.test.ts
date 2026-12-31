import { expect, layer } from "@effect/vitest";
import { type IsoDate, OrderEntryRpcs, SpecRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { OrderEntryHandlers } from "../src/sales/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * The US$ prices of an item's breaks (docs/sales.md, "Orders in US dollars"): what the item page
 * shows beside the Canadian ones is what an order for that quantity is priced at. Made-up ZZ
 * data only; the divisor is set in a transaction that is rolled back.
 */

const DUE = "2034-07-15" as IsoDate;

const clients = Effect.all({
  entry: RpcTest.makeClient(OrderEntryRpcs),
  specs: RpcTest.makeClient(SpecRpcs),
});

const setUsdSell = (rate: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO quoting_settings (id, value) VALUES (1, jsonb_build_object('usdSell', ${rate}::float8))
      ON CONFLICT (id) DO UPDATE
      SET value = quoting_settings.value || jsonb_build_object('usdSell', ${rate}::float8)
    `;
  }).pipe(Effect.orDie);

/** An approved item of a customer in `currency`: 500 at C$2.00 and 1,000 at C$1.50 each. */
const itemIn = (currency: "CAD" | "USD") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Dollars" });
    yield* sql`UPDATE customers SET currency_code = ${currency} WHERE code = ${customerCode}`;
    const machine = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
    return { customerCode, ...spec };
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(OrderEntryHandlers, SpecHandlers)))("an item's US$ prices", (it) => {
  /** What order entry proposes for each of `quantities`, per the item's price unit. */
  const proposed = (specNo: string, quantities: ReadonlyArray<number>) =>
    Effect.gen(function* () {
      const { entry } = yield* clients;
      return yield* Effect.forEach(quantities, (quantity) =>
        entry
          .previewOrderLine({ specNo, versionNo: 1, quantity })
          .pipe(Effect.map((line) => line.proposed?.price ?? null)),
      );
    });

  it.effect("are the break ÷ the selling divisor, then the customer's US$ price list", () =>
    rolledBack(
      Effect.gen(function* () {
        // C$2.00 and C$1.50 ÷ 1.32 = 1.51515 and 1.13636, to 3 decimals.
        yield* setUsdSell(1.32);
        const { entry, specs } = yield* clients;
        const { customerCode, specNo } = yield* itemIn("USD");
        const spec = yield* specs.getSpec({ specNo });
        expect(spec.currencyCode).toBe("USD");
        // The item's own prices stay as they are held, in Canadian dollars.
        expect(spec.qtyBreaks.map((b) => b.priceEach)).toEqual([2, 1.5]);
        expect(spec.usdPrices).toEqual({
          rate: 1.32,
          breaks: [
            { seq: 1, priceEach: 1.515, from: "break", beforeIncrease: false },
            { seq: 2, priceEach: 1.136, from: "break", beforeIncrease: false },
          ],
        });
        expect(yield* proposed(specNo, [500, 1000])).toEqual([1.515, 1.136]);

        // What a first order paid is not an agreed price: the page and the next order follow the
        // divisor. A US$ list staff agree goes before any break, whatever the divisor has become.
        const order = yield* entry.enterSalesOrder({
          customerCode,
          lines: [{ specNo, quantity: 500, dueOn: DUE }],
        });
        expect(order.lines.map((l) => l.price)).toEqual([1.515]);
        yield* setUsdSell(1.5);
        expect(yield* proposed(specNo, [500, 1000])).toEqual([1.333, 1]);
        yield* specs.setCustomerPriceBands({
          customerCode,
          partId: order.lines[0]!.partId!,
          currencyCode: "USD",
          bands: [{ fromQty: 0, priceEach: 1.515 }],
          reason: "ZZ agreed in US$",
        });
        const listed = yield* specs.getSpec({ specNo });
        const orders = yield* proposed(specNo, [500, 1000]);
        expect(listed.usdPrices?.rate).toBe(1.5);
        expect(listed.usdPrices?.breaks.map((b) => b.priceEach)).toEqual(orders);
        expect(listed.usdPrices?.breaks[0]).toMatchObject({ priceEach: 1.515, from: "priceList" });
      }),
    ),
  );

  it.effect("are per piece for an item sold per 1,000, as an order rounds them", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* setUsdSell(1.32);
        const sql = yield* SqlClient.SqlClient;
        const { specs } = yield* clients;
        const { specNo, specVersionId } = yield* itemIn("USD");
        yield* sql`UPDATE spec_versions SET price_unit_code = 'THO' WHERE id = ${specVersionId}`;
        const spec = yield* specs.getSpec({ specNo });
        const perThousand = spec.usdPrices!.breaks.map((b) => b.priceEach! * 1000);
        expect(perThousand).toEqual([1515, 1136]);
        expect(yield* proposed(specNo, [500, 1000])).toEqual(perThousand);
      }),
    ),
  );

  it.effect("are left out for a C$ customer, and for staff who don't see prices", () =>
    rolledBack(
      Effect.gen(function* () {
        const { specs } = yield* clients;
        const cad = yield* specs.getSpec({ specNo: (yield* itemIn("CAD")).specNo });
        expect(cad).toMatchObject({ currencyCode: "CAD", usdPrices: null });
        const { specNo } = yield* itemIn("USD");
        const hidden = yield* specs.getSpec({ specNo }).pipe(asRoles(["readonly"]));
        expect(hidden).toMatchObject({ currencyCode: "USD", usdPrices: null });
        expect(hidden.qtyBreaks.map((b) => b.priceEach)).toEqual([null, null]);
      }),
    ),
  );
});
