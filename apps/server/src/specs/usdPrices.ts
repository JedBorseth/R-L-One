import type { SpecDetail, SpecUsdPrices } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { isForeign, saleCurrencyFor } from "../sales/currency.ts";
import type { OrderPricing } from "../sales/OrderPricing.ts";

/**
 * What a new US dollar order for exactly each break of an item is priced at today
 * (`SpecDetail.usdPrices`). It asks `OrderPricing`, as order entry does, so the item page can't
 * show a price an order won't get: the customer's US$ price list first, else the break / the US$
 * selling divisor. The delivery address is the one order entry starts with. Null for a customer
 * not on US dollars, and while Setup has no divisor.
 */
export const usdPricesOf = Effect.fn("usdPricesOf")(function* (
  sql: SqlClient.SqlClient,
  prices: OrderPricing["Service"],
  spec: Pick<
    SpecDetail,
    "specNo" | "versionNo" | "customerCode" | "currencyCode" | "priceUnitCode" | "qtyBreaks"
  >,
) {
  if (spec.currencyCode !== "USD") return null;
  const currency = yield* saleCurrencyFor(sql, spec.currencyCode).pipe(
    Effect.catchTag("ValidationFailed", () => Effect.succeed(undefined)),
  );
  if (!isForeign(currency)) return null;
  const [version] = yield* sql<{
    specVersionId: number;
    partId: number | null;
    deliveryAddressId: number | null;
  }>`
    SELECT v.id AS "specVersionId",
           (SELECT p.id FROM parts p WHERE p.spec_version_id = v.id ORDER BY p.id LIMIT 1) AS "partId",
           coalesce((SELECT da.id FROM delivery_addresses da
                     WHERE da.customer_code = s.customer_code AND da.is_default AND da.active
                     ORDER BY da.id LIMIT 1), v.delivery_address_id) AS "deliveryAddressId"
    FROM spec_versions v JOIN specs s ON s.id = v.spec_id
    WHERE s.item_no = ${spec.specNo} AND v.version_no = ${spec.versionNo}
  `.pipe(Effect.orDie);
  if (!version) return null;
  const breaks = yield* Effect.forEach(
    spec.qtyBreaks,
    ({ seq, quantity }) =>
      prices
        .price({
          ...version,
          customerCode: spec.customerCode,
          quantity,
          asOf: null,
          priceUnitCode: spec.priceUnitCode,
          currency,
          // A break with no price of its own shows none, not its neighbour's.
          quotedOnly: true,
        })
        .pipe(
          Effect.map((priced) => ({
            seq,
            priceEach: priced === null ? null : priced.row.price,
            from: priced?.source === "band" ? ("priceList" as const) : ("break" as const),
            toCome: priced?.toCome
              ? { priceEach: priced.row.current, from: priced.toCome.from }
              : null,
          })),
        ),
    { concurrency: 4 },
  );
  return { rate: currency.rate, breaks } satisfies SpecUsdPrices;
});
