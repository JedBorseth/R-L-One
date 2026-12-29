import { LastPriced, LastPricedBreak, SpecPriceHistoryRow } from "@rl-one/domain";
import { roundUnitPrice } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { customerIncreasesSince } from "../sales/lastOrder.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";

const decodeHistory = Schema.decodeUnknownEffect(Schema.Array(SpecPriceHistoryRow));
/** The rows `priceHistoryJson` selects. */
export const decodeJsonPriceHistory = decodeJsonRows(SpecPriceHistoryRow);

const COLUMNS = `h.priced_on::text AS "pricedOn", h.quantity, h.price::float8 AS price,
  h.price_unit_code AS "priceUnitCode", h.currency_code AS "currencyCode",
  h.increase_pct::float8 AS "increasePct", h.source`;

/** An old quote's prices as a JSON column, for the statement that reads the quote. */
export const priceHistoryJson = (quoteId: string) =>
  jsonRows(
    `SELECT ${COLUMNS} FROM spec_price_history h WHERE h.quote_id = ${quoteId}`,
    `x."pricedOn", x.quantity, x."currencyCode"`,
  );

/** The prices an item was quoted at (`spec_price_history`), with `lastPricedOf` them. */
export const priceHistoryOf = Effect.fn("priceHistoryOf")(function* (
  sql: SqlClient.SqlClient,
  specNo: string,
  customerCode: string,
) {
  const rows = yield* sql`
    SELECT ${sql.literal(COLUMNS)}
    FROM spec_price_history h
    JOIN specs s ON s.id = h.spec_id
    WHERE s.item_no = ${specNo}
    ORDER BY h.priced_on, h.quantity, h.currency_code
  `.pipe(Effect.flatMap(decodeHistory), Effect.orDie);
  return { priceHistory: rows, lastPriced: yield* lastPricedOf(sql, rows, customerCode) };
});

/**
 * The latest date's prices of a history (oldest date first, then by quantity), with the
 * customer's increases since (`customerIncreasesSince`, as the last order). A USD price stays
 * USD. Null, asking the database nothing, for an empty history.
 */
export const lastPricedOf = Effect.fn("lastPricedOf")(function* (
  sql: SqlClient.SqlClient,
  rows: ReadonlyArray<SpecPriceHistoryRow>,
  customerCode: string | null,
) {
  const last = rows.at(-1);
  if (!last) return null;
  const since =
    customerCode === null ? null : yield* customerIncreasesSince(sql, customerCode, last.pricedOn);
  return new LastPriced({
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
