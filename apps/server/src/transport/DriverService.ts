import {
  businessDate,
  type ChangeDeliveryPayload,
  CurrentUser,
  type Driver,
  Forbidden,
  type GetDriverDayPayload,
  type MoveRestOfTripPayload,
  type RecordDeliveryPayload,
  type RecordDeliveryWithoutTripPayload,
  type RecordNotDeliveredPayload,
  tripLabel,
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
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { CollectionTripService } from "./CollectionTripService.ts";
import { checkRemarks, DeliveryRecords, receiptName } from "./DeliveryRecords.ts";
import { STOP_DONE } from "./stopDeliveries.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { TripService } from "./TripService.ts";
import { noTrip, settleTrip, tripState } from "./tripRows.ts";

const readNos = rowsOf({ despatchNo: Schema.Int });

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
export class DriverService extends Context.Service<DriverService>()(
  "rl-one/transport/DriverService",
  {
    make: Effect.gen(function* () {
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
        if (input.driverCode === undefined) driver = yield* ownDriver();
        else {
          driver =
            (yield* setup.listDrivers(true)).find((d) => d.code === input.driverCode) ?? null;
          if (!driver) return yield* notFound("Driver", input.driverCode);
          yield* mayDrive(driver.code);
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
        `.pipe(rowsOf({ code: Schema.String, description: Schema.String }));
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

      const head = (tripNo: number, lock = false) =>
        sql<{ status: string; driverCode: string | null }>`
          SELECT status, driver_code AS "driverCode" FROM trips WHERE trip_no = ${tripNo}
          ${lock ? sql`FOR UPDATE` : sql``}
        `.pipe(
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        );

      /** The trip is there, and the user may act on it. */
      const checkTrip = Effect.fn("DriverService.checkTrip")(function* (
        tripNo: number,
        lock = false,
      ) {
        const trip = yield* head(tripNo, lock);
        if (!trip) return yield* noTrip("delivery", tripNo);
        yield* mayDrive(trip.driverCode);
      });

      /** Whether the BOL is a stop on the trip, with the BOL locked while its record is written. */
      const onTrip = (tripNo: number, despatchNo: number) =>
        sql`
          SELECT d.despatch_no AS "despatchNo" FROM despatch_notes d
          JOIN trip_stops ts ON ts.despatch_no = d.despatch_no
          WHERE ts.trip_no = ${tripNo} AND d.despatch_no = ${despatchNo}
          FOR UPDATE OF d
        `.pipe(
          readNos,
          Effect.map((rows) => rows.length > 0),
        );

      /** Why a BOL that is no stop of the trip can't be recorded on it: where it is now, if known. */
      const notOnTrip = Effect.fn("DriverService.notOnTrip")(function* (
        tripNo: number,
        despatchNo: number,
      ) {
        const [now] = yield* sql<{ tripNo: number }>`
          SELECT trip_no AS "tripNo" FROM trip_stops
          WHERE despatch_no = ${despatchNo} AND not_delivered_id IS NULL
        `;
        return yield* now
          ? invalidState(
              "Despatch",
              despatchNo,
              `BOL ${despatchNo} is on ${tripLabel(now.tripNo)} now: record its delivery there`,
            )
          : notFound("Trip stop", `${tripLabel(tripNo)} BOL ${despatchNo}`);
      });

      /**
       * Locks the trip and its stop, to record what became of the BOL there; false when `key` was
       * recorded already: a retry from the phone's queue changes nothing.
       */
      const atStop = Effect.fn("DriverService.atStop")(function* (input: {
        readonly tripNo: number;
        readonly despatchNo: number;
        readonly idempotencyKey: string;
      }) {
        yield* checkTrip(input.tripNo, true);
        if (yield* records.seen(input.idempotencyKey)) return false;
        return (
          (yield* onTrip(input.tripNo, input.despatchNo)) ||
          (yield* notOnTrip(input.tripNo, input.despatchNo))
        );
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
        const [proof] = yield* sql<{ fileName: string }>`
          SELECT file_name AS "fileName" FROM despatch_proofs WHERE despatch_no = ${despatchNo}
        `;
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
        `.pipe(forgetOnError(kept));
      });

      const record = Effect.fn("DriverService.record")(function* (input: RecordDeliveryPayload) {
        const user = yield* CurrentUser;
        const receiverName = input.receiverName.trim();
        const note = input.note.trim();
        yield* checkRemarks(input.outcome, receiverName, note);
        if (!isJpeg(input.receipt)) return yield* invalid("The receipt is not a JPEG image");
        const customerCopy = input.customerCopy;
        if (customerCopy !== undefined && !isJpeg(customerCopy))
          return yield* invalid("The customer's copy of the receipt is not a JPEG image");

        const recorded = yield* Effect.gen(function* () {
          if (!(yield* atStop(input))) return false;
          yield* records.sign({
            ...input,
            receiverName,
            note,
            capturedAt: happenedAt(input),
            recordedBy: user.id,
          });
          yield* keepProof(input.despatchNo, input.receipt, user.id);

          // The customer's copy (signature, no photo) is what the customer may be emailed. A
          // delivery recorded again without one (from an older phone) leaves none, so an old
          // signature is never sent for a new delivery.
          if (customerCopy === undefined)
            yield* sql`
              DELETE FROM delivery_customer_copies WHERE despatch_no = ${input.despatchNo}
            `;
          else {
            const copy = yield* keepBytes("proofs", customerCopy);
            yield* sql`
                  INSERT INTO delivery_customer_copies (despatch_no, size_bytes, content,
                                                        storage_key)
                  VALUES (${input.despatchNo}, ${customerCopy.length}, ${copy.content},
                          ${copy.storage_key})
                  ON CONFLICT (despatch_no) DO UPDATE SET
                    size_bytes = excluded.size_bytes, content = excluded.content,
                    storage_key = excluded.storage_key, created_at = now()
                `.pipe(forgetOnError(copy));
          }

          yield* settleTrip(sql, input.tripNo, false);
          return true;
        }).pipe(atomic(sql));
        // Once it is saved, and after the phone has its answer, the customer may be emailed
        // their copy (an all-good delivery to a customer switched on). A mail that fails never
        // undoes the delivery.
        if (recorded)
          yield* afterCommit(
            proofEmails.afterDelivery({
              despatchNo: input.despatchNo,
              customerCopy,
              userId: user.id,
              mailer: yield* Mailer,
            }),
          );
        return yield* trips.get(input.tripNo).pipe(Effect.orDie);
      });

      const recordNotDelivered = Effect.fn("DriverService.recordNotDelivered")(function* (
        input: RecordNotDeliveredPayload,
      ) {
        const user = yield* CurrentUser;
        const reason = input.reason.trim();
        yield* checkRemarks("not_delivered", "", reason);
        yield* Effect.gen(function* () {
          if (!(yield* atStop(input))) return;
          yield* records.fail({
            ...input,
            reason,
            capturedAt: happenedAt(input),
            recordedBy: user.id,
          });
          yield* settleTrip(sql, input.tripNo, false);
        }).pipe(atomic(sql));
        return yield* trips.get(input.tripNo).pipe(Effect.orDie);
      });

      /** What a truck that is out has left goes on another trip (`MoveRestOfTripPayload`). */
      const moveRest = Effect.fn("DriverService.moveRest")(function* (
        input: MoveRestOfTripPayload,
      ) {
        const user = yield* CurrentUser;
        const reason = input.reason.trim();
        if (reason === "") return yield* invalid("Say why it can't finish the trip");
        return yield* Effect.gen(function* () {
          const trip = yield* head(input.tripNo, true);
          if (!trip) return yield* noTrip("delivery", input.tripNo);
          if (trip.status !== "dispatched")
            return yield* tripState(
              input.tripNo,
              "Only a truck that is out has a load to move to another",
            );
          const left = yield* sql`
                SELECT ts.despatch_no AS "despatchNo" FROM trip_stops ts
                WHERE ts.trip_no = ${input.tripNo} AND NOT ${sql.literal(STOP_DONE)}
                ORDER BY ts.seq
              `.pipe(readNos);
          if (left.length === 0)
            return yield* tripState(input.tripNo, "Every delivery on it is recorded");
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
          yield* settleTrip(sql, input.tripNo, false);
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
        }).pipe(atomic(sql));
      });

      /** What became of a BOL that went on none of our trips, entered by despatch staff. */
      const recordWithoutTrip = Effect.fn("DriverService.recordWithoutTrip")(function* (
        input: RecordDeliveryWithoutTripPayload,
      ) {
        const user = yield* CurrentUser;
        const { despatchNo, outcome, receipt, capturedAt } = input;
        const receiverName = input.receiverName.trim();
        const note = input.note.trim();
        const refuse = (message: string) => invalidState("Despatch", despatchNo, message);
        const bol = yield* sql`
            SELECT d.status, ${sql.literal(ON_OUR_TRUCK("d"))} AS "onOurTruck",
                   (SELECT ts.trip_no FROM trip_stops ts
                    WHERE ts.despatch_no = d.despatch_no AND ts.not_delivered_id IS NULL)
                     AS "tripNo",
                   EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = d.despatch_no)
                     AS delivered
            FROM despatch_notes d WHERE d.despatch_no = ${despatchNo}
            FOR UPDATE
          `.pipe(
          rowsOf({
            status: Schema.String,
            onOurTruck: Schema.Boolean,
            tripNo: Schema.NullOr(Schema.Int),
            delivered: Schema.Boolean,
          }),
          oneOr(notFound("Despatch", despatchNo)),
        );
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
          return yield* invalid("The delivery can't be in the future");
        yield* checkRemarks(outcome, receiverName, note);
        const record = { ...input, tripNo: null, note, location: null, recordedBy: user.id };
        if (outcome === "not_delivered") {
          yield* records.fail({ ...record, reason: note });
          return;
        }
        if (receipt !== undefined && !isJpeg(receipt))
          return yield* invalid("The receipt is not a JPEG image");
        yield* records.sign({ ...record, outcome, receiverName });
        if (receipt !== undefined) yield* keepProof(despatchNo, receipt, user.id);
      }, atomic(sql));

      /** Despatch staff correct any delivery; a driver their own, soon after (`DeliveryRecords`). */
      const changeDelivery = (input: ChangeDeliveryPayload) =>
        records.change(input, (tripNo) =>
          head(tripNo).pipe(Effect.flatMap((trip) => mayDrive(trip?.driverCode ?? null))),
        );

      const markCalled = Effect.fn("DriverService.markCalled")(function* (
        tripNo: number,
        despatchNo: number,
        called: boolean,
      ) {
        yield* checkTrip(tripNo);
        return yield* trips.setCalled(tripNo, despatchNo, called);
      });

      const confirmCollection = Effect.fn("DriverService.confirmCollection")(function* (
        tripNo: number,
        poLineId: number,
        collected: boolean,
        quantity?: number,
      ) {
        yield* checkTrip(tripNo);
        return yield* collections.confirm(tripNo, poLineId, collected, quantity);
      });

      /**
       * A quick stop made (or not after all). The first puts a planned trip on the road, the
       * last of the trip's stops brings it home; taking one back from a done trip puts it back
       * on the road.
       */
      const markQuickStopDone = Effect.fn("DriverService.markQuickStopDone")(function* (
        tripNo: number,
        pickupId: number,
        done: boolean,
      ) {
        yield* checkTrip(tripNo);
        const user = yield* CurrentUser;
        yield* Effect.gen(function* () {
          yield* head(tripNo, true);
          const rows = yield* sql`
                UPDATE trip_pickups
                SET done_at = CASE WHEN ${done} THEN coalesce(done_at, now()) END,
                    done_by = CASE WHEN ${done} THEN coalesce(done_by, ${user.id}) END,
                    updated_at = now()
                WHERE id = ${pickupId} AND trip_no = ${tripNo} AND kind <> 'collect'
                RETURNING id
              `;
          if (rows.length === 0)
            return yield* notFound("Quick stop", `${tripLabel(tripNo)} ${pickupId}`);
          yield* settleTrip(sql, tripNo, true);
        }).pipe(atomic(sql));
        return yield* trips.get(tripNo).pipe(Effect.orDie);
      });

      return {
        day,
        record,
        moveRest,
        recordNotDelivered,
        recordWithoutTrip,
        changeDelivery,
        markCalled,
        confirmCollection,
        markQuickStopDone,
      };
    }),
  },
) {
  static readonly layer = Layer.effect(DriverService, DriverService.make);
}
