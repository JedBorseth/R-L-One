import {
  businessDate,
  type ChangeDeliveryPayload,
  type CollectionTrip,
  CurrentUser,
  type Driver,
  type DriverDay,
  Forbidden,
  type GetDriverDayPayload,
  InvalidState,
  type MoveRestOfTripPayload,
  NotFound,
  type RecordDeliveryPayload,
  type RecordDeliveryWithoutTripPayload,
  type RecordNotDeliveredPayload,
  receiverNeeded,
  type Trip,
  tripLabel,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProofEmails } from "../despatch/ProofEmails.ts";
import { forgetOnError, keepBytes } from "../files/FileStorage.ts";
import { Mailer } from "../mail/Mailer.ts";
import { afterCommit } from "../shared/afterCommit.ts";
import { ON_OUR_TRUCK } from "../shared/ourTruck.ts";
import { CollectionTripService } from "./CollectionTripService.ts";
import { DeliveryRecords, receiptName } from "./DeliveryRecords.ts";
import { STOP_DONE } from "./stopDeliveries.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { TripService } from "./TripService.ts";

const decodeTripHeads = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      tripNo: Schema.Int,
      status: Schema.String,
      driverCode: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeNos = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ despatchNo: Schema.Int })),
);
const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ left: Schema.Int })));
const decodeProofNames = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ fileName: Schema.String })),
);

const decodeBols = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      status: Schema.String,
      onOurTruck: Schema.Boolean,
      tripNo: Schema.NullOr(Schema.Int),
      delivered: Schema.Boolean,
    }),
  ),
);
const decodeSizes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String, description: Schema.String })),
);

/** How far ahead of RL One's clock an office computer's may run, in ms. */
const CLOCK_SLACK = 5 * 60_000;

/**
 * When something recorded at the door happened, on RL One's clock: as long ago as the phone says
 * it was when it sent it. A phone's clock may be wrong, but it still counts the minutes a delivery
 * waited for a signal. An older page doesn't say when it sent it: the phone's word is taken.
 */
export const happenedAt = (
  { capturedAt, sentAt }: { readonly capturedAt: Date; readonly sentAt?: Date | undefined },
  now: Date = new Date(),
): Date =>
  sentAt === undefined
    ? capturedAt
    : new Date(now.getTime() - Math.max(0, sentAt.getTime() - capturedAt.getTime()));

const isJpeg = (data: Uint8Array) => data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;

/**
 * Driver mode (docs/transport.md, "Driver mode"). A driver (`deliveries.drive`) reaches the
 * trips they drive, found by their work email; despatch staff (`despatch.edit`) reach any.
 */
export class DriverService extends Context.Service<
  DriverService,
  {
    readonly day: (
      input: GetDriverDayPayload,
    ) => Effect.Effect<DriverDay, NotFound | Forbidden, CurrentUser>;
    readonly record: (
      input: RecordDeliveryPayload,
    ) => Effect.Effect<Trip, NotFound | InvalidState | ValidationFailed | Forbidden, CurrentUser>;
    /** The goods come back: the stop is done and the BOL is free for another trip. */
    /** What a truck that is out has left goes on another trip (`MoveRestOfTripPayload`). */
    readonly moveRest: (
      input: MoveRestOfTripPayload,
    ) => Effect.Effect<Trip, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly recordNotDelivered: (
      input: RecordNotDeliveredPayload,
    ) => Effect.Effect<Trip, NotFound | InvalidState | ValidationFailed | Forbidden, CurrentUser>;
    /** What became of a BOL that went on none of our trips, entered by despatch staff. */
    readonly recordWithoutTrip: (
      input: RecordDeliveryWithoutTripPayload,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** Despatch staff correct any delivery; a driver their own, soon after (`DeliveryRecords`). */
    readonly changeDelivery: (
      input: ChangeDeliveryPayload,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed | Forbidden, CurrentUser>;
    readonly markCalled: (
      tripNo: number,
      despatchNo: number,
      called: boolean,
    ) => Effect.Effect<Trip, NotFound | Forbidden, CurrentUser>;
    readonly confirmCollection: (
      tripNo: number,
      poLineId: number,
      collected: boolean,
      quantity?: number,
    ) => Effect.Effect<CollectionTrip, NotFound | Forbidden | ValidationFailed, CurrentUser>;
    /**
     * A quick stop made (or not after all). The first puts a planned trip on the road, the
     * last of the trip's stops brings it home; taking one back from a done trip puts it back
     * on the road.
     */
    readonly markQuickStopDone: (
      tripNo: number,
      pickupId: number,
      done: boolean,
    ) => Effect.Effect<Trip, NotFound | Forbidden, CurrentUser>;
  }
>()("rl-one/transport/DriverService") {
  static readonly layer = Layer.effect(
    DriverService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const trips = yield* TripService;
      const collections = yield* CollectionTripService;
      const setup = yield* TransportSetupRepo;
      const proofEmails = yield* ProofEmails;
      const records = yield* DeliveryRecords;

      /** The driver who signs in with the user's email, if any. */
      const ownDriver = Effect.fn("DriverService.ownDriver")(function* () {
        const user = yield* CurrentUser;
        const email = user.email.trim().toLowerCase();
        const drivers = yield* setup.listDrivers(true);
        return drivers.find((d) => d.email === email && d.active) ?? null;
      });

      /** Despatch staff may act for any driver; a driver only on their own trips. */
      const mayDrive = Effect.fn("DriverService.mayDrive")(function* (driverCode: string | null) {
        const user = yield* CurrentUser;
        if (user.can("despatch.edit")) return;
        if (user.can("deliveries.drive")) {
          const own = yield* ownDriver();
          if (own && own.code === driverCode) return;
        }
        return yield* new Forbidden({ permission: "deliveries.drive" });
      });

      const day = Effect.fn("DriverService.day")(function* (input: GetDriverDayPayload) {
        const user = yield* CurrentUser;
        if (!user.can("deliveries.drive") && !user.can("despatch.edit"))
          return yield* new Forbidden({ permission: "deliveries.drive" });
        const date = input.date ?? businessDate();
        let driver: Driver | null;
        if (input.driverCode !== undefined) {
          const found = (yield* setup.listDrivers(true)).find((d) => d.code === input.driverCode);
          if (!found) return yield* new NotFound({ entity: "Driver", key: input.driverCode });
          yield* mayDrive(found.code);
          driver = found;
        } else {
          driver = yield* ownDriver();
        }
        if (!driver) return { date, driver: null, trips: [], collectionTrips: [] };
        const collectionTrips = yield* collections.driverTrips(date, driver.code);
        const palletSizes = yield* sql`
          SELECT c.code, c.description
          FROM empty_pallet_sizes e
          JOIN parts p ON p.id = e.part_id AND p.active
          JOIN reference_codes c ON c.kind = 'pallet_type' AND c.code = e.pallet_type_code
          WHERE c.active
          ORDER BY c.sort_order, c.code
        `.pipe(Effect.flatMap(decodeSizes), Effect.orDie);
        return {
          date,
          now: new Date(),
          driver,
          palletSizes,
          // What is on the road comes before what has not left, whatever its day.
          trips: (yield* trips.driverTrips(date, driver.code)).toSorted(
            (a, b) => Number(b.status === "dispatched") - Number(a.status === "dispatched"),
          ),
          collectionTrips,
        };
      });

      const head = (tripNo: number, lock: boolean) =>
        sql`
          SELECT trip_no AS "tripNo", status, driver_code AS "driverCode"
          FROM trips WHERE trip_no = ${tripNo}
          ${lock ? sql`FOR UPDATE` : sql``}
        `.pipe(
          Effect.flatMap(decodeTripHeads),
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        );

      /** Whether the BOL is a stop on the trip, with the BOL locked while its record is written. */
      const onTrip = (tripNo: number, despatchNo: number) =>
        sql`
          SELECT d.despatch_no AS "despatchNo" FROM despatch_notes d
          JOIN trip_stops ts ON ts.despatch_no = d.despatch_no
          WHERE ts.trip_no = ${tripNo} AND d.despatch_no = ${despatchNo}
          FOR UPDATE OF d
        `.pipe(
          Effect.flatMap(decodeNos),
          Effect.orDie,
          Effect.map((rows) => rows.length > 0),
        );

      /** Why a BOL that is no stop of the trip can't be recorded on it: where it is now, if known. */
      const notOnTrip = Effect.fn("DriverService.notOnTrip")(function* (
        tripNo: number,
        despatchNo: number,
      ) {
        const [now] = yield* sql`
          SELECT trip_no AS "tripNo", '' AS status, NULL AS "driverCode" FROM trip_stops
          WHERE despatch_no = ${despatchNo} AND not_delivered_id IS NULL
        `.pipe(Effect.flatMap(decodeTripHeads), Effect.orDie);
        return yield* now
          ? new InvalidState({
              entity: "Despatch",
              key: String(despatchNo),
              message: `BOL ${despatchNo} is on ${tripLabel(now.tripNo)} now: record its delivery there`,
            })
          : new NotFound({ entity: "Trip stop", key: `${tripLabel(tripNo)} BOL ${despatchNo}` });
      });

      /**
       * A stop of the trip has its outcome. The first puts a trip on the road; the last brings it
       * home, once its collection stops are collected and its quick stops done too.
       */
      const stopDone = Effect.fn("DriverService.stopDone")(function* (tripNo: number) {
        const [count] = yield* sql`
          SELECT ((SELECT count(*) FROM trip_stops ts
                   WHERE ts.trip_no = ${tripNo} AND NOT ${sql.literal(STOP_DONE)})
                  + (SELECT count(*) FROM trip_collections tc
                     WHERE tc.trip_no = ${tripNo} AND tc.collected_qty IS NULL)
                  + (SELECT count(*) FROM trip_pickups qp
                     WHERE qp.trip_no = ${tripNo} AND qp.kind <> 'collect'
                       AND qp.done_at IS NULL))::int AS left
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
        const allDone = count?.left === 0;
        yield* sql`
          UPDATE trips
          SET status = CASE WHEN ${allDone} THEN 'done'
                            WHEN status = 'planned' THEN 'dispatched'
                            ELSE status END,
              dispatched_at = coalesce(dispatched_at, now()),
              done_at = CASE WHEN ${allDone} THEN coalesce(done_at, now()) ELSE done_at END,
              updated_at = now()
          WHERE trip_no = ${tripNo}
        `.pipe(Effect.orDie);
      });

      /**
       * The receipt becomes the proof of delivery, unless one was uploaded by hand (a signed BOL
       * scan beats a drawn receipt).
       */
      const keepProof = Effect.fn("DriverService.keepProof")(function* (
        despatchNo: number,
        receipt: Uint8Array,
        by: string,
      ) {
        const [proof] = yield* sql`
          SELECT file_name AS "fileName" FROM despatch_proofs WHERE despatch_no = ${despatchNo}
        `.pipe(Effect.flatMap(decodeProofNames), Effect.orDie);
        if (proof && proof.fileName !== receiptName(despatchNo)) return;
        const kept = yield* keepBytes("proofs", receipt);
        yield* sql`
          INSERT INTO despatch_proofs (despatch_no, file_name, content_type, size_bytes,
                                       content, storage_key, uploaded_by)
          VALUES (${despatchNo}, ${receiptName(despatchNo)}, 'image/jpeg', ${receipt.length},
                  ${kept.content}, ${kept.storage_key}, ${by})
          ON CONFLICT (despatch_no) DO UPDATE SET
            file_name = excluded.file_name, content_type = excluded.content_type,
            size_bytes = excluded.size_bytes, content = excluded.content,
            storage_key = excluded.storage_key,
            uploaded_by = excluded.uploaded_by, uploaded_at = now()
        `.pipe(Effect.orDie, forgetOnError(kept));
      });

      const record = Effect.fn("DriverService.record")(function* (input: RecordDeliveryPayload) {
        const user = yield* CurrentUser;
        const receiverName = input.receiverName.trim();
        const note = input.note.trim();
        if (receiverNeeded(input.outcome) && receiverName === "")
          return yield* new ValidationFailed({ message: "Enter who received the load" });
        if (input.outcome !== "delivered" && note === "")
          return yield* new ValidationFailed({ message: "Say what was wrong with the load" });
        if (!isJpeg(input.receipt))
          return yield* new ValidationFailed({ message: "The receipt is not a JPEG image" });
        const customerCopy = input.customerCopy;
        if (customerCopy !== undefined && !isJpeg(customerCopy))
          return yield* new ValidationFailed({
            message: "The customer's copy of the receipt is not a JPEG image",
          });

        // False for a delivery sent again from the phone's queue: it changes nothing.
        const recorded = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const trip = yield* head(input.tripNo, true);
              if (!trip)
                return yield* new NotFound({ entity: "Trip", key: tripLabel(input.tripNo) });
              yield* mayDrive(trip.driverCode);
              // A retry of a delivery already recorded changes nothing.
              if (yield* records.seen(input.idempotencyKey)) return false;
              if (!(yield* onTrip(input.tripNo, input.despatchNo)))
                return yield* notOnTrip(input.tripNo, input.despatchNo);

              yield* records.sign({
                despatchNo: input.despatchNo,
                tripNo: input.tripNo,
                outcome: input.outcome,
                receiverName,
                note,
                shortLines: input.shortLines,
                emptyPallets: input.emptyPallets,
                location: input.location,
                capturedAt: happenedAt(input),
                recordedBy: user.id,
                idempotencyKey: input.idempotencyKey,
              });

              yield* keepProof(input.despatchNo, input.receipt, user.id);

              // The customer's copy (signature, no photo) is what the customer may be emailed. A
              // delivery recorded again without one (from an older phone) leaves none, so an old
              // signature is never sent for a new delivery.
              if (customerCopy === undefined) {
                yield* sql`
                  DELETE FROM delivery_customer_copies WHERE despatch_no = ${input.despatchNo}
                `.pipe(Effect.orDie);
              } else {
                const copy = yield* keepBytes("proofs", customerCopy);
                yield* sql`
                  INSERT INTO delivery_customer_copies (despatch_no, size_bytes, content,
                                                        storage_key)
                  VALUES (${input.despatchNo}, ${customerCopy.length}, ${copy.content},
                          ${copy.storage_key})
                  ON CONFLICT (despatch_no) DO UPDATE SET
                    size_bytes = excluded.size_bytes, content = excluded.content,
                    storage_key = excluded.storage_key, created_at = now()
                `.pipe(Effect.orDie, forgetOnError(copy));
              }

              yield* stopDone(input.tripNo);
              return true;
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        // Once it is saved, and after the phone has its answer, the customer may be emailed
        // their copy (an all-good delivery to a customer switched on). A mail that fails never
        // undoes the delivery.
        if (recorded) {
          yield* afterCommit(
            proofEmails.afterDelivery({
              despatchNo: input.despatchNo,
              customerCopy,
              userId: user.id,
              mailer: yield* Mailer,
            }),
          );
        }
        return yield* trips.get(input.tripNo).pipe(Effect.orDie);
      });

      const recordNotDelivered = Effect.fn("DriverService.recordNotDelivered")(function* (
        input: RecordNotDeliveredPayload,
      ) {
        const user = yield* CurrentUser;
        const reason = input.reason.trim();
        if (reason === "")
          return yield* new ValidationFailed({ message: "Say why it was not delivered" });
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const trip = yield* head(input.tripNo, true);
              if (!trip)
                return yield* new NotFound({ entity: "Trip", key: tripLabel(input.tripNo) });
              yield* mayDrive(trip.driverCode);
              if (yield* records.seen(input.idempotencyKey)) return;
              if (!(yield* onTrip(input.tripNo, input.despatchNo)))
                return yield* notOnTrip(input.tripNo, input.despatchNo);
              yield* records.fail({
                despatchNo: input.despatchNo,
                tripNo: input.tripNo,
                reason,
                location: input.location,
                capturedAt: happenedAt(input),
                recordedBy: user.id,
                idempotencyKey: input.idempotencyKey,
              });
              yield* stopDone(input.tripNo);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* trips.get(input.tripNo).pipe(Effect.orDie);
      });

      const moveRest = Effect.fn("DriverService.moveRest")(function* (
        input: MoveRestOfTripPayload,
      ) {
        const user = yield* CurrentUser;
        const reason = input.reason.trim();
        if (reason === "")
          return yield* new ValidationFailed({ message: "Say why it can't finish the trip" });
        return yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const trip = yield* head(input.tripNo, true);
              const refuse = (message: string) =>
                new InvalidState({ entity: "Trip", key: tripLabel(input.tripNo), message });
              if (!trip)
                return yield* new NotFound({ entity: "Trip", key: tripLabel(input.tripNo) });
              if (trip.status !== "dispatched")
                return yield* refuse("Only a truck that is out has a load to move to another");
              const left = yield* sql`
                SELECT ts.despatch_no AS "despatchNo" FROM trip_stops ts
                WHERE ts.trip_no = ${input.tripNo} AND NOT ${sql.literal(STOP_DONE)}
                ORDER BY ts.seq
              `.pipe(Effect.flatMap(decodeNos), Effect.orDie);
              if (left.length === 0) return yield* refuse("Every delivery on it is recorded");
              const despatchNos = left.map((s) => s.despatchNo);
              const capturedAt = new Date();
              for (const despatchNo of despatchNos) {
                yield* onTrip(input.tripNo, despatchNo);
                yield* records.fail({
                  despatchNo,
                  tripNo: input.tripNo,
                  reason,
                  location: null,
                  capturedAt,
                  recordedBy: user.id,
                  idempotencyKey: null,
                });
              }
              yield* stopDone(input.tripNo);
              if ("tripNo" in input.to)
                return yield* trips.addStops({ tripNo: input.to.tripNo, despatchNos });
              // A truck that left on an earlier day breaks down today: another takes its load today.
              const { tripDate } = yield* trips.get(input.tripNo);
              const gone = tripDate < businessDate();
              return yield* trips.create({
                tripDate: gone ? businessDate() : tripDate,
                ...input.to,
                despatchNos,
              });
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const recordWithoutTrip = Effect.fn("DriverService.recordWithoutTrip")(
        function* (input: RecordDeliveryWithoutTripPayload) {
          const user = yield* CurrentUser;
          const { despatchNo, outcome, receipt, capturedAt } = input;
          const receiverName = input.receiverName.trim();
          const note = input.note.trim();
          const refuse = (message: string) =>
            new InvalidState({ entity: "Despatch", key: String(despatchNo), message });
          const [bol] = yield* sql`
            SELECT d.status, ${sql.literal(ON_OUR_TRUCK("d"))} AS "onOurTruck",
                   (SELECT ts.trip_no FROM trip_stops ts
                    WHERE ts.despatch_no = d.despatch_no AND ts.not_delivered_id IS NULL)
                     AS "tripNo",
                   EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = d.despatch_no)
                     AS delivered
            FROM despatch_notes d WHERE d.despatch_no = ${despatchNo}
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeBols), Effect.orDie);
          if (!bol) return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
          if (yield* records.seen(input.idempotencyKey)) return;
          if (bol.status !== "confirmed") return yield* refuse("The shipment is cancelled");
          if (bol.delivered)
            return yield* refuse(
              `A delivery is recorded for BOL ${despatchNo} already: change it instead`,
            );
          if (bol.tripNo !== null)
            return yield* refuse(
              `BOL ${despatchNo} is on ${tripLabel(bol.tripNo)}: record its delivery there`,
            );
          if (bol.onOurTruck)
            return yield* refuse(
              `BOL ${despatchNo} goes on our own truck: put it on a trip, or change how it goes`,
            );
          if (capturedAt.getTime() > Date.now() + CLOCK_SLACK)
            return yield* new ValidationFailed({ message: "The delivery can't be in the future" });
          if (outcome === "not_delivered") {
            if (note === "")
              return yield* new ValidationFailed({ message: "Say why it was not delivered" });
            yield* records.fail({
              despatchNo,
              tripNo: null,
              reason: note,
              location: null,
              capturedAt,
              recordedBy: user.id,
              idempotencyKey: input.idempotencyKey,
            });
            return;
          }
          if (receiverNeeded(outcome) && receiverName === "")
            return yield* new ValidationFailed({ message: "Enter who received the load" });
          if (outcome !== "delivered" && note === "")
            return yield* new ValidationFailed({ message: "Say what was wrong with the load" });
          if (receipt !== undefined && !isJpeg(receipt))
            return yield* new ValidationFailed({ message: "The receipt is not a JPEG image" });
          yield* records.sign({
            despatchNo,
            tripNo: null,
            outcome,
            receiverName,
            note,
            shortLines: input.shortLines,
            emptyPallets: input.emptyPallets,
            location: null,
            capturedAt,
            recordedBy: user.id,
            idempotencyKey: input.idempotencyKey,
          });
          if (receipt !== undefined) yield* keepProof(despatchNo, receipt, user.id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", (e) => Effect.die(e)),
      );

      const changeDelivery = (input: ChangeDeliveryPayload) =>
        records.change(input, (tripNo) =>
          head(tripNo, false).pipe(Effect.flatMap((trip) => mayDrive(trip?.driverCode ?? null))),
        );

      const markCalled = Effect.fn("DriverService.markCalled")(function* (
        tripNo: number,
        despatchNo: number,
        called: boolean,
      ) {
        const trip = yield* head(tripNo, false);
        if (!trip) return yield* new NotFound({ entity: "Trip", key: tripLabel(tripNo) });
        yield* mayDrive(trip.driverCode);
        return yield* trips.setCalled(tripNo, despatchNo, called);
      });

      const confirmCollection = Effect.fn("DriverService.confirmCollection")(function* (
        tripNo: number,
        poLineId: number,
        collected: boolean,
        quantity?: number,
      ) {
        const [trip] = yield* sql`
          SELECT trip_no AS "tripNo", status, driver_code AS "driverCode"
          FROM trips WHERE trip_no = ${tripNo}
        `.pipe(Effect.flatMap(decodeTripHeads), Effect.orDie);
        if (!trip) return yield* new NotFound({ entity: "Trip", key: tripLabel(tripNo) });
        yield* mayDrive(trip.driverCode);
        return yield* collections.confirm(tripNo, poLineId, collected, quantity);
      });

      const markQuickStopDone = Effect.fn("DriverService.markQuickStopDone")(function* (
        tripNo: number,
        pickupId: number,
        done: boolean,
      ) {
        const trip = yield* head(tripNo, false);
        if (!trip) return yield* new NotFound({ entity: "Trip", key: tripLabel(tripNo) });
        yield* mayDrive(trip.driverCode);
        const user = yield* CurrentUser;
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* head(tripNo, true);
              const rows = yield* sql`
                UPDATE trip_pickups
                SET done_at = CASE WHEN ${done} THEN coalesce(done_at, now()) END,
                    done_by = CASE WHEN ${done} THEN coalesce(done_by, ${user.id}) END,
                    updated_at = now()
                WHERE id = ${pickupId} AND trip_no = ${tripNo} AND kind <> 'collect'
                RETURNING id
              `.pipe(Effect.orDie);
              if (rows.length === 0)
                return yield* new NotFound({
                  entity: "Quick stop",
                  key: `${tripLabel(tripNo)} ${pickupId}`,
                });
              const [left] = yield* sql<{ n: number }>`
                SELECT ((SELECT count(*) FROM trip_collections
                         WHERE trip_no = ${tripNo} AND collected_qty IS NULL)
                        + (SELECT count(*) FROM trip_stops ts
                           WHERE ts.trip_no = ${tripNo} AND NOT ${sql.literal(STOP_DONE)})
                        + (SELECT count(*) FROM trip_pickups
                           WHERE trip_no = ${tripNo} AND kind <> 'collect'
                             AND done_at IS NULL))::int AS n
              `.pipe(Effect.orDie);
              const allDone = Number(left?.n ?? 0) === 0;
              yield* sql`
                UPDATE trips
                SET status = CASE WHEN ${allDone} THEN 'done' ELSE 'dispatched' END,
                    dispatched_at = coalesce(dispatched_at, now()),
                    done_at = CASE WHEN ${allDone} THEN coalesce(done_at, now()) END,
                    updated_at = now()
                WHERE trip_no = ${tripNo}
              `.pipe(Effect.orDie);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* trips.get(tripNo).pipe(Effect.orDie);
      });

      return DriverService.of({
        day,
        record,
        moveRest,
        recordNotDelivered,
        recordWithoutTrip,
        changeDelivery,
        markCalled,
        confirmCollection,
        markQuickStopDone,
      });
    }),
  );
}
