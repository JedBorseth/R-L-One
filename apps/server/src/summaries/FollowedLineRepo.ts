import {
  BUSINESS_TIME_ZONE,
  COMMENT_KIND_PERMISSIONS,
  FOLLOWED_LINE_DAYS,
  FollowedLine,
  type FollowedLines,
  type ListFollowedLinesInput,
  MAX_FOLLOWED_LINES,
  type StaffUser,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { nextDueOn } from "../sales/deliveries.ts";
import { customersOfUser } from "../shared/followFilters.ts";
import { LINE_STAGE_JOINS, UNSHIPPED_LINE_STAGE } from "./lineStageSql.ts";

const decodeRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...FollowedLine.fields, total: Schema.Int })),
);

/**
 * How many days back a shipped line is looked for: a driver may record a delivery some days
 * after it shipped, but nobody follows an order that left longer ago than this.
 */
const SHIPPED_DAYS = 60;

/** Line `l` has all shipped: closed, or nothing left to go. */
const ALL_SHIPPED = `(l.status = 'complete' OR l.despatched_qty >= l.quantity)`;

/**
 * Line `l`'s despatches: when the last left, whether every one was delivered (the driver
 * recorded it, or its signed proof is in or on file), the last day anything is known of them, and the worst
 * thing a driver recorded.
 * One known only by its proof counts as delivered the day it left: a proof is often filed later.
 */
const SHIPPED = `
  SELECT max(d.shipped_on) AS shipped_on, bool_and(d.delivered_on IS NOT NULL) AS delivered,
         max(coalesce(d.delivered_on, d.refused_on, d.shipped_on)) AS recorded_on,
         CASE WHEN bool_or(d.outcome = 'refused') THEN 'refused'
              WHEN bool_or(d.came_back) THEN 'not_delivered'
              WHEN bool_or(d.outcome = 'damaged') THEN 'damaged'
              WHEN bool_or(d.outcome = 'short') THEN 'short' END AS problem
  FROM (
    SELECT n.despatch_date AS shipped_on, sd.outcome,
           sd.outcome IS NULL AND EXISTS (
             SELECT 1 FROM delivery_history h
             WHERE h.despatch_no = n.despatch_no AND h.replaced_at IS NULL) AS came_back,
           CASE WHEN sd.outcome <> 'refused' THEN captured.on
                WHEN sd.outcome IS NULL AND (n.proof_on_file_at IS NOT NULL OR EXISTS (
                  SELECT 1 FROM despatch_proofs dp WHERE dp.despatch_no = n.despatch_no))
                  THEN n.despatch_date END AS delivered_on,
           CASE WHEN sd.outcome = 'refused' THEN captured.on END AS refused_on
    FROM despatch_lines dl
    JOIN despatch_notes n ON n.despatch_no = dl.despatch_no AND n.status = 'confirmed'
    LEFT JOIN stop_deliveries sd ON sd.despatch_no = n.despatch_no
    CROSS JOIN LATERAL (
      SELECT (sd.captured_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date AS on
    ) captured
    WHERE dl.sales_order_line_id = l.id
  ) d`;

/** The order lines someone follows, from PO to delivery (docs/sales.md, "Following orders"). */
export class FollowedLineRepo extends Context.Service<
  FollowedLineRepo,
  {
    readonly list: (user: StaffUser, input: ListFollowedLinesInput) => Effect.Effect<FollowedLines>;
  }
>()("rl-one/summaries/FollowedLineRepo") {
  static readonly layer = Layer.effect(
    FollowedLineRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      /** Lines whose order, job (or a job making their components) or item `user` watches. */
      const starred = sql`
        SELECT l.id FROM sales_order_lines l
        WHERE l.order_no IN (SELECT m.record_key::int FROM mine m WHERE m.record_kind = 'salesOrder')
        UNION
        SELECT coalesce(w.sales_order_line_id, k.sales_order_line_id) FROM works_orders w
        LEFT JOIN works_orders k ON k.wo_no = coalesce(w.kit_wo_no, w.split_from_wo_no)
        WHERE w.wo_no IN (SELECT m.record_key::int FROM mine m WHERE m.record_kind = 'job')
        UNION
        SELECT l.id FROM specs s
        JOIN spec_versions v ON v.spec_id = s.id
        JOIN parts p ON p.spec_version_id = v.id
        JOIN sales_order_lines l ON l.part_id = p.id
        WHERE s.item_no IN (SELECT m.record_key FROM mine m WHERE m.record_kind = 'spec')`;

      const list = Effect.fn("FollowedLineRepo.list")(function* (
        user: StaffUser,
        { asOf, show, limit }: ListFollowedLinesInput,
      ) {
        // What they watch and may still open: one kind at least, as the call needs orders.view.
        const kinds = (["salesOrder", "job", "spec"] as const).filter((kind) =>
          user.can(COMMENT_KIND_PERMISSIONS[kind]),
        );
        const picked =
          show === "starred"
            ? starred
            : sql`
                SELECT l.id FROM sales_order_lines l
                JOIN sales_orders so ON so.order_no = l.order_no
                WHERE so.customer_code IN ${customersOfUser(sql, user.id)}`;
        // The lines are cut to the most urgent first, so only theirs are worked out.
        const order = sql.literal(
          `l.done, CASE WHEN NOT l.done THEN l.next_due END, l.recorded_on DESC, l.order_no, l.line_no`,
        );
        const rows = yield* sql`
          WITH mine AS MATERIALIZED (
            SELECT rw.record_kind, rw.record_key FROM record_watches rw
            WHERE rw.user_id = ${user.id} AND rw.watching AND rw.record_kind IN ${sql.in(kinds)}
          ),
          picked AS (${picked}),
          candidates AS MATERIALIZED (
            SELECT l.*, ${sql.literal(ALL_SHIPPED)} AS done,
                   CASE WHEN ${sql.literal(ALL_SHIPPED)} THEN l.due_on
                        ELSE ${sql.literal(nextDueOn("l"))} END AS next_due
            FROM sales_order_lines l
            WHERE l.id IN (SELECT id FROM picked)
              AND (l.status = 'open'
                   OR (l.status = 'complete' AND EXISTS (
                         SELECT 1 FROM despatch_lines dl
                         JOIN despatch_notes n
                           ON n.despatch_no = dl.despatch_no AND n.status = 'confirmed'
                         WHERE dl.sales_order_line_id = l.id
                           AND n.despatch_date >= ${asOf}::date - ${SHIPPED_DAYS}::int)))
          ),
          listed AS MATERIALIZED (
            SELECT l.*, count(*) OVER ()::int AS total FROM (
              SELECT l.*, ship.shipped_on, ship.problem, ship.recorded_on,
                     CASE WHEN l.done AND ship.delivered THEN ship.recorded_on END AS delivered_on
              FROM candidates l CROSS JOIN LATERAL (${sql.literal(SHIPPED)}) ship
            ) l
            WHERE NOT l.done OR l.recorded_on >= ${asOf}::date - ${FOLLOWED_LINE_DAYS}::int
            ORDER BY ${order}
            LIMIT ${limit ?? MAX_FOLLOWED_LINES}
          )
          SELECT l.id AS "salesOrderLineId", l.order_no AS "orderNo", l.line_no AS "lineNo",
                 so.customer_code AS "customerCode", c.name AS "customerName",
                 coalesce(nullif(l.customer_po, ''), so.customer_po) AS "customerPo",
                 lp.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), lp.description) AS description,
                 l.quantity::float8 AS quantity, l.despatched_qty::float8 AS "despatchedQty",
                 l.next_due::text AS "dueOn",
                 (NOT l.done AND l.next_due < ${asOf}::date) AS late,
                 CASE WHEN l.delivered_on IS NOT NULL THEN 'delivered'
                      WHEN l.done THEN 'shipped'
                      WHEN l.despatched_qty > 0 THEN 'part_shipped'
                      ELSE ${sql.literal(UNSHIPPED_LINE_STAGE)} END AS stage,
                 l.shipped_on::text AS "shippedOn", l.delivered_on::text AS "deliveredOn",
                 l.problem AS "deliveryProblem",
                 json_build_object(
                   'order', EXISTS (SELECT 1 FROM mine m WHERE m.record_kind = 'salesOrder'
                                      AND m.record_key = l.order_no::text),
                   'jobNos', coalesce((
                     SELECT json_agg(w.wo_no ORDER BY w.wo_no) FROM works_orders w
                     JOIN mine m ON m.record_kind = 'job' AND m.record_key = w.wo_no::text
                     WHERE w.sales_order_line_id = l.id
                        OR coalesce(w.kit_wo_no, w.split_from_wo_no) = (
                                          SELECT k.wo_no FROM works_orders k
                                          WHERE k.sales_order_line_id = l.id)), '[]'::json),
                   'itemNo', (SELECT s.item_no FROM spec_versions v
                              JOIN specs s ON s.id = v.spec_id
                              JOIN mine m ON m.record_kind = 'spec' AND m.record_key = s.item_no
                              WHERE v.id = lp.spec_version_id)
                 ) AS through,
                 l.total
          FROM listed l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN customers c ON c.code = so.customer_code
          JOIN parts lp ON lp.id = l.part_id
          ${sql.literal(LINE_STAGE_JOINS)}
          ORDER BY ${order}
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
        return {
          lines: rows.map(({ total: _, ...line }) => line),
          total: rows[0]?.total ?? 0,
        };
      });

      return FollowedLineRepo.of({ list });
    }),
  );
}
