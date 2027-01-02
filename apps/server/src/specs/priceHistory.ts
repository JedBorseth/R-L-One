import { businessDate, LastPriced, LastPricedBreak, SpecPriceHistoryRow } from "@rl-one/domain";
import { roundUnitPrice } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { compoundedSince, increasesOf, readIncreases } from "../sales/lastOrder.ts";
import { atOnce } from "../shared/atOnce.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { rowsAs } from "../shared/rows.ts";

const readHistory = rowsAs(SpecPriceHistoryRow);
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

/**
 * The prices an item was given at, with `lastPricedOf` them. Three sources, read where each is
 * kept, so undoing an increase or deleting a quote takes its prices with it:
 *  - `spec_price_history`: the dated prices of old quote letters;
 *  - `quote_sends`: every quote of the item sent from RL One, on the quote's date;
 *  - `price_increase_changes`: the prices each applied customer increase (a price letter) put on
 *    the item, on the date it takes effect. A date still to come does not count yet.
 * Where two give a price for the same day and quantity, the quote sent last wins, then the
 * increase, then the letter.
 */
export const priceHistoryOf = Effect.fn("priceHistoryOf")(function* (
  sql: SqlClient.SqlClient,
  specNo: string,
  customerCode: string,
) {
  const history = sql`
    WITH item AS (SELECT id, item_no FROM specs WHERE item_no = ${specNo}),
    given AS (
      SELECT h.priced_on, h.quantity, h.price, h.price_unit_code, h.currency_code,
             h.increase_pct, h.source, 3 AS rank, 0 AS newest
      FROM item s JOIN spec_price_history h ON h.spec_id = s.id
      UNION ALL
      SELECT q.quote_date, round(p.quantity)::int, p."unitPrice", 'EAC', 'CAD',
             NULL::numeric, 'Quote ' || q.reference, 1, -qs.id
      FROM item s
      JOIN quotes q ON q.spec_id = s.id OR q.item_no = s.item_no
      JOIN quote_sends qs ON qs.quote_id = q.id
      CROSS JOIN LATERAL jsonb_to_recordset(qs.prices)
        AS p(quantity numeric, "unitPrice" numeric)
      WHERE round(p.quantity) > 0 AND p."unitPrice" IS NOT NULL
      UNION ALL
      SELECT pi.effective_date, b.quantity, ch.new_price, v.price_unit_code, 'CAD',
             pc.pct, pi.name, 2, v.version_no
      FROM item s
      JOIN spec_versions v ON v.spec_id = s.id
      JOIN price_increase_changes ch ON ch.spec_version_id = v.id AND ch.target = 'spec_break'
      JOIN spec_qty_breaks b ON b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
      JOIN price_increases pi ON pi.id = ch.increase_id
      LEFT JOIN price_increase_customers pc
        ON pc.increase_id = pi.id AND pc.customer_code = ch.customer_code
      WHERE pi.status = 'applied' AND pi.effective_date <= ${businessDate()}::date
    ),
    h AS (
      SELECT DISTINCT ON (priced_on, quantity, currency_code) * FROM given
      ORDER BY priced_on, quantity, currency_code, rank, newest
    )
    SELECT ${sql.literal(COLUMNS)} FROM h
    ORDER BY h.priced_on, h.quantity, h.currency_code
  `.pipe(readHistory);
  const [priceHistory, { increases }] = yield* atOnce([
    history,
    sql`SELECT ${increasesOf(sql, customerCode)} AS increases`.pipe(readIncreases),
  ]);
  return { priceHistory, lastPriced: lastPricedOf(priceHistory, increases) };
});

/**
 * The latest date's prices of a history (oldest date first, then by quantity), with the
 * customer's increases since (`compoundedSince`, as the last order). A USD price stays
 * USD. Null for an empty history.
 */
export const lastPricedOf = (
  rows: ReadonlyArray<SpecPriceHistoryRow>,
  increases: Parameters<typeof compoundedSince>[0],
) => {
  const last = rows.at(-1);
  if (!last) return null;
  const since = compoundedSince(increases, last.pricedOn);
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
};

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
