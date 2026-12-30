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

const plantDate = (column: string) =>
  `(${column} AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date::text`;

/**
 * The latest move that leaves order line `l`, or a call-off of it still to ship, due later than
 * first promised, as JSON (domain `OrderDateMove`); null for none, or a line no longer open.
 */
export const DATE_MOVE_JSON = (l: string) => `(
  SELECT json_build_object(
    'changeId', dc.id,
    'promisedOn', (CASE WHEN dc.call_off_id IS NULL THEN ${l}.promised_on ELSE co.promised_on END)::text,
    'dueOn', (CASE WHEN dc.call_off_id IS NULL THEN ${l}.due_on ELSE co.due_on END)::text,
    'reason', dc.reason, 'note', dc.note, 'movedOn', ${plantDate("dc.changed_at")},
    'movedBy', (SELECT said_by(coalesce(nullif(mu.name, ''), mu.email), dc.via_ai) FROM auth_user mu
                WHERE mu.id = dc.changed_by),
    'customerToldOn', ${plantDate("dc.customer_told_at")},
    'customerToldBy', (SELECT coalesce(nullif(tu.name, ''), tu.email) FROM auth_user tu
                       WHERE tu.id = dc.customer_told_by))
  FROM order_date_changes dc
  LEFT JOIN sales_order_call_offs co ON co.id = dc.call_off_id
  WHERE dc.sales_order_line_id = ${l}.id AND ${l}.status = 'open'
    AND CASE WHEN dc.call_off_id IS NULL THEN ${l}.due_on > ${l}.promised_on
             ELSE co.due_on > co.promised_on AND co.quantity > ${CALL_OFF_DESPATCHED} END
  ORDER BY dc.id DESC LIMIT 1)`;

/**
 * Order line `l` when its one due date can be given a new one: open, with no call-off schedule
 * (each of those has a date of its own). Null otherwise, and for a job with no line.
 */
export const MOVABLE_LINE = (l: string) =>
  `(CASE WHEN ${l}.status = 'open' AND NOT ${hasSchedule(l)} THEN ${l}.id END)`;
