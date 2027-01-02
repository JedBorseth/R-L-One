import {
  DespatchHistoryLine,
  DespatchTimingCounts,
  type IsoDate,
  type ListDespatchHistoryPayload,
  onTimeStarted,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { shipmentPromisedOn } from "../sales/deliveries.ts";
import { rowsAs } from "../shared/rows.ts";
import { given } from "../shared/sqlParts.ts";
import { ARRIVAL_JOINS, ARRIVED_ON, SHIPMENT_TIMING } from "./onTime.ts";
import { carriedOverCount, onTimeDeliveries } from "./onTimeDeliveries.ts";
import { WHY_NOT_ON_TIME } from "./whyNotOnTime.ts";

const readLines = rowsAs(DespatchHistoryLine);
const readTiming = rowsAs(DespatchTimingCounts);

/** When the line was first promised, whatever it was moved to since (docs/sales.md, "Moved dates"). */
const DUE_ON = shipmentPromisedOn("sol", "co");

/** Before anything shipped. */
const FIRST_DAY = "1900-01-01" as IsoDate;

/** What went, line by line (SOPe018), and whether it got there on time (`onTime.ts`). */
export class DespatchHistory extends Context.Service<DespatchHistory>()(
  "rl-one/despatch/DespatchHistory",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const dueOn = sql.literal(DUE_ON);
      const timingOf = sql.literal(SHIPMENT_TIMING(DUE_ON));

      const historyFrom = sql`
          FROM despatch_lines dl
          JOIN despatch_notes d ON d.despatch_no = dl.despatch_no
          JOIN customers c ON c.code = d.customer_code
          JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
          JOIN sales_orders so ON so.order_no = sol.order_no
          JOIN parts p ON p.id = dl.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN styles st ON st.id = v.style_id
          LEFT JOIN sales_order_call_offs co ON co.id = dl.call_off_id
          ${sql.literal(ARRIVAL_JOINS)}`;

      const itemFiltersOf = ({ orderNo, styleNo, boughtInOnly }: ListDespatchHistoryPayload) =>
        given(
          orderNo !== undefined && sql`sol.order_no = ${orderNo}`,
          styleNo?.trim() && sql`st.style_no = ${styleNo.trim().toUpperCase()}`,
          boughtInOnly && sql`coalesce(v.bought_in, false)`,
        );

      const filtersOf = (input: ListDespatchHistoryPayload) =>
        sql.and([
          ...given(
            !input.includeCancelled && sql`d.status = 'confirmed'`,
            input.from !== undefined && sql`d.despatch_date >= ${input.from}::date`,
            input.to !== undefined && sql`d.despatch_date <= ${input.to}::date`,
            input.customerCode !== undefined && sql`d.customer_code = ${input.customerCode}`,
            input.despatchNo !== undefined && sql`d.despatch_no = ${input.despatchNo}`,
            input.lateOnly && sql`${timingOf} = 'late'`,
          ),
          ...itemFiltersOf(input),
        ]);

      /**
       * The share on time of the deliveries On-time shipping counts. One BOL, or the late ones
       * alone, have none.
       */
      const share = (input: ListDespatchHistoryPayload) =>
        input.despatchNo !== undefined || input.lateOnly
          ? sql`SELECT NULL::json AS share`
          : sql`
              SELECT json_build_object(
                       'onTime', (count(*) FILTER (WHERE j.result = 'on_time'))::int,
                       'counted', count(*)::int,
                       'carriedOver', ${carriedOverCount(sql, input.from ?? FIRST_DAY)},
                       'started', ${onTimeStarted(input.from)}::boolean) AS share
              FROM judged j
              JOIN sales_order_lines sol ON sol.id = j.line_id
              JOIN sales_orders so ON so.order_no = sol.order_no
              JOIN parts p ON p.id = sol.part_id
              LEFT JOIN spec_versions v ON v.id = p.spec_version_id
              LEFT JOIN styles st ON st.id = v.style_id
              WHERE ${sql.and([
                ...given(
                  input.customerCode !== undefined && sql`so.customer_code = ${input.customerCode}`,
                ),
                ...itemFiltersOf(input),
              ])}`;

      /** Every line counted, and the share on time as the On-time shipping report has it. */
      const timing = (input: ListDespatchHistoryPayload) =>
        sql`
          WITH ${onTimeDeliveries(sql, input.from ?? FIRST_DAY, input.to)}
          SELECT x.*, s.share
          FROM (
            SELECT count(*) FILTER (WHERE x.timing = 'early')::int AS early,
                   count(*) FILTER (WHERE x.timing = 'on_time')::int AS "onTime",
                   count(*) FILTER (WHERE x.timing = 'late')::int AS late,
                   count(*) FILTER (WHERE x.timing = 'not_delivered')::int AS "notDelivered"
            FROM (SELECT ${timingOf} AS timing ${historyFrom}
                  WHERE ${filtersOf(input)}) x
          ) x CROSS JOIN (${share(input)}) s
        `.pipe(
          readTiming,
          Effect.map(([counts]) => counts!),
          Effect.withSpan("DespatchHistory.timing"),
        );

      const list = (input: ListDespatchHistoryPayload) => {
        const order =
          input.sort === "note"
            ? sql`d.despatch_no DESC, dl.id`
            : input.sort === "order"
              ? sql`sol.order_no DESC, sol.line_no, d.despatch_date, dl.id`
              : sql`d.despatch_date DESC, d.despatch_no DESC, dl.id`;
        return sql`
          SELECT dl.id AS "despatchLineId", d.despatch_no AS "despatchNo",
                 d.despatch_date::text AS "despatchDate", d.status,
                 d.customer_code AS "customerCode", c.name AS "customerName",
                 sol.order_no AS "orderNo", sol.line_no AS "lineNo",
                 coalesce(nullif(sol.customer_po, ''), so.customer_po) AS "customerPo",
                 p.part_no AS "partNo", coalesce(v.customer_ref, '') AS "customerRef",
                 item_flag_ids(v.spec_id) AS "flagIds",
                 coalesce(nullif(sol.description, ''), dl.kept_item ->> 'description',
                          p.description) AS description,
                 st.style_no AS "styleNo", coalesce(v.bought_in, false) AS "boughtIn",
                 ${dueOn}::text AS "dueOn",
                 dl.quantity::float8 AS quantity,
                 ${timingOf} AS timing,
                 CASE WHEN ${timingOf} <> 'not_delivered'
                      THEN (${sql.literal(ARRIVED_ON)} - ${dueOn})::int
                 END AS "daysLate",
                 CASE WHEN ${timingOf} IN ('late', 'not_delivered')
                      THEN ${sql.literal(WHY_NOT_ON_TIME)} END AS why,
                 il.value::float8 AS value, so.currency_code AS "currencyCode",
                 so.exchange_rate::float8 AS "exchangeRate",
                 CASE WHEN coalesce(d.net_weight, d.gross_weight) IS NULL OR t.qty <= 0 THEN NULL
                      ELSE round(coalesce(d.net_weight, d.gross_weight) * dl.quantity / t.qty, 2)
                 END::float8 AS weight
          ${historyFrom}
          LEFT JOIN LATERAL (
            SELECT sum(x.quantity) AS qty FROM despatch_lines x WHERE x.despatch_no = d.despatch_no
          ) t ON true
          LEFT JOIN LATERAL (
            SELECT sum(l.goods_value) AS value FROM invoice_lines l
            JOIN invoices i ON i.id = l.invoice_id
            WHERE l.despatch_line_id = dl.id AND i.status <> 'void'
          ) il ON true
          WHERE ${filtersOf(input)}
          ORDER BY ${order}
          LIMIT ${Math.min(input.limit ?? 200, 1000)} OFFSET ${input.offset ?? 0}
        `.pipe(readLines, Effect.withSpan("DespatchHistory.list"));
      };

      return { list, timing };
    }),
  },
) {
  static readonly layer = Layer.effect(DespatchHistory, DespatchHistory.make);
}
