import { expect, layer } from "@effect/vitest";
import {
  type IsoDate,
  marginPctOf,
  markupPctOf,
  priceFromMarginPct,
  priceFromMarkup,
  QuoteRpcs,
  recostedPrice,
  SalesOrderRpcs,
  SpecRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { IncreasesLive, increasesHandlers } from "../src/quoting/increases-handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer } from "./support.ts";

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

    it.effect("prices a deliver-to list against cost: margin, allowance, recost, approve", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const prices = yield* RpcTest.makeClient(SpecRpcs);
        const { customerCode, partId } = yield* repeatPart;
        const depot = yield* deliveryAddress(customerCode, 4);
        // The spec's costed breaks: 500 at 1.30 each, 1,000 at 1.00 each.
        const list = yield* prices.setCustomerPriceBands({
          customerCode,
          partId,
          deliveryAddressId: depot,
          bands: [
            { fromQty: 0, priceEach: 1.8 },
            { fromQty: 5000, priceEach: 1.6 },
          ],
          reason: "ZZ depot list",
        });

        const before = yield* prices.getDeliverToPricing({ customerPriceId: list.id });
        expect(before).toMatchObject({
          customerCode,
          deliveryAddressNumber: 4,
          deliveryAddressName: "ZZ depot 4",
          approvedAt: null,
        });
        // A band below the first break is costed at the first break.
        expect(
          before.bands.map((b) => [b.fromQty, b.priceEach, b.costEach, b.approvedCostEach]),
        ).toEqual([
          [0, 1.8, 1.3, null],
          [5000, 1.6, 1, null],
        ]);
        expect(markupPctOf(1.6, 1)).toBe(60);
        expect(marginPctOf(1.6, 1)).toBe(37.5);
        expect(priceFromMarkup(1.3, 50)).toBe(1.95);
        expect(priceFromMarginPct(1, 37.5)).toBe(1.6);

        // Allowance 50% on the first band, then approve.
        const approved = yield* prices.approveDeliverToPrices({
          customerPriceId: list.id,
          bands: [
            { fromQty: 0, priceEach: priceFromMarkup(1.3, 50) },
            { fromQty: 5000, priceEach: 1.6 },
          ],
        });
        expect(approved.approvedAt).not.toBeNull();
        expect(approved.bands.map((b) => [b.priceEach, b.approvedCostEach])).toEqual([
          [1.95, 1.3],
          [1.6, 1],
        ]);
        const history = yield* prices.listCustomerPriceHistory({ customerPriceId: list.id });
        expect(history[0]).toMatchObject({
          fromQty: 0,
          oldPrice: 1.8,
          newPrice: 1.95,
          reason: "Deliver-to prices approved",
        });

        // The item is costed again: a recost keeps each band's markup over its cost.
        yield* sql`
          UPDATE spec_qty_breaks SET total_cost_per_1000 = 1100
          WHERE quantity = 1000
            AND spec_version_id = (SELECT spec_version_id FROM parts WHERE id = ${partId})
        `;
        const recost = yield* prices.getDeliverToPricing({ customerPriceId: list.id });
        expect(recost.bands.map(recostedPrice)).toEqual([1.95, 1.76]);
        // At an unchanged cost a price stays as it is, however many decimals it has.
        const lot = { fromQty: 0, priceEach: 0.13333333, costEach: 0.1, approvedCostEach: 0.1 };
        expect(recostedPrice(lot)).toBe(0.13333333);

        // Changing a band by hand clears the approval and that band's cost; the other keeps it.
        yield* prices.setCustomerPriceBands({
          customerCode,
          partId,
          deliveryAddressId: depot,
          bands: [
            { fromQty: 0, priceEach: 2 },
            { fromQty: 5000, priceEach: 1.6 },
          ],
          reason: "ZZ rounded",
        });
        const edited = yield* prices.getDeliverToPricing({ customerPriceId: list.id });
        expect(edited.approvedAt).toBeNull();
        expect(edited.bands.map((b) => b.approvedCostEach)).toEqual([null, 1]);

        // Staff who see prices but not costs get no costs.
        const blind = yield* prices
          .getDeliverToPricing({ customerPriceId: list.id })
          .pipe(asRoles(["sales"]));
        expect(blind.bands.every((b) => b.costEach === null && b.approvedCostEach === null)).toBe(
          true,
        );
        // Only a deliver-to list.
        const [defaultList] = yield* prices.listCustomerPrices({ customerCode, partId });
        const refused = yield* prices
          .getDeliverToPricing({ customerPriceId: defaultList!.id })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("ValidationFailed");
        const notAllowed = yield* prices
          .approveDeliverToPrices({
            customerPriceId: list.id,
            bands: [{ fromQty: 0, priceEach: 2 }],
          })
          .pipe(asRoles(["sales"]), Effect.flip);
        expect(notAllowed).toMatchObject({ _tag: "Forbidden", permission: "prices.edit" });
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

    it.effect("does not pass a cost rise on twice once a price increase has covered it", () =>
      rolledBack(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const prices = yield* RpcTest.makeClient(SpecRpcs);
          const increases = yield* RpcTest.makeClient(QuoteRpcs);
          const { customerCode, partId } = yield* repeatPart;
          const bands = [{ fromQty: 1000, priceEach: 2 }];
          const list = yield* prices.setCustomerPriceBands({
            customerCode,
            partId,
            deliveryAddressId: yield* deliveryAddress(customerCode, 2),
            bands,
            reason: "ZZ depot",
          });
          const approve = prices.approveDeliverToPrices({ customerPriceId: list.id, bands });
          const state = prices.getDeliverToPricing({ customerPriceId: list.id }).pipe(
            Effect.map((p) => ({
              approved: p.approvedAt !== null,
              prices: p.bands.map((b) => b.priceEach),
              recosted: p.bands.map(recostedPrice),
            })),
          );
          yield* approve;

          // The item goes from 1.00 to 1.10: a recost alone passes the 10% on.
          yield* sql`
            UPDATE spec_qty_breaks SET total_cost_per_1000 = 1100
            WHERE quantity = 1000
              AND spec_version_id = (SELECT spec_version_id FROM parts WHERE id = ${partId})
          `;
          expect(yield* state).toEqual({ approved: true, prices: [2], recosted: [2.2] });

          // A 10% increase passes the same rise on, so there is nothing left to recost.
          const inc = yield* increases.savePriceIncrease({
            kind: "customer",
            name: "ZZ 10%",
            effectiveDate: day("2021-06-01"),
            defaultPct: 10,
            customers: [{ customerCode, pct: 10, reason: "" }],
          });
          yield* increases.applyPriceIncrease({ id: inc.id });
          expect(yield* state).toEqual({ approved: false, prices: [2.2], recosted: [2.2] });

          // Approved again at the raised price, then undone: that approval goes too.
          yield* prices.approveDeliverToPrices({
            customerPriceId: list.id,
            bands: [{ fromQty: 1000, priceEach: 2.2 }],
          });
          yield* increases.undoPriceIncrease({ id: inc.id });
          expect(yield* state).toEqual({ approved: false, prices: [2], recosted: [2] });
        }),
      ),
    );

    it.effect("works a US dollar list's margins out in US dollars", () =>
      rolledBack(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const prices = yield* RpcTest.makeClient(SpecRpcs);
          // The company's settings first, as every test that sets them: one order of locks.
          yield* sql`
            INSERT INTO quoting_settings (id, value) VALUES (1, '{"usdSell": 1.25}'::jsonb)
            ON CONFLICT (id) DO UPDATE
            SET value = quoting_settings.value || '{"usdSell": 1.25}'::jsonb
          `;
          const { customerCode, partId } = yield* repeatPart;
          const depot = yield* deliveryAddress(customerCode, 2);
          // The item costs C$1.00 at 1,000, which is US$0.80.
          const marginAt = (currencyCode: "CAD" | "USD", priceEach: number) =>
            Effect.gen(function* () {
              const bands = [{ fromQty: 1000, priceEach }];
              const list = yield* prices.setCustomerPriceBands({
                customerCode,
                partId,
                deliveryAddressId: depot,
                currencyCode,
                bands,
                reason: "ZZ depot",
              });
              const pricing = yield* prices.approveDeliverToPrices({
                customerPriceId: list.id,
                bands,
              });
              const [band] = pricing.bands;
              return {
                currency: pricing.currencyCode,
                margin: marginPctOf(priceEach, band!.costEach),
                priceAt20Pct: priceFromMarginPct(band!.costEach!, 20),
                recosted: recostedPrice(band!),
              };
            });
          expect(yield* marginAt("CAD", 1.25)).toEqual({
            currency: "CAD",
            margin: 20,
            priceAt20Pct: 1.25,
            recosted: 1.25,
          });
          expect(yield* marginAt("USD", 1)).toEqual({
            currency: "USD",
            margin: 20,
            priceAt20Pct: 1,
            recosted: 1,
          });
        }),
      ),
    );
  },
);
