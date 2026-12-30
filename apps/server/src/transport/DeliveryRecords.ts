import {
  type ChangeDeliveryPayload,
  CurrentUser,
  DeliveryOutcome,
  DRIVER_CHANGE_MINUTES,
  Forbidden,
  type GeoPoint,
  InvalidState,
  NotFound,
  type SignedOutcome,
  tripLabel,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeNos = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ despatchNo: Schema.Int })),
);
const decodeStatus = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ status: Schema.String })),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeTripNos = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ tripNo: Schema.Int })),
);
/** What stands for a BOL: its delivery (`historyId` null), or the attempt it came back from. */
const Standing = Schema.Struct({
  historyId: Schema.NullOr(Schema.Int),
  tripNo: Schema.NullOr(Schema.Int),
  outcome: DeliveryOutcome,
  receiverName: Schema.String,
  note: Schema.String,
  recordedBy: Schema.NullOr(Schema.String),
  /** It arrived within `DRIVER_CHANGE_MINUTES`. */
  recent: Schema.Boolean,
});
const decodeStanding = Schema.decodeUnknownEffect(Schema.Array(Standing));

/** The file name a receipt from driver mode is stored under; a later receipt replaces it. */
export const receiptName = (despatchNo: number) => `delivery-${despatchNo}.jpg`;

/** A delivery someone signed for. `tripNo` is null for one that went on no trip of ours. */
export interface SignedDelivery {
  readonly despatchNo: number;
  readonly tripNo: number | null;
  readonly outcome: SignedOutcome;
  readonly receiverName: string;
  readonly note: string;
  readonly location: GeoPoint | null;
  readonly capturedAt: Date;
  readonly recordedBy: string;
  readonly idempotencyKey: string;
}

/** A load that came back. `tripNo` is null for one that went on no trip of ours. */
export interface FailedDelivery {
  readonly despatchNo: number;
  readonly tripNo: number | null;
  readonly reason: string;
  readonly location: GeoPoint | null;
  readonly capturedAt: Date;
  readonly recordedBy: string;
  readonly idempotencyKey: string | null;
}

/**
 * What became of each BOL (docs/transport.md, "Not delivered" and "Changing a delivery"). The
 * delivery that stands is its `stop_deliveries` row; attempts that were not delivered, and
 * records as they were before a change, are kept in `delivery_history`. Neither needs a trip.
 * Every write but `change` runs inside the caller's transaction.
 */
export class DeliveryRecords extends Context.Service<
  DeliveryRecords,
  {
    /** Whether a capture was recorded already, even if it was changed since. */
    readonly seen: (idempotencyKey: string) => Effect.Effect<boolean>;
    /**
     * Record a signed delivery. One that stood is kept in the history; an attempt that was not
     * delivered on the same trip stays there, and its stop is the BOL's again.
     */
    readonly sign: (delivery: SignedDelivery) => Effect.Effect<void, InvalidState>;
    /** Record that a load came back: its BOL is free for another trip. */
    readonly fail: (delivery: FailedDelivery) => Effect.Effect<void, InvalidState>;
    /** `changeDelivery`: correct what stands, keeping it as it was. */
    readonly change: (
      input: ChangeDeliveryPayload,
      /** Fails unless the user may drive the trip the delivery was on. */
      mayDrive: (tripNo: number) => Effect.Effect<void, Forbidden, CurrentUser>,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed | Forbidden, CurrentUser>;
  }
>()("rl-one/transport/DeliveryRecords") {
  static readonly layer = Layer.effect(
    DeliveryRecords,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const refuse = (despatchNo: number, message: string) =>
        new InvalidState({ entity: "Despatch", key: String(despatchNo), message });

      const seen = (idempotencyKey: string) =>
        sql`
          SELECT despatch_no AS "despatchNo" FROM stop_deliveries
          WHERE idempotency_key = ${idempotencyKey}
          UNION ALL
          SELECT despatch_no FROM delivery_history WHERE idempotency_key = ${idempotencyKey}
        `.pipe(
          Effect.flatMap(decodeNos),
          Effect.orDie,
          Effect.map((rows) => rows.length > 0),
        );

      /** Copies the delivery that stands into the history, as it was before `by` changed it. */
      const keepStanding = (despatchNo: number, by: string, reason: string) =>
        sql`
          INSERT INTO delivery_history (despatch_no, trip_no, outcome, receiver_name, note,
                                        latitude, longitude, captured_at, recorded_by, recorded_at,
                                        idempotency_key, replaced_at, replaced_by, replaced_reason)
          SELECT despatch_no, trip_no, outcome, receiver_name, note, latitude, longitude,
                 captured_at, recorded_by, recorded_at, idempotency_key, now(), ${by}, ${reason}
          FROM stop_deliveries WHERE despatch_no = ${despatchNo}
          RETURNING id
        `.pipe(
          Effect.flatMap(decodeIds),
          Effect.orDie,
          Effect.map((rows) => rows[0]?.id ?? null),
        );

      /** Moves the phone's receipt from the BOL's proof of delivery to history row `id`. */
      const keepReceipt = (despatchNo: number, id: number) =>
        Effect.gen(function* () {
          yield* sql`
            UPDATE delivery_history h
            SET size_bytes = p.size_bytes, content = p.content, storage_key = p.storage_key
            FROM despatch_proofs p
            WHERE h.id = ${id} AND p.despatch_no = ${despatchNo}
              AND p.file_name = ${receiptName(despatchNo)}
          `;
          yield* sql`
            DELETE FROM despatch_proofs
            WHERE despatch_no = ${despatchNo} AND file_name = ${receiptName(despatchNo)}
          `;
        }).pipe(Effect.orDie);

      /** The BOL's stop on `tripNo` is its own again, unless it has gone on another trip. */
      const reclaimStop = Effect.fn("DeliveryRecords.reclaimStop")(function* (
        despatchNo: number,
        tripNo: number | null,
      ) {
        const [other] = yield* sql`
          SELECT trip_no AS "tripNo" FROM trip_stops
          WHERE despatch_no = ${despatchNo} AND not_delivered_id IS NULL
            AND trip_no IS DISTINCT FROM ${tripNo}::int
        `.pipe(Effect.flatMap(decodeTripNos), Effect.orDie);
        if (other)
          return yield* refuse(
            despatchNo,
            `BOL ${despatchNo} is on ${tripLabel(other.tripNo)} now, to go again: take it off that trip first`,
          );
        if (tripNo !== null)
          yield* sql`
            UPDATE trip_stops SET not_delivered_id = NULL
            WHERE despatch_no = ${despatchNo} AND trip_no = ${tripNo}
          `.pipe(Effect.orDie);
      });

      const sign = Effect.fn("DeliveryRecords.sign")(function* (d: SignedDelivery) {
        yield* reclaimStop(d.despatchNo, d.tripNo);
        const past = yield* keepStanding(d.despatchNo, d.recordedBy, "Recorded again");
        if (past !== null) yield* keepReceipt(d.despatchNo, past);
        yield* sql`
          INSERT INTO stop_deliveries (despatch_no, trip_no, outcome, receiver_name, note,
                                       latitude, longitude, captured_at, recorded_by,
                                       idempotency_key)
          VALUES (${d.despatchNo}, ${d.tripNo}, ${d.outcome}, ${d.receiverName}, ${d.note},
                  ${d.location?.lat ?? null}, ${d.location?.lng ?? null}, ${d.capturedAt},
                  ${d.recordedBy}, ${d.idempotencyKey})
          ON CONFLICT (despatch_no) DO UPDATE SET
            trip_no = excluded.trip_no, outcome = excluded.outcome,
            receiver_name = excluded.receiver_name, note = excluded.note,
            latitude = excluded.latitude, longitude = excluded.longitude,
            captured_at = excluded.captured_at, recorded_by = excluded.recorded_by,
            recorded_at = now(), idempotency_key = excluded.idempotency_key
        `.pipe(Effect.orDie);
      });

      const fail = Effect.fn("DeliveryRecords.fail")(function* (d: FailedDelivery) {
        const recorded = yield* sql`
          SELECT despatch_no AS "despatchNo" FROM stop_deliveries
          WHERE despatch_no = ${d.despatchNo}
          UNION ALL
          SELECT despatch_no FROM trip_stops
          WHERE despatch_no = ${d.despatchNo} AND trip_no = ${d.tripNo}::int
            AND not_delivered_id IS NOT NULL
        `.pipe(Effect.flatMap(decodeNos), Effect.orDie);
        if (recorded.length > 0)
          return yield* refuse(
            d.despatchNo,
            `A delivery is recorded for BOL ${d.despatchNo} already: change it instead`,
          );
        yield* attempt(d);
      });

      const attempt = (d: FailedDelivery) =>
        Effect.gen(function* () {
          const [made] = yield* sql`
            INSERT INTO delivery_history (despatch_no, trip_no, outcome, note, latitude, longitude,
                                          captured_at, recorded_by, idempotency_key)
            VALUES (${d.despatchNo}, ${d.tripNo}, 'not_delivered', ${d.reason},
                    ${d.location?.lat ?? null}, ${d.location?.lng ?? null}, ${d.capturedAt},
                    ${d.recordedBy}, ${d.idempotencyKey})
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          yield* sql`
            UPDATE trip_stops SET not_delivered_id = ${made!.id}
            WHERE despatch_no = ${d.despatchNo} AND trip_no = ${d.tripNo}::int
          `;
        }).pipe(Effect.orDie);

      const change = Effect.fn("DeliveryRecords.change")(function* (
        input: ChangeDeliveryPayload,
        mayDrive: (tripNo: number) => Effect.Effect<void, Forbidden, CurrentUser>,
      ) {
        const user = yield* CurrentUser;
        const { despatchNo, outcome } = input;
        const receiverName = outcome === "not_delivered" ? "" : input.receiverName.trim();
        const note = input.note.trim();
        const reason = input.reason?.trim() ?? "";
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [despatch] = yield* sql`
                SELECT status FROM despatch_notes WHERE despatch_no = ${despatchNo} FOR UPDATE
              `.pipe(Effect.flatMap(decodeStatus), Effect.orDie);
              if (!despatch)
                return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
              const [was] = yield* sql`
                SELECT NULL::int AS "historyId", trip_no AS "tripNo", outcome,
                       receiver_name AS "receiverName", note, recorded_by AS "recordedBy",
                       recorded_at > now() - make_interval(mins => ${DRIVER_CHANGE_MINUTES}::int)
                         AS recent
                FROM stop_deliveries WHERE despatch_no = ${despatchNo}
                UNION ALL
                SELECT * FROM (
                  SELECT id, trip_no, outcome, receiver_name, note, recorded_by,
                         recorded_at > now() - make_interval(mins => ${DRIVER_CHANGE_MINUTES}::int)
                  FROM delivery_history
                  WHERE despatch_no = ${despatchNo} AND replaced_at IS NULL
                    AND NOT EXISTS (SELECT 1 FROM stop_deliveries WHERE despatch_no = ${despatchNo})
                  ORDER BY id DESC LIMIT 1
                ) h
              `.pipe(Effect.flatMap(decodeStanding), Effect.orDie);
              if (!user.can("despatch.edit")) {
                if (!was || was.tripNo === null || was.recordedBy !== user.id)
                  return yield* new Forbidden({ permission: "despatch.edit" });
                yield* mayDrive(was.tripNo);
                if (!was.recent)
                  return yield* refuse(
                    despatchNo,
                    `It was recorded more than ${DRIVER_CHANGE_MINUTES} minutes ago: ask the office to change it`,
                  );
              }
              if (despatch.status !== "confirmed")
                return yield* refuse(despatchNo, "The shipment is cancelled");
              if (!was)
                return yield* refuse(
                  despatchNo,
                  `No delivery is recorded for BOL ${despatchNo} yet`,
                );
              if (outcome !== "not_delivered" && receiverName === "")
                return yield* new ValidationFailed({ message: "Enter who received the load" });
              if (outcome !== "delivered" && note === "")
                return yield* new ValidationFailed({
                  message:
                    outcome === "not_delivered"
                      ? "Say why it was not delivered"
                      : "Say what was wrong with the load",
                });
              if (was.outcome === outcome && was.receiverName === receiverName && was.note === note)
                return;

              if (was.historyId === null) {
                const past = yield* keepStanding(despatchNo, user.id, reason);
                if (outcome !== "not_delivered") {
                  yield* sql`
                    UPDATE stop_deliveries
                    SET outcome = ${outcome}, receiver_name = ${receiverName}, note = ${note}
                    WHERE despatch_no = ${despatchNo}
                  `.pipe(Effect.orDie);
                  return;
                }
                // It never arrived: its receipt is no proof of delivery, and its customer's copy
                // goes with the record.
                yield* keepReceipt(despatchNo, past!);
                yield* sql`DELETE FROM stop_deliveries WHERE despatch_no = ${despatchNo}`.pipe(
                  Effect.orDie,
                );
                yield* attemptFrom(past!, note, user.id);
                return;
              }

              // The attempt it came back from: another reason for it, or it was delivered after all.
              if (outcome === "not_delivered") {
                yield* sql`
                  INSERT INTO delivery_history (despatch_no, trip_no, outcome, note, latitude,
                                                longitude, captured_at, recorded_by, recorded_at,
                                                idempotency_key, replaced_at, replaced_by,
                                                replaced_reason)
                  SELECT despatch_no, trip_no, outcome, note, latitude, longitude, captured_at,
                         recorded_by, recorded_at, idempotency_key, now(), ${user.id}, ${reason}
                  FROM delivery_history WHERE id = ${was.historyId}
                `.pipe(Effect.orDie);
                yield* sql`
                  UPDATE delivery_history SET note = ${note} WHERE id = ${was.historyId}
                `.pipe(Effect.orDie);
                return;
              }
              yield* reclaimStop(despatchNo, was.tripNo);
              yield* sql`
                UPDATE delivery_history
                SET replaced_at = now(), replaced_by = ${user.id}, replaced_reason = ${reason}
                WHERE id = ${was.historyId}
              `.pipe(Effect.orDie);
              yield* sql`
                INSERT INTO stop_deliveries (despatch_no, trip_no, outcome, receiver_name, note,
                                             latitude, longitude, captured_at, recorded_by,
                                             recorded_at, idempotency_key)
                SELECT despatch_no, trip_no, ${outcome}, ${receiverName}, ${note}, latitude,
                       longitude, captured_at, ${user.id}, recorded_at,
                       ${`change-${crypto.randomUUID()}`}
                FROM delivery_history WHERE id = ${was.historyId}
              `.pipe(Effect.orDie);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      /**
       * The delivery kept as history row `id` never arrived, says `by`: an attempt that stands,
       * with the same trip, place and times.
       */
      const attemptFrom = (id: number, reason: string, by: string) =>
        Effect.gen(function* () {
          const [made] = yield* sql`
            INSERT INTO delivery_history (despatch_no, trip_no, outcome, note, latitude, longitude,
                                          captured_at, recorded_by, recorded_at)
            SELECT despatch_no, trip_no, 'not_delivered', ${reason}, latitude, longitude,
                   captured_at, ${by}, recorded_at
            FROM delivery_history WHERE id = ${id}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          yield* sql`
            UPDATE trip_stops ts SET not_delivered_id = ${made!.id}
            FROM delivery_history h
            WHERE h.id = ${id} AND ts.despatch_no = h.despatch_no AND ts.trip_no = h.trip_no
          `;
        }).pipe(Effect.orDie);

      return DeliveryRecords.of({ seen, sign, fail, change });
    }),
  );
}
