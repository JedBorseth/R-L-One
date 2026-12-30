import {
  BUSINESS_TIME_ZONE,
  type CurrentUser,
  NEW_PROMISE_REASONS,
  NotFound,
  ORDER_DATE_REASON_LABELS,
  type OrderDateReason,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { CONTACT_NAME } from "../shared/contactName.ts";
import { CALL_OFF_DESPATCHED } from "./CallOffRepo.ts";
import { hasSchedule } from "./deliveries.ts";

/**
 * Moved dates (docs/sales.md, "Moved dates"): the day first promised stays on the order line or
 * call-off (`promised_on`) when we move it, and each move is kept with why and whether the
 * customer was told (`order_date_changes`).
 */

/** Why a date moved, as whoever moved it said. */
export interface MoveReason {
  readonly reason?: OrderDateReason | undefined;
  readonly note?: string | undefined;
  readonly customerTold?: boolean | undefined;
}

/**
 * What `promised_on` becomes when a line or call-off moves to `dueOn`, for the `UPDATE` that
 * moves it: nothing when the new date is the promise (for its reason, or because it is no later
 * than the day first promised), else that day.
 */
export const promisedAfter = (
  sql: SqlClient.SqlClient,
  dueOn: string,
  reason: OrderDateReason | undefined,
) =>
  reason !== undefined && NEW_PROMISE_REASONS.includes(reason)
    ? sql`NULL::date`
    : sql`(CASE WHEN coalesce(promised_on, due_on) < ${dueOn}::date
                THEN coalesce(promised_on, due_on) END)`;

/** Why a date moved, in words, for the line's history: "Board late · Mill down until Friday". */
export const moveNote = ({ reason, note }: MoveReason) =>
  [reason === undefined ? "" : ORDER_DATE_REASON_LABELS[reason], note?.trim() ?? ""]
    .filter((text) => text !== "")
    .join(" · ");

/** Keeps one move of a line's date, or of one of its call-offs. */
export const recordMove = Effect.fn("recordMove")(function* (
  sql: SqlClient.SqlClient,
  move: MoveReason & {
    readonly lineId: number;
    readonly callOffId: number | null;
    readonly from: string;
    readonly to: string;
  },
) {
  const by = yield* actorId;
  // A customer who asked for the date knows it.
  const told = move.customerTold ?? move.reason === "customer";
  yield* sql`
    INSERT INTO order_date_changes
      (sales_order_line_id, call_off_id, from_on, to_on, reason, note, changed_by,
       customer_told_at, customer_told_by)
    VALUES (${move.lineId}, ${move.callOffId}, ${move.from}::date, ${move.to}::date,
            ${move.reason ?? null}, ${move.note?.trim() ?? ""}, ${by},
            ${told ? sql`now()` : null}, ${told ? by : null})
  `.pipe(Effect.orDie);
});

/** The customer has been told of the date move `changeId` left; saying so again changes nothing. */
export const recordCustomerTold: (
  sql: SqlClient.SqlClient,
  changeId: number,
) => Effect.Effect<void, NotFound, CurrentUser> = Effect.fn("recordCustomerTold")(function* (
  sql: SqlClient.SqlClient,
  changeId: number,
) {
  const rows = yield* sql`
    UPDATE order_date_changes
    SET customer_told_by = CASE WHEN customer_told_at IS NULL THEN ${yield* actorId}
                                ELSE customer_told_by END,
        customer_told_at = coalesce(customer_told_at, now())
    WHERE id = ${changeId}
    RETURNING id
  `.pipe(Effect.orDie);
  if (rows.length === 0) {
    return yield* new NotFound({ entity: "OrderDateChange", key: String(changeId) });
  }
});

/** What happens next about a line due later than promised, and whose job it is. */
export interface LateStep {
  readonly salesOrderLineId: number;
  readonly nextStep: string;
  /** A staff email. */
  readonly owner: string | null;
}

/** Keeps the step on its order line, or takes it off when it says nothing. */
export const setLateStep: (
  sql: SqlClient.SqlClient,
  step: LateStep,
) => Effect.Effect<void, NotFound, CurrentUser> = Effect.fn("setLateStep")(function* (
  sql: SqlClient.SqlClient,
  { salesOrderLineId, ...step }: LateStep,
) {
  const nextStep = step.nextStep.trim();
  const owner = step.owner?.trim().toLowerCase() || null;
  const by = yield* actorId;
  if (nextStep === "" && owner === null) {
    yield* sql`
      DELETE FROM late_order_steps WHERE sales_order_line_id = ${salesOrderLineId}
    `.pipe(Effect.orDie);
    return;
  }
  const rows = yield* sql`
    INSERT INTO late_order_steps (sales_order_line_id, next_step, owner, updated_by)
    SELECT id, ${nextStep}, ${owner}, ${by} FROM sales_order_lines WHERE id = ${salesOrderLineId}
    ON CONFLICT (sales_order_line_id) DO UPDATE
      SET next_step = EXCLUDED.next_step, owner = EXCLUDED.owner,
          updated_by = EXCLUDED.updated_by, updated_at = now()
    RETURNING sales_order_line_id
  `.pipe(Effect.orDie);
  if (rows.length === 0) {
    return yield* new NotFound({ entity: "SalesOrderLine", key: String(salesOrderLineId) });
  }
});

/** A timestamp column as the plant's calendar day. */
const plantDate = (column: string) =>
  `(${column} AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date::text`;

/** What move `dc` says of itself, for the JSON of an `OrderDateMove`. */
const MOVE_FIELDS = `
    'reason', dc.reason, 'note', dc.note, 'movedOn', ${plantDate("dc.changed_at")},
    'movedBy', (SELECT said_by(coalesce(nullif(mu.name, ''), mu.email), dc.via_ai) FROM auth_user mu
                WHERE mu.id = dc.changed_by),
    'customerToldOn', ${plantDate("dc.customer_told_at")},
    'customerToldBy', (SELECT coalesce(nullif(tu.name, ''), tu.email) FROM auth_user tu
                       WHERE tu.id = dc.customer_told_by)`;

/**
 * The latest move that leaves order line `l`, or a call-off of it still to ship, due later than
 * first promised, as JSON (domain `OrderDateMove`); null for none, or a line no longer open.
 */
export const DATE_MOVE_JSON = (l: string) => `(
  SELECT json_build_object(
    'changeId', dc.id,
    'promisedOn', (CASE WHEN dc.call_off_id IS NULL THEN ${l}.promised_on ELSE co.promised_on END)::text,
    'dueOn', (CASE WHEN dc.call_off_id IS NULL THEN ${l}.due_on ELSE co.due_on END)::text,
    ${MOVE_FIELDS})
  FROM order_date_changes dc
  LEFT JOIN sales_order_call_offs co ON co.id = dc.call_off_id
  WHERE dc.sales_order_line_id = ${l}.id AND ${l}.status = 'open'
    AND CASE WHEN dc.call_off_id IS NULL THEN ${l}.due_on > ${l}.promised_on
             ELSE co.due_on > co.promised_on AND co.quantity > ${CALL_OFF_DESPATCHED} END
  ORDER BY dc.id DESC LIMIT 1)`;

/**
 * Every open order line `l` (order `so`), and each of its call-offs still to ship, due later than
 * promised: a row each, for the latest move that left it so, with whom to tell and what happens
 * next (domain `BriefMovedLine`). Made here or not: goods bought in and stock are late too.
 */
export const MOVED_LINES = `
  SELECT m.*, (m."dateMove" ->> 'dueOn')::date - (m."dateMove" ->> 'promisedOn')::date
           AS "daysPastPromise"
  FROM (
    SELECT l.order_no AS "orderNo", l.line_no AS "lineNo", l.id AS "salesOrderLineId",
           co.seq AS "callOffSeq",
           (SELECT min(w.wo_no) FROM works_orders w
            WHERE w.sales_order_line_id = l.id AND w.status <> 'cancelled') AS "woNo",
           so.customer_code AS "customerCode", c.name AS "customerName",
           coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
           p.part_no AS "partNo",
           coalesce(nullif(l.description, ''), p.description, '') AS description,
           json_build_object(
             'changeId', dc.id,
             'promisedOn', (CASE WHEN co.id IS NULL THEN l.promised_on ELSE co.promised_on END)::text,
             'dueOn', (CASE WHEN co.id IS NULL THEN l.due_on ELSE co.due_on END)::text,
             ${MOVE_FIELDS}) AS "dateMove",
           coalesce(${CONTACT_NAME("ct")}, '') AS "contactName",
           coalesce(nullif(ct.phone, ''), nullif(ct.mobile, ''), '') AS "contactPhone",
           coalesce(ct.email, '') AS "contactEmail",
           coalesce(ls.next_step, '') AS "nextStep", ls.owner,
           (SELECT nullif(ou.name, '') FROM auth_user ou WHERE lower(ou.email) = ls.owner LIMIT 1)
             AS "ownerName"
    FROM order_date_changes dc
    JOIN sales_order_lines l ON l.id = dc.sales_order_line_id AND l.status = 'open'
    JOIN sales_orders so ON so.order_no = l.order_no AND so.status = 'open'
    JOIN customers c ON c.code = so.customer_code
    JOIN parts p ON p.id = l.part_id
    LEFT JOIN sales_order_call_offs co ON co.id = dc.call_off_id
    LEFT JOIN contacts ct ON ct.id = so.contact_id
    LEFT JOIN late_order_steps ls ON ls.sales_order_line_id = l.id
    WHERE CASE WHEN dc.call_off_id IS NULL THEN l.due_on > l.promised_on
               ELSE co.due_on > co.promised_on AND co.quantity > ${CALL_OFF_DESPATCHED} END
      AND NOT EXISTS (SELECT 1 FROM order_date_changes later
                      WHERE later.sales_order_line_id = dc.sales_order_line_id
                        AND later.call_off_id IS NOT DISTINCT FROM dc.call_off_id
                        AND later.id > dc.id)
  ) m`;

/**
 * Order line `l` when its one due date can be given a new one: open, with no call-off schedule
 * (each of those has a date of its own). Null otherwise, and for a job with no line.
 */
export const MOVABLE_LINE = (l: string) =>
  `(CASE WHEN ${l}.status = 'open' AND NOT ${hasSchedule(l)} THEN ${l}.id END)`;
