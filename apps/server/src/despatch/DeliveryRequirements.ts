import {
  type CurrentUser,
  InvalidState,
  NotFound,
  OrderNote,
  type RescheduleDeliveriesPayload,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { promisedAfter, recordMove } from "../sales/dateMoves.ts";
import { OrderLineAmendments } from "../sales/OrderLineAmendments.ts";
import { actorId } from "../shared/Actor.ts";

const decodeNotes = Schema.decodeUnknownEffect(Schema.Array(OrderNote));
const decodeLines = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, orderNo: Schema.Int, status: Schema.String })),
);
const decodeCallOffs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, lineId: Schema.Int, dueOn: Schema.String })),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const NOTE_SELECT = `
  SELECT n.id, n.order_no AS "orderNo", n.note, u.name AS "createdBy", n.created_at AS "createdAt"
  FROM sales_order_notes n
  LEFT JOIN auth_user u ON u.id = n.created_by`;

/**
 * What staff do from the delivery requirements (SOPe017) besides despatching: move several
 * rows to a new due date at once (`Update` with "RescheduleDate") and note an order (`Note`).
 */
export class DeliveryRequirements extends Context.Service<
  DeliveryRequirements,
  {
    readonly reschedule: (
      input: RescheduleDeliveriesPayload,
    ) => Effect.Effect<number, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly listNotes: (orderNo: number) => Effect.Effect<ReadonlyArray<OrderNote>>;
    readonly addNote: (
      orderNo: number,
      note: string,
    ) => Effect.Effect<OrderNote, NotFound | ValidationFailed, CurrentUser>;
  }
>()("rl-one/despatch/DeliveryRequirements") {
  static readonly layer = Layer.effect(
    DeliveryRequirements,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const amendments = yield* OrderLineAmendments;

      /**
       * An order line moves as when it is amended (its job follows when it can, and the move is
       * recorded on the line); a call-off instalment moves alone, and the line's instalments
       * are renumbered in date order, as saving the schedule does.
       */
      const reschedule = Effect.fn("DeliveryRequirements.reschedule")(
        function* (input: RescheduleDeliveriesPayload) {
          return yield* Effect.gen(function* () {
            const lineIds = [...new Set(input.targets.map((t) => t.salesOrderLineId))];
            const lines = yield* sql`
              SELECT id, order_no AS "orderNo", status FROM sales_order_lines
              WHERE id IN ${sql.in(lineIds)}
              ORDER BY id
              FOR UPDATE
            `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
            for (const id of lineIds) {
              const line = lines.find((l) => l.id === id);
              if (!line) return yield* new NotFound({ entity: "SalesOrderLine", key: String(id) });
              if (line.status !== "open") {
                return yield* new InvalidState({
                  entity: "SalesOrderLine",
                  key: String(id),
                  message: `Order line ${line.orderNo} is ${line.status}: only open lines can be rescheduled`,
                });
              }
            }
            const callOffIds = input.targets.flatMap((t) =>
              t.callOffId === undefined || t.callOffId === null ? [] : [t.callOffId],
            );
            const callOffs =
              callOffIds.length === 0
                ? []
                : yield* sql`
                    SELECT id, sales_order_line_id AS "lineId", due_on::text AS "dueOn"
                    FROM sales_order_call_offs
                    WHERE id IN ${sql.in(callOffIds)}
                    FOR UPDATE
                  `.pipe(Effect.flatMap(decodeCallOffs), Effect.orDie);

            let moved = 0;
            const movedLines = new Set<number>();
            const renumber = new Set<number>();
            for (const target of input.targets) {
              if (target.callOffId === undefined || target.callOffId === null) {
                if (movedLines.has(target.salesOrderLineId)) continue;
                movedLines.add(target.salesOrderLineId);
                yield* amendments
                  .apply(target.salesOrderLineId, {
                    dueOn: input.dueOn,
                    lenient: true,
                    dueReason: input.reason,
                    customerTold: input.customerTold,
                    note:
                      input.note?.trim() ||
                      (input.reason === undefined ? "Rescheduled from delivery requirements" : ""),
                  })
                  // Only changing PO lines needs a permission, and only closing the job asks
                  // about its board: a new date does neither.
                  .pipe(Effect.catchTags({ Forbidden: Effect.die, BoardOnOrder: Effect.die }));
              } else {
                const callOff = callOffs.find((c) => c.id === target.callOffId);
                if (callOff?.lineId !== target.salesOrderLineId) {
                  return yield* new ValidationFailed({
                    message: `Call-off ${target.callOffId} is not on order line ${target.salesOrderLineId}`,
                  });
                }
                if (callOff.dueOn !== input.dueOn) {
                  yield* sql`
                    UPDATE sales_order_call_offs
                    SET due_on = ${input.dueOn}::date,
                        promised_on = ${promisedAfter(sql, input.dueOn, input.reason)}
                    WHERE id = ${callOff.id}
                  `.pipe(Effect.orDie);
                  yield* recordMove(sql, {
                    lineId: callOff.lineId,
                    callOffId: callOff.id,
                    from: callOff.dueOn,
                    to: input.dueOn,
                    reason: input.reason,
                    note: input.note,
                    customerTold: input.customerTold,
                  });
                }
                renumber.add(callOff.lineId);
              }
              moved += 1;
            }
            if (renumber.size > 0) {
              yield* sql`
                UPDATE sales_order_call_offs co SET seq = r.seq
                FROM (
                  SELECT id, row_number() OVER (PARTITION BY sales_order_line_id
                                                ORDER BY due_on, seq, id)::int AS seq
                  FROM sales_order_call_offs
                  WHERE sales_order_line_id IN ${sql.in([...renumber])}
                ) r
                WHERE co.id = r.id AND co.seq <> r.seq
              `.pipe(Effect.orDie);
            }
            return moved;
          }).pipe(sql.withTransaction);
        },
        Effect.catchTag("SqlError", Effect.die),
        Effect.catchTag("BelowMinimumOrderValue", (e) =>
          Effect.fail(new ValidationFailed({ message: e.message })),
        ),
      );

      const listNotes = (orderNo: number) =>
        sql`${sql.literal(NOTE_SELECT)} WHERE n.order_no = ${orderNo} ORDER BY n.created_at, n.id`.pipe(
          Effect.flatMap(decodeNotes),
          Effect.orDie,
          Effect.withSpan("DeliveryRequirements.listNotes"),
        );

      const addNote = Effect.fn("DeliveryRequirements.addNote")(function* (
        orderNo: number,
        note: string,
      ) {
        const text = note.trim();
        if (text === "") return yield* new ValidationFailed({ message: "Write the note" });
        const [order] = yield* sql`
          SELECT order_no AS id FROM sales_orders WHERE order_no = ${orderNo}
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (!order) return yield* new NotFound({ entity: "SalesOrder", key: String(orderNo) });
        const createdBy = yield* actorId;
        const [row] = yield* sql`
          INSERT INTO sales_order_notes (order_no, note, created_by)
          VALUES (${orderNo}, ${text}, ${createdBy})
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        const [saved] = yield* sql`${sql.literal(NOTE_SELECT)} WHERE n.id = ${row!.id}`.pipe(
          Effect.flatMap(decodeNotes),
          Effect.orDie,
        );
        return saved!;
      });

      return DeliveryRequirements.of({ reschedule, listNotes, addNote });
    }),
  );
}
