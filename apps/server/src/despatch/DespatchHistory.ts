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
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { shipmentPromisedOn } from "../sales/deliveries.ts";
import { ARRIVAL_JOINS, ARRIVED_ON, SHIPMENT_TIMING } from "./onTime.ts";
import { carriedOverCount, onTimeDeliveries } from "./onTimeDeliveries.ts";
import { WHY_NOT_ON_TIME } from "./whyNotOnTime.ts";

const decodeLines = Schema.decodeUnknownEffect(Schema.Array(DespatchHistoryLine));
const decodeTiming = Schema.decodeUnknownEffect(Schema.Array(DespatchTimingCounts));

/** When the line was first promised, whatever it was moved to since (docs/sales.md, "Moved dates"). */
const DUE_ON = shipmentPromisedOn("sol", "co");
const TIMING = SHIPMENT_TIMING(DUE_ON);

/** Before anything shipped: a list with no first date. */
const FIRST_DAY = "1900-01-01" as IsoDate;

/**
 * The despatch history line by line (SOPe018): what went, against which order and PO, when it
 * was promised, and whether it got there early, on time, late or not at all (`onTime.ts`).
 */
export class DespatchHistory extends Context.Service<
  DespatchHistory,
  {
    readonly list: (
      input: ListDespatchHistoryPayload,
    ) => Effect.Effect<ReadonlyArray<DespatchHistoryLine>>;
    /**
     * How many of those lines were early, on time, late and not delivered, every one counted, and
     * the share of deliveries on time as the On-time shipping report has it for the same filters.
     */
    readonly timing: (input: ListDespatchHistoryPayload) => Effect.Effect<DespatchTimingCounts>;
  }
>()("rl-one/despatch/DespatchHistory") {
  static readonly layer = Layer.effect(
    DespatchHistory,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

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

      /** Those about the order line, whichever BOL it went on. */
      const itemFiltersOf = (input: ListDespatchHistoryPayload) => [
        ...(input.orderNo === undefined ? [] : [sql`sol.order_no = ${input.orderNo}`]),
        ...(input.styleNo === undefined || input.styleNo.trim() === ""
          ? []
          : [sql`st.style_no = ${input.styleNo.trim().toUpperCase()}`]),
        ...(input.boughtInOnly === true ? [sql`coalesce(v.bought_in, false)`] : []),
      ];

      const filtersOf = (input: ListDespatchHistoryPayload) =>
        sql.and([
          ...(input.includeCancelled === true ? [] : [sql`d.status = 'confirmed'`]),
          ...(input.from === undefined ? [] : [sql`d.despatch_date >= ${input.from}::date`]),
          ...(input.to === undefined ? [] : [sql`d.despatch_date <= ${input.to}::date`]),
          ...(input.customerCode === undefined
            ? []
            : [sql`d.customer_code = ${input.customerCode}`]),
          ...itemFiltersOf(input),
          ...(input.despatchNo === undefined ? [] : [sql`d.despatch_no = ${input.despatchNo}`]),
          ...(input.lateOnly === true ? [sql`${sql.literal(TIMING)} = 'late'`] : []),
        ]);

      /**
       * The deliveries of these filters that were on time, of those On-time shipping counts. One BOL,
       * or the late ones alone, have no such share.
       */
      const share = (input: ListDespatchHistoryPayload) =>
        input.despatchNo !== undefined || input.lateOnly === true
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
                sql`true`,
                ...(input.customerCode === undefined
                  ? []
                  : [sql`so.customer_code = ${input.customerCode}`]),
                ...itemFiltersOf(input),
              ])}`;

      const timing = (input: ListDespatchHistoryPayload) =>
        sql`
          WITH ${onTimeDeliveries(sql, input.from ?? FIRST_DAY, input.to)}
          SELECT x.*, s.share
          FROM (
            SELECT count(*) FILTER (WHERE x.timing = 'early')::int AS early,
                   count(*) FILTER (WHERE x.timing = 'on_time')::int AS "onTime",
                   count(*) FILTER (WHERE x.timing = 'late')::int AS late,
                   count(*) FILTER (WHERE x.timing = 'not_delivered')::int AS "notDelivered"
            FROM (SELECT ${sql.literal(TIMING)} AS timing ${historyFrom}
                  WHERE ${filtersOf(input)}) x
          ) x CROSS JOIN (${share(input)}) s
        `.pipe(
          Effect.flatMap(decodeTiming),
          Effect.map(([counts]) => counts!),
          Effect.orDie,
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
                 ${sql.literal(DUE_ON)}::text AS "dueOn",
                 dl.quantity::float8 AS quantity,
                 ${sql.literal(TIMING)} AS timing,
                 CASE WHEN ${sql.literal(TIMING)} <> 'not_delivered'
                      THEN (${sql.literal(ARRIVED_ON)} - ${sql.literal(DUE_ON)})::int
                 END AS "daysLate",
                 CASE WHEN ${sql.literal(TIMING)} IN ('late', 'not_delivered')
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
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie, Effect.withSpan("DespatchHistory.list"));
      };

      return DespatchHistory.of({ list, timing });
    }),
  );
}
