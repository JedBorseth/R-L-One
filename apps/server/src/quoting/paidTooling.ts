import { HOME_CURRENCY, OrderUnbilledTooling } from "@rl-one/domain";
import {
  billedKinds,
  mayNeedSettling,
  oneTimeKind,
  orderBills,
  settleTooling,
} from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { decodeJsonRows } from "../shared/JsonRows.ts";

/** An order of a quote's item, with its one-off charges (domain `ToolingOrder`). */
const OrderOfItem = Schema.Struct({
  orderNo: Schema.Int,
  cancelled: Schema.Boolean,
  itemCancelled: Schema.Boolean,
  quantities: Schema.Array(Schema.Number),
  charges: Schema.Array(
    Schema.Struct({
      description: Schema.String,
      value: Schema.NullOr(Schema.Number),
      invoiced: Schema.Boolean,
    }),
  ),
});

const decodeOrdered = decodeJsonRows(
  Schema.Struct({
    quoteId: Schema.Int,
    familyId: Schema.Int,
    specNo: Schema.String,
    inputs: Schema.Json,
    results: Schema.Json,
    orders: Schema.Array(OrderOfItem),
  }),
);

/**
 * The quotes `f` that match `where` and whose item has been ordered, with those orders. An order
 * counts from when a quote became its item. A cancelled one comes too: it pays only for a charge
 * that was invoiced first (`payerOf` in domain `paid-tooling.ts`).
 */
const orderedQuotes = Effect.fn("orderedQuotes")(function* (
  sql: SqlClient.SqlClient,
  where: Statement.Fragment,
) {
  const [found] = yield* sql`
    SELECT coalesce(json_agg(x ORDER BY (x.orders -> 0 ->> 'orderNo')::int, x."quoteId"), '[]'::json) AS rows
    FROM (
      SELECT f.id AS "quoteId", coalesce(f.family_id, f.id) AS "familyId", s.item_no AS "specNo",
             f.inputs, f.results, o.orders
      FROM quotes f
      JOIN specs s ON s.id = f.spec_id
      CROSS JOIN LATERAL (
        SELECT json_agg(json_build_object(
                 'orderNo', h.order_no,
                 'cancelled', h.status = 'cancelled',
                 'itemCancelled', h.item_cancelled,
                 'quantities', h.quantities,
                 'charges', (
                   SELECT coalesce(json_agg(json_build_object(
                            'description', ch.description,
                            'value', CASE WHEN h.currency_code = ${HOME_CURRENCY} THEN ch.value::float8 END,
                            'invoiced', ch.invoiced)), '[]'::json)
                   FROM sales_order_charges ch
                   WHERE ch.order_no = h.order_no AND NOT ch.recurring)
               ) ORDER BY h.order_no) AS orders
        FROM (
          SELECT so.order_no, so.status, so.currency_code,
                 bool_and(l.status = 'cancelled') AS item_cancelled,
                 json_agg(l.quantity::float8) AS quantities
          FROM spec_versions v
          JOIN parts p ON p.spec_version_id = v.id
          JOIN sales_order_lines l ON l.part_id = p.id
          JOIN sales_orders so ON so.order_no = l.order_no
          WHERE v.spec_id = f.spec_id
            AND l.created_at >= coalesce(
              (SELECT min(e.created_at) FROM quote_events e
               WHERE e.quote_id = f.id AND e.action = 'converted'), '-infinity')
          GROUP BY so.order_no
        ) h
      ) o
      WHERE o.orders IS NOT NULL AND ${where}
    ) x
  `.pipe(Effect.orDie);
  return yield* decodeOrdered(found!.rows);
});

/** The item a quote is for, as far as its family and the item it rebuilds say. */
interface QuotedItem {
  readonly familyId: number | null;
  readonly specId: number | null;
  /** The family counts while its versions are this customer's; left out, whoever's they are. */
  readonly customerCode?: string | null;
}

const PaidFrom = Schema.Struct({ toolingPaidFrom: Schema.Array(Schema.Int) });

/** The ordered quotes of `item`, and those `inputs` has counted as paying (a copy's are another's). */
const orderedFor = (sql: SqlClient.SqlClient, item: QuotedItem, inputs: unknown) => {
  const counted = Schema.is(PaidFrom)(inputs) ? inputs.toolingPaidFrom : [];
  return orderedQuotes(
    sql,
    sql`(
      (coalesce(f.family_id, f.id) = ${item.familyId}
       ${item.customerCode === undefined ? sql`` : sql`AND f.customer_code = ${item.customerCode}`})
      OR f.spec_id = ${item.specId}
      ${counted.length === 0 ? sql`` : sql`OR f.id IN ${sql.in(counted)}`}
    )`,
  );
};

const kindsMade = (kinds: ReadonlySet<string> | undefined) => ({
  die: kinds?.has("die") === true,
  plates: kinds?.has("plates") === true,
});

/**
 * `inputs` for a quote of an item already ordered, its tooling charged for by what those orders
 * pay for (`settleTooling`), and whether the die and plates are paid for.
 */
export const paidToolingOf = Effect.fn("paidToolingOf")(function* <I>(
  sql: SqlClient.SqlClient,
  inputs: I,
  item: QuotedItem,
) {
  const settled = settleTooling({ inputs }, yield* orderedFor(sql, item, inputs));
  return { inputs: settled?.inputs ?? inputs, ...kindsMade(settled?.paid?.kinds) };
});

/** What `toolingSettledNow` reads of a quote. */
interface OpenQuote {
  readonly id: number;
  readonly familyId: number | null;
  readonly specId: number | null;
  readonly customerCode: string | null;
  readonly status: string;
  readonly inputs: unknown;
  readonly results: unknown;
}

/** A quote not made into its item yet follows the orders of its other versions. */
const isOpen = (quote: OpenQuote) =>
  quote.specId === null && quote.status !== "lost" && quote.customerCode !== null;

/** Whose orders count for a quote on file: its other versions', for the customer it is for. */
export const itemOfQuote = (quote: Pick<OpenQuote, "id" | "familyId" | "customerCode">) => ({
  familyId: quote.familyId ?? quote.id,
  specId: null,
  customerCode: quote.customerCode,
});

/**
 * What an order has started or stopped paying for since `quote` was last saved (`settleTooling`):
 * a requote started before the version the customer held was ordered, or whose order was
 * cancelled. Null when nothing.
 */
export const toolingSettledNow = Effect.fn("toolingSettledNow")(function* (
  sql: SqlClient.SqlClient,
  quote: OpenQuote,
) {
  if (!isOpen(quote) || !mayNeedSettling(quote)) return null;
  const settled = settleTooling(quote, yield* orderedFor(sql, itemOfQuote(quote), quote.inputs));
  return settled === null ? null : { ...settled, ...kindsMade(settled.paid?.kinds) };
});

/**
 * The tooling cancelled order `orderNo` was to bill that no order bills now, though the item, or a
 * later version of its quote, is on order without it: a requote sold with its die already paid on
 * this order, or a repeat order. The order desk adds it to one of those.
 */
export const unbilledToolingOf = Effect.fn("unbilledToolingOf")(function* (
  sql: SqlClient.SqlClient,
  orderNo: number,
) {
  const mine = yield* orderedQuotes(
    sql,
    sql`f.spec_id IN (
      SELECT v.spec_id FROM sales_order_lines l
      JOIN parts p ON p.id = l.part_id JOIN spec_versions v ON v.id = p.spec_version_id
      WHERE l.order_no = ${orderNo})`,
  );
  const unbilled: Array<OrderUnbilledTooling> = [];
  for (const quote of mine) {
    const billed = billedKinds(quote.results);
    const charges = (quote.orders.find((o) => o.orderNo === orderNo)?.charges ?? []).filter(
      (c) => !c.invoiced && billed.has(oneTimeKind(c.description)),
    );
    if (charges.length === 0) continue;
    const related = yield* orderedQuotes(
      sql,
      sql`f.customer_code = (SELECT customer_code FROM quotes WHERE id = ${quote.quoteId})
          AND (coalesce(f.family_id, f.id) = ${quote.familyId} OR f.spec_id = (
                 SELECT spec_id FROM quotes WHERE id = ${quote.quoteId})
               OR f.inputs -> 'toolingPaidFrom' @> ${JSON.stringify([quote.quoteId])}::jsonb)`,
    );
    const others = related.flatMap((q) => q.orders).filter((o) => o.orderNo !== orderNo);
    const open = [...new Set(others.filter((o) => !o.itemCancelled).map((o) => o.orderNo))].sort(
      (a, b) => a - b,
    );
    const left = charges.filter(
      (c) =>
        !others.some((o) =>
          orderBills(o, { kind: oneTimeKind(c.description), amount: c.value ?? 0 }),
        ),
    );
    if (open.length === 0 || left.length === 0) continue;
    unbilled.push(
      new OrderUnbilledTooling({
        specNo: quote.specNo,
        charges: left.map((c) => c.description),
        orderNos: open,
      }),
    );
  }
  return unbilled;
});
