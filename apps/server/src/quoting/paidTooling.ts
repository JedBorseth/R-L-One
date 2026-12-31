import { billsTooling, withChargesPaid, withToolingPaid } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { decodeJsonRows } from "../shared/JsonRows.ts";

const decodeOrdered = decodeJsonRows(
  Schema.Struct({
    quoteId: Schema.Int,
    orderNo: Schema.Int,
    inputs: Schema.Json,
    results: Schema.Json,
    quantities: Schema.Array(Schema.Number),
  }),
);

/** The item a quote is for, as far as its family and the item it rebuilds say. */
interface QuotedItem {
  readonly familyId: number | null;
  readonly specId: number | null;
  /** The family counts while its versions are this customer's; left out, whoever's they are. */
  readonly customerCode?: string | null;
}

/**
 * The quotes whose item has been ordered, the first ordered first: the item a version of the
 * quote family was made into, or item `specId`. An order counts from when a quote became its item
 * until it is cancelled, as repeat order counts them.
 */
const orderedQuotes = Effect.fn("orderedQuotes")(function* (
  sql: SqlClient.SqlClient,
  item: QuotedItem,
) {
  const [found] = yield* sql`
    SELECT coalesce(json_agg(x ORDER BY x."orderNo"), '[]'::json) AS rows FROM (
      SELECT f.id AS "quoteId", min(l.order_no) AS "orderNo", f.inputs, f.results,
             json_agg(l.quantity::float8) AS quantities
      FROM quotes f
      JOIN spec_versions v ON v.spec_id = f.spec_id
      JOIN parts p ON p.spec_version_id = v.id
      JOIN sales_order_lines l ON l.part_id = p.id AND l.status <> 'cancelled'
      WHERE ((coalesce(f.family_id, f.id) = ${item.familyId}
              ${item.customerCode === undefined ? sql`` : sql`AND f.customer_code = ${item.customerCode}`})
             OR f.spec_id = ${item.specId})
        AND l.created_at >= coalesce(
          (SELECT min(e.created_at) FROM quote_events e
           WHERE e.quote_id = f.id AND e.action = 'converted'), '-infinity')
      GROUP BY f.id
    ) x
  `.pipe(Effect.orDie);
  return yield* decodeOrdered(found!.rows);
});

const kindsMade = (kinds: ReadonlySet<string>) => ({
  die: kinds.has("die"),
  plates: kinds.has("plates"),
});

/**
 * `inputs` for a quote of an item already ordered, with the tooling its orders paid for marked as
 * already paid (`withToolingPaid`), and whether the die and plates were.
 */
export const paidToolingOf = Effect.fn("paidToolingOf")(function* <I>(
  sql: SqlClient.SqlClient,
  inputs: I,
  item: QuotedItem,
) {
  const paid = withToolingPaid(inputs, yield* orderedQuotes(sql, item));
  return { inputs: paid.inputs, ...kindsMade(paid.kinds) };
});

/** What `chargesPaidSince` reads of a quote. */
interface OpenQuote {
  readonly id: number;
  readonly familyId: number | null;
  readonly specId: number | null;
  readonly customerCode: string | null;
  readonly status: string;
  readonly inputs: unknown;
  readonly results: unknown;
}

/** A quote not made into its item yet can lose a charge an order has paid for since. */
const isOpen = (quote: OpenQuote) =>
  quote.specId === null && quote.status !== "lost" && quote.customerCode !== null;

/** Whose orders count for a quote on file: its other versions', for the customer it is for. */
export const itemOfQuote = (quote: Pick<OpenQuote, "id" | "familyId" | "customerCode">) => ({
  familyId: quote.familyId ?? quote.id,
  specId: null,
  customerCode: quote.customerCode,
});

/**
 * What an order has paid for since `quote` was made (`withChargesPaid`): a requote started before
 * the version the customer held was ordered. Null when nothing.
 */
export const chargesPaidSince = Effect.fn("chargesPaidSince")(function* (
  sql: SqlClient.SqlClient,
  quote: OpenQuote,
) {
  if (!isOpen(quote) || !billsTooling(quote.results)) return null;
  const paid = withChargesPaid(quote, yield* orderedQuotes(sql, itemOfQuote(quote)));
  return paid === null ? null : { ...paid, ...kindsMade(paid.kinds) };
});
