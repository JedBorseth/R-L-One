import {
  BLIND_TAG_NEEDS_ADDRESS,
  BoardMarks,
  type DeliveryAppointment,
  type DeliveryPlan,
  type DeliveryWindow,
  deliveryPlanOf,
  startsBlind,
  ValidationFailed,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { outstandingDeliveries } from "../sales/deliveries.ts";

/**
 * SQL for `BoardMarks`: what the delivery board says of order line `line`'s instalment `seq` (0
 * for a line without one, or the quantity none calls off). `deliveryPlanOf` makes the window,
 * appointment, tags and blind of it (docs/transport.md, "From the board to the driver").
 */
export const BOARD_MARKS = (line: string, seq: string) => `
  json_build_object(
    'appointment', (
      SELECT json_build_object('from', to_char(ap.starts_at, 'HH24:MI'),
                               'to', to_char(ap.ends_at, 'HH24:MI'), 'note', ap.note)
      FROM delivery_board_appointments ap
      WHERE ap.sales_order_line_id = ${line} AND ap.call_off_seq = ${seq}),
    'tags', (
      SELECT coalesce(json_agg(json_build_object(
               'name', bt.name, 'blind', bt.blind, 'deliveryWindow', bt.delivery_window)
               ORDER BY bt.sort_order, bt.id), '[]'::json)
      FROM delivery_board_card_tags bct JOIN delivery_board_tags bt ON bt.id = bct.tag_id
      WHERE bct.sales_order_line_id = ${line} AND bct.call_off_seq = ${seq}))`;

/** The same for all line `l` (an alias of `sales_order_lines`) still owes, as a JSON list. */
export const OWED_BOARD_MARKS = (l: string) => `
  (SELECT coalesce(json_agg(${BOARD_MARKS(`${l}.id`, "coalesce(od.seq, 0)")}
                            ORDER BY od.due_on, od.seq), '[]'::json)
   FROM (${outstandingDeliveries(l)}) od)`;

/** An appointment as `despatch_notes.appointment` keeps it. */
export const appointmentJson = (a: DeliveryAppointment | null) =>
  a === null ? null : JSON.stringify(a);

const decodeMarks = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ marks: BoardMarks })));

/** The plan for the order lines (and their instalments) going on one BOL. */
export const boardPlan = (
  sql: SqlClient.SqlClient,
  usual: DeliveryWindow,
  lines: ReadonlyArray<{ readonly salesOrderLineId: number; readonly seq: number }>,
): Effect.Effect<DeliveryPlan> =>
  sql`
    SELECT ${sql.literal(BOARD_MARKS("l.id", "l.seq"))} AS marks
    FROM jsonb_to_recordset(${JSON.stringify(
      lines.map((l) => ({ id: l.salesOrderLineId, seq: l.seq })),
    )}::jsonb) AS l (id integer, seq integer)
  `.pipe(
    Effect.flatMap(decodeMarks),
    Effect.orDie,
    Effect.map((rows) =>
      deliveryPlanOf(
        usual,
        rows.map((r) => r.marks),
      ),
    ),
  );

export const BLIND_NEEDS_ADDRESS =
  "A blind BOL needs a delivery address with a name: it never shows the customer's own name or address";

/**
 * Whether a new BOL is blind: as whoever makes it says, else `startsBlind`. A blind one names
 * only the consignee, so without a named delivery address it would print the customer's own name
 * and address.
 */
export const blindOf = (
  asked: boolean | undefined,
  plan: DeliveryPlan,
  alwaysBlind: boolean,
  addressName: string,
): Effect.Effect<boolean, ValidationFailed> => {
  const addressNamed = addressName !== "";
  const blind = asked ?? startsBlind({ tagged: plan.blind, alwaysBlind, addressNamed });
  return blind === "address_needs_name"
    ? Effect.fail(new ValidationFailed({ message: BLIND_TAG_NEEDS_ADDRESS }))
    : blind && !addressNamed
      ? Effect.fail(new ValidationFailed({ message: BLIND_NEEDS_ADDRESS }))
      : Effect.succeed(blind);
};

/** The plan's appointment, unless whoever makes the BOL gave another window. */
export const appointmentFor = (plan: DeliveryPlan, window: string | undefined) =>
  window === undefined || window === plan.deliveryWindow ? plan.appointment : null;
