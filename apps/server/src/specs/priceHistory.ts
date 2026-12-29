import { LastPriced, LastPricedBreak, SpecPriceHistoryRow } from "@rl-one/domain";
import { roundUnitPrice } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { customerIncreasesSince } from "../sales/lastOrder.ts";

const HistoryRow = Schema.Struct({
  customerCode: Schema.NullOr(Schema.String),
  ...SpecPriceHistoryRow.fields,
});
const decodeHistory = Schema.decodeUnknownEffect(Schema.Array(HistoryRow));

/**
 * The prices an item, or an old quote not made into one yet, was quoted at
 * (`spec_price_history`), oldest date first then by
 * quantity, and the latest date's prices with the item's customer's increases since
 * (`customerIncreasesSince`, as the last order). Only the latest date's rows get the
 * increases; a USD price stays USD. An empty history and a null summary when it has none.
 */
export const priceHistoryOf = Effect.fn("priceHistoryOf")(function* (
  sql: SqlClient.SqlClient,
  of: { readonly specNo: string } | { readonly quoteId: number },
) {
  const rows = yield* sql`
    SELECT coalesce(s.customer_code, q.customer_code) AS "customerCode", h.priced_on::text AS "pricedOn", h.quantity,
           h.price::float8 AS price, h.price_unit_code AS "priceUnitCode",
           h.currency_code AS "currencyCode", h.increase_pct::float8 AS "increasePct", h.source
    FROM spec_price_history h
    LEFT JOIN specs s ON s.id = h.spec_id
    LEFT JOIN quotes q ON q.id = h.quote_id
    WHERE ${"specNo" in of ? sql`s.item_no = ${of.specNo}` : sql`h.quote_id = ${of.quoteId}`}
    ORDER BY h.priced_on, h.quantity, h.currency_code
  `.pipe(Effect.flatMap(decodeHistory), Effect.orDie);
  const last = rows.at(-1);
  if (!last) return { priceHistory: [], lastPriced: null };
  const since =
    last.customerCode === null
      ? null
      : yield* customerIncreasesSince(sql, last.customerCode, last.pricedOn);
  const lastPriced = new LastPriced({
    pricedOn: last.pricedOn,
    breaks: rows
      .filter((r) => r.pricedOn === last.pricedOn)
      .map(
        (r) =>
          new LastPricedBreak({
            quantity: r.quantity,
            priceUnitCode: r.priceUnitCode,
            currencyCode: r.currencyCode,
            price: r.price,
            priceWithIncreases:
              since === null || r.price === null ? null : roundUnitPrice(r.price * since.factor),
          }),
      ),
    increasesSince: since?.increases ?? [],
    increasePct: since?.pct ?? 0,
  });
  return {
    priceHistory: rows.map(({ customerCode, ...row }) => new SpecPriceHistoryRow(row)),
    lastPriced,
  };
});

/** Price history without its prices or increases, for callers without `prices.view`. */
export const redactPriceHistory = (
  priceHistory: ReadonlyArray<SpecPriceHistoryRow>,
  lastPriced: LastPriced | null,
) => ({
  priceHistory: priceHistory.map(
    (r) => new SpecPriceHistoryRow({ ...r, price: null, increasePct: null }),
  ),
  lastPriced:
    lastPriced === null
      ? null
      : new LastPriced({
          ...lastPriced,
          breaks: lastPriced.breaks.map(
            (b) => new LastPricedBreak({ ...b, price: null, priceWithIncreases: null }),
          ),
          increasesSince: [],
          increasePct: 0,
        }),
});
