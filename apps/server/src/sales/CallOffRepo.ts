import {
  CallOffSchedule,
  type CurrentUser,
  InvalidState,
  NotFound,
  type SetCallOffsInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";

/**
 * What has been despatched against call-off `co`: its despatch lines on despatch notes that
 * are not cancelled. A cancelled despatch gives its quantity back to the instalment.
 */
export const CALL_OFF_DESPATCHED = `
  (SELECT coalesce(sum(dl.quantity), 0) FROM despatch_lines dl
   JOIN despatch_notes dn ON dn.despatch_no = dl.despatch_no
   WHERE dl.call_off_id = co.id AND dn.status <> 'cancelled')`;

/** The instalments of order line `l`, as `CallOff` rows. */
const CALL_OFF_SELECT = `
  SELECT co.id, co.seq, co.due_on::text AS "dueOn", co.quantity::float8 AS quantity,
         co.reference, d.qty::float8 AS "despatchedQty",
         greatest(co.quantity - d.qty, 0)::float8 AS "outstandingQty",
         CASE WHEN d.qty >= co.quantity THEN 'despatched'
              WHEN d.qty > 0 THEN 'part_despatched' ELSE 'open' END AS status
  FROM sales_order_call_offs co
  CROSS JOIN LATERAL (SELECT ${CALL_OFF_DESPATCHED} AS qty) d
  WHERE co.sales_order_line_id = l.id`;

/** An order line `l` with its call-off schedule and balances. */
const SCHEDULE_SELECT = `
  SELECT l.id AS "salesOrderLineId", l.order_no AS "orderNo", l.line_no AS "lineNo",
         coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
         p.part_no AS "partNo", coalesce(nullif(l.description, ''), p.description) AS description,
         l.status AS "lineStatus", l.quantity::float8 AS quantity,
         l.despatched_qty::float8 AS "despatchedQty",
         greatest(l.quantity - l.despatched_qty, 0)::float8 AS "remainingQty",
         s.qty::float8 AS "scheduledQty",
         greatest(l.quantity - l.despatched_qty - s.owed, 0)::float8 AS "unscheduledQty",
         ${jsonRows(CALL_OFF_SELECT, "x.seq")} AS "callOffs"
  FROM sales_order_lines l
  JOIN sales_orders so ON so.order_no = l.order_no
  JOIN parts p ON p.id = l.part_id
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(co.quantity), 0) AS qty,
           coalesce(sum(greatest(co.quantity - ${CALL_OFF_DESPATCHED}, 0)), 0) AS owed
    FROM sales_order_call_offs co
    WHERE co.sales_order_line_id = l.id
  ) s`;

const decodeSchedules = decodeJsonRows(CallOffSchedule);

const LockedLine = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
});
const decodeLockedLines = Schema.decodeUnknownEffect(Schema.Array(LockedLine));

const ExistingCallOff = Schema.Struct({
  id: Schema.Int,
  seq: Schema.Int,
  dueOn: Schema.String,
  quantity: Schema.Number,
  reference: Schema.String,
  despatchedQty: Schema.Number,
});
const decodeExisting = Schema.decodeUnknownEffect(Schema.Array(ExistingCallOff));

/** Quantities in integer hundredths (the columns are numeric(14, 2)). */
const cents = (value: number) => Math.round(value * 100);

/**
 * Call-off schedules (go-live questionnaire S6, 2026-12-14): the planned instalments of an
 * order line. The line's works order makes the whole quantity; each instalment is a delivery
 * date and quantity that the despatch due list shows on its date and a despatch delivers.
 */
export class CallOffRepo extends Context.Service<
  CallOffRepo,
  {
    readonly list: (orderNo: number) => Effect.Effect<ReadonlyArray<CallOffSchedule>>;
    readonly set: (
      input: SetCallOffsInput,
    ) => Effect.Effect<CallOffSchedule, NotFound | InvalidState | ValidationFailed, CurrentUser>;
  }
>()("rl-one/sales/CallOffRepo") {
  static readonly layer = Layer.effect(
    CallOffRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const list = Effect.fn("CallOffRepo.list")(function* (orderNo: number) {
        const rows = yield* sql`
          ${sql.literal(SCHEDULE_SELECT)}
          WHERE l.order_no = ${orderNo}
            AND EXISTS (SELECT 1 FROM sales_order_call_offs c WHERE c.sales_order_line_id = l.id)
          ORDER BY l.line_no
        `.pipe(Effect.orDie);
        return yield* decodeSchedules(rows);
      });

      const schedule = (lineId: number) =>
        sql`${sql.literal(SCHEDULE_SELECT)} WHERE l.id = ${lineId}`.pipe(
          Effect.orDie,
          Effect.flatMap(decodeSchedules),
          Effect.map((rows) => rows[0]!),
        );

      const set = Effect.fn("CallOffRepo.set")(function* (input: SetCallOffsInput) {
        yield* Effect.gen(function* () {
          const [line] = yield* sql`
            SELECT id, order_no AS "orderNo", line_no AS "lineNo", status,
                   quantity::float8 AS quantity
            FROM sales_order_lines WHERE id = ${input.lineId}
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeLockedLines), Effect.orDie);
          if (!line) {
            return yield* new NotFound({ entity: "SalesOrderLine", key: String(input.lineId) });
          }
          if (line.status !== "open") {
            return yield* new InvalidState({
              entity: "SalesOrderLine",
              key: String(line.id),
              message: `line is ${line.status}`,
            });
          }
          const ref = `${line.orderNo}/${line.lineNo}`;
          const total = input.callOffs.reduce((sum, c) => sum + cents(c.quantity), 0);
          if (total > cents(line.quantity)) {
            return yield* new ValidationFailed({
              message: `Order line ${ref}: the call-offs add up to ${total / 100}, more than the ${line.quantity} ordered`,
            });
          }
          const ids = input.callOffs.flatMap((c) => (c.id === undefined ? [] : [c.id]));
          if (new Set(ids).size !== ids.length) {
            return yield* new ValidationFailed({ message: "A call-off is listed more than once" });
          }

          const existing = yield* sql`
            SELECT co.id, co.seq, co.due_on::text AS "dueOn", co.quantity::float8 AS quantity,
                   co.reference, ${sql.literal(CALL_OFF_DESPATCHED)}::float8 AS "despatchedQty"
            FROM sales_order_call_offs co
            WHERE co.sales_order_line_id = ${line.id}
            ORDER BY co.seq
            FOR UPDATE OF co
          `.pipe(Effect.flatMap(decodeExisting), Effect.orDie);
          const byId = new Map(existing.map((c) => [c.id, c]));
          const { seen } = input;
          const asSeen =
            seen === undefined ||
            (seen.length === existing.length &&
              seen.every((s) => {
                const now = byId.get(s.id);
                return (
                  now !== undefined &&
                  now.dueOn === s.dueOn &&
                  cents(now.quantity) === cents(s.quantity) &&
                  now.reference === s.reference
                );
              }));
          if (!asSeen) {
            return yield* new InvalidState({
              entity: "SalesOrderLine",
              key: String(line.id),
              message: `the call-offs of order line ${ref} changed since you opened them; reopen them and check`,
            });
          }
          for (const callOff of input.callOffs) {
            if (callOff.id === undefined) continue;
            const current = byId.get(callOff.id);
            if (!current) {
              return yield* new ValidationFailed({
                message: `Call-off ${callOff.id} is not on order line ${ref}`,
              });
            }
            // One that shipped over stays as it was: only lowering it is refused.
            if (
              cents(callOff.quantity) < cents(current.despatchedQty) &&
              cents(callOff.quantity) < cents(current.quantity)
            ) {
              return yield* new ValidationFailed({
                message: `Call-off ${current.seq} of order line ${ref} cannot go below the ${current.despatchedQty} shipped`,
              });
            }
          }
          const kept = new Set(ids);
          const removed = existing.filter((c) => !kept.has(c.id));
          const shipped = removed.find((c) => c.despatchedQty > 0);
          if (shipped) {
            return yield* new InvalidState({
              entity: "CallOff",
              key: String(shipped.id),
              message: `call-off ${shipped.seq} of order line ${ref} has been shipped against`,
            });
          }
          if (removed.length > 0) {
            yield* sql`
              DELETE FROM sales_order_call_offs WHERE id IN ${sql.in(removed.map((c) => c.id))}
            `.pipe(Effect.orDie);
          }

          // Numbered in delivery date order; ties keep the order given.
          const ordered = input.callOffs
            .map((callOff, index) => ({ callOff, index }))
            .sort((a, b) => a.callOff.dueOn.localeCompare(b.callOff.dueOn) || a.index - b.index);
          const createdBy = yield* actorId;
          for (const [i, { callOff }] of ordered.entries()) {
            const values = {
              seq: i + 1,
              due_on: callOff.dueOn,
              quantity: callOff.quantity,
              reference: callOff.reference?.trim() ?? "",
            };
            if (callOff.id === undefined) {
              yield* sql`
                INSERT INTO sales_order_call_offs ${sql.insert({
                  sales_order_line_id: line.id,
                  ...values,
                  created_by: createdBy,
                })}
              `.pipe(Effect.orDie);
            } else {
              // The schedule is the customer's releases: a date changed here is a new promise.
              yield* sql`
                UPDATE sales_order_call_offs
                SET ${sql.update(values)},
                    promised_on = CASE WHEN due_on = ${callOff.dueOn}::date THEN promised_on END
                WHERE id = ${callOff.id}
              `.pipe(Effect.orDie);
            }
          }
          yield* sql`UPDATE sales_orders SET updated_at = now() WHERE order_no = ${line.orderNo}`.pipe(
            Effect.orDie,
          );
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* schedule(input.lineId);
      });

      return CallOffRepo.of({ list, set });
    }),
  );
}
