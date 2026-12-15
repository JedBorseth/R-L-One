import { expect, layer } from "@effect/vitest";
import { type IsoDate, QuoteRpcs, SalesOrderRpcs, SpecRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { IncreasesLive, increasesHandlers } from "../src/quoting/increases-handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, testLayer } from "./support.ts";

/** The price-increase RPCs on their own; the other quoting RPCs are placeholders here. */
const IncreaseHandlers = QuoteRpcs.toLayer(
  Effect.gen(function* () {
    const placeholders = Object.fromEntries(
      [...QuoteRpcs.requests.keys()].map((tag) => [tag, todo(tag)]),
    ) as unknown as QuoteHandlerFns;
    return { ...placeholders, ...(yield* increasesHandlers) };
  }),
).pipe(Layer.provide(IncreasesLive));

const day = (s: string) => s as IsoDate;

/** A delivery address of the customer. */
const deliveryAddress = (customerCode: string, number: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO delivery_addresses (customer_code, number, name)
      VALUES (${customerCode}, ${number}, ${`ZZ depot ${number}`})
      RETURNING id
    `;
    return row!.id;
  }).pipe(Effect.orDie);

/** A customer whose spec has had its first order (so a default price list at 1.50 exists). */
const repeatPart = Effect.gen(function* () {
  const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
  const customerCode = yield* fixtures.customer();
  const { specNo } = yield* fixtures.spec(customerCode);
  const first = yield* orders.createOrderFromSpec({
    specNo,
    quantity: 1000,
    dueOn: day("2033-03-01"),
  });
  return { customerCode, specNo, partId: first.line.partId };
});

layer(testLayer(Layer.mergeAll(SpecHandlers, SalesOrderHandlers, IncreaseHandlers)))(
  "deliver-to prices",
  (it) => {
    it.effect("prices orders delivered to an address from its own list", () =>
      Effect.gen(function* () {
        const prices = yield* RpcTest.makeClient(SpecRpcs);
        const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
        const { customerCode, specNo, partId } = yield* repeatPart;
        const depot = yield* deliveryAddress(customerCode, 2);
        const elsewhere = yield* deliveryAddress(customerCode, 3);

        const deliverTo = yield* prices.setCustomerPriceBands({
          customerCode,
          partId,
          deliveryAddressId: depot,
          bands: [
            { fromQty: 0, priceEach: 1.8 },
            { fromQty: 5000, priceEach: 1.6 },
          ],
          reason: "ZZ depot surcharge",
        });
        expect(deliverTo).toMatchObject({
          deliveryAddressId: depot,
          deliveryAddressNumber: 2,
          deliveryAddressName: "ZZ depot 2",
        });

        const lists = yield* prices.listCustomerPrices({ customerCode });
        expect(
          lists.map((p) => [p.deliveryAddressNumber, p.bands.map((b) => b.priceEach)]),
        ).toEqual([
          [null, [1.5]],
          [2, [1.8, 1.6]],
        ]);
        const forDepot = yield* prices.listCustomerPrices({ deliveryAddressId: depot });
        expect(forDepot.map((p) => p.id)).toEqual([deliverTo.id]);
        const history = yield* prices.listCustomerPriceHistory({ customerPriceId: deliverTo.id });
        expect(history.every((h) => h.deliveryAddressNumber === 2)).toBe(true);

        // A repeat order delivered to the depot takes the depot's bands.
        const toDepot = yield* orders.createOrderFromSpec({
          specNo,
          quantity: 750,
          dueOn: day("2033-04-01"),
          deliveryAddressId: depot,
        });
        expect(toDepot.line.price).toBe(1.8);
        // Q2: a quoted break still prices the order from the spec first.
        const quoted = yield* orders.createOrderFromSpec({
          specNo,
          quantity: 1000,
          dueOn: day("2033-04-01"),
          deliveryAddressId: depot,
        });
        expect(quoted.line.price).toBe(1.5);

        /** An empty open order for the customer, delivered to `deliveryAddressId`. */
        const repeatOrder = (deliveryAddressId?: number) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const orderNo = yield* (yield* Sequences).next("sales_order");
            yield* sql`
              INSERT INTO sales_orders (order_no, customer_code, delivery_address_id)
              VALUES (${orderNo}, ${customerCode}, ${deliveryAddressId ?? null})
            `.pipe(Effect.orDie);
            return orderNo;
          });
        // addOrderLine (a repeat) reads the order's address: depot, other address, none.
        const repeatAt = (orderNo: number, quantity: number) =>
          orders
            .addOrderLine({ orderNo, partId, quantity, dueOn: day("2033-05-01") })
            .pipe(Effect.map((r) => r.line.price));
        expect(yield* repeatAt(yield* repeatOrder(depot), 6000)).toBe(1.6);
        expect(yield* repeatAt(yield* repeatOrder(elsewhere), 6000)).toBe(1.5);
        expect(yield* repeatAt(yield* repeatOrder(), 200)).toBe(1.5);

        // A deliver-to list that is not live, or has no band low enough, falls back.
        yield* prices.setCustomerPriceBands({
          customerCode,
          partId,
          deliveryAddressId: depot,
          bands: [{ fromQty: 500, priceEach: 1.8 }],
          reason: "ZZ minimum",
        });
        expect(yield* repeatAt(yield* repeatOrder(depot), 200)).toBe(1.5);
        yield* prices.setCustomerPriceBands({
          customerCode,
          partId,
          deliveryAddressId: depot,
          live: false,
          bands: [{ fromQty: 0, priceEach: 1.8 }],
          reason: "ZZ withdrawn",
        });
        expect(yield* repeatAt(yield* repeatOrder(depot), 600)).toBe(1.5);

        // An address of another customer is refused.
        const stranger = yield* fixtures.customer();
        const foreign = yield* deliveryAddress(stranger, 1);
        const refused = yield* prices
          .setCustomerPriceBands({
            customerCode,
            partId,
            deliveryAddressId: foreign,
            bands: [{ fromQty: 0, priceEach: 1 }],
            reason: "ZZ wrong",
          })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("raises deliver-to prices with a customer price increase", () =>
      Effect.gen(function* () {
        const prices = yield* RpcTest.makeClient(SpecRpcs);
        const increases = yield* RpcTest.makeClient(QuoteRpcs);
        const { customerCode, partId } = yield* repeatPart;
        const depot = yield* deliveryAddress(customerCode, 2);
        yield* prices.setCustomerPriceBands({
          customerCode,
          partId,
          deliveryAddressId: depot,
          bands: [{ fromQty: 0, priceEach: 2 }],
          reason: "ZZ depot",
        });

        const inc = yield* increases.savePriceIncrease({
          kind: "customer",
          name: "ZZ deliver-to 10%",
          effectiveDate: day("2026-11-01"),
          defaultPct: 10,
          customers: [{ customerCode, pct: 10, reason: "" }],
        });
        yield* increases.applyPriceIncrease({ id: inc.id });

        const lists = yield* prices.listCustomerPrices({ customerCode });
        expect(lists.map((p) => [p.deliveryAddressNumber, p.bands[0]!.priceEach])).toEqual([
          [null, 1.65],
          [2, 2.2],
        ]);
      }),
    );
  },
);
