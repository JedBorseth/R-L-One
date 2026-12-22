import {
  type AddPoPickupPayload,
  BoardStop,
  BoardStopLine,
  businessDate,
  CourierTrip,
  DELIVERY_BOARD_DAYS,
  DELIVERY_BOARD_OVERDUE_DAYS,
  type DeliveryBoard,
  type DeliveryBoardPayload,
  type DeliveryBoardTrip,
  DeliveryCard,
  DeliveryNote,
  InvalidState,
  type IsoDate,
  type MoveBoardStopPayload,
  type MoveDeliveryCardPayload,
  NotFound,
  type SaveCourierTripPayload,
  type SaveDeliveryNotePayload,
  type SaveQuickStopPayload,
  SCHEDULE_LIMIT,
  type SetDeliveryCardLabelsPayload,
  tripLabel,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { type Followed, followFilters } from "../shared/followFilters.ts";
import { type BoardPlace, CollectionTripService } from "./CollectionTripService.ts";
import { toCollectSql } from "./collectionSql.ts";
import { SCHEDULE_SELECT } from "./ScheduleRepo.ts";
import { TripService } from "./TripService.ts";

const decodeCards = Schema.decodeUnknownEffect(Schema.Array(DeliveryCard));
const decodeNotes = Schema.decodeUnknownEffect(Schema.Array(DeliveryNote));
const decodeStops = Schema.decodeUnknownEffect(Schema.Array(BoardStop));

/** One line of a supplier address `a` (`s` the supplier): street, town and post code. */
const supplierLine = (a: string) =>
  `concat_ws(', ', nullif(array_to_string(${a}.address_lines, ', '), ''), nullif(${a}.city, ''),
             nullif(${a}.postcode, ''))`;

/**
 * Stops that are not deliveries (docs/transport.md, "Board stops"), as the board shows them;
 * `lines` is filled in afterwards.
 */
const STOP_SELECT = `
  SELECT p.id AS "stopId", p.kind,
         CASE WHEN p.trip_no IS NOT NULL THEN 'day' ELSE p.lane END AS lane,
         CASE WHEN p.trip_no IS NOT NULL THEN tr.trip_date::text
              WHEN p.lane = 'day' THEN p.plan_date::text END AS "plannedOn",
         p.trip_no AS "tripNo", tr.status AS "tripStatus", p.seq, p.description,
         p.supplier_code AS "supplierCode", s.name AS "supplierName",
         CASE WHEN p.kind <> 'collect' THEN p.address
              WHEN sa.id IS NOT NULL THEN ${supplierLine("sa")}
              ELSE ${supplierLine("s")} END AS address,
         p.contact,
         CASE WHEN p.kind <> 'collect' THEN p.phone
              ELSE coalesce(nullif(sa.phone, ''), s.phone, '') END AS phone,
         p.notes, p.pallets,
         CASE WHEN p.kind <> 'collect'
                THEN CASE WHEN p.latitude IS NOT NULL
                            THEN json_build_object('lat', p.latitude::float8,
                                                   'lng', p.longitude::float8) END
              WHEN sa.id IS NOT NULL AND sa.latitude IS NOT NULL
                THEN json_build_object('lat', sa.latitude::float8, 'lng', sa.longitude::float8)
              WHEN sa.id IS NULL AND s.latitude IS NOT NULL
                THEN json_build_object('lat', s.latitude::float8, 'lng', s.longitude::float8)
         END AS location,
         '[]'::json AS lines, p.done_at AS "doneAt"
  FROM trip_pickups p
  LEFT JOIN trips tr ON tr.trip_no = p.trip_no
  LEFT JOIN suppliers s ON s.code = p.supplier_code
  LEFT JOIN supplier_addresses sa ON sa.id = p.supplier_address_id`;

/** The PO lines of PO pickups: on a trip its collections, else the lines waiting on it. */
const STOP_LINES_SELECT = (ids: string) => `
  SELECT x.pickup_id AS "stopId", l.id AS "poLineId", l.po_no AS "poNo", l.line_no AS "lineNo",
         po.type AS "poType", pt.part_no AS "partNo", l.description,
         ${toCollectSql(null)}::float8 AS "toCollectQty", l.unit_code AS "unitCode", x.collected
  FROM (SELECT pickup_id, purchase_order_line_id, seq, collected_qty IS NOT NULL AS collected
        FROM trip_collections WHERE pickup_id IN (${ids})
        UNION ALL
        SELECT pickup_id, purchase_order_line_id, seq, false
        FROM trip_pickup_lines WHERE pickup_id IN (${ids})) x
  JOIN purchase_order_lines l ON l.id = x.purchase_order_line_id
  JOIN purchase_orders po ON po.po_no = l.po_no
  LEFT JOIN parts pt ON pt.id = l.part_id
  ORDER BY x.seq, l.id`;

const StopLineRow = Schema.Struct({
  stopId: Schema.Int,
  ...BoardStopLine.fields,
});
const decodeStopLines = Schema.decodeUnknownEffect(Schema.Array(StopLineRow));

const decodeCourierTrips = Schema.decodeUnknownEffect(Schema.Array(CourierTrip));

/** A courier trip, numbered among its day's by when it was added. */
const COURIER_TRIP_SELECT = `
  SELECT ct.id AS "courierTripId", ct.trip_date::text AS "tripDate", ct.carrier,
         (SELECT count(*)::int FROM delivery_courier_trips o
          WHERE o.trip_date = ct.trip_date AND o.id <= ct.id) AS "dayNo"
  FROM delivery_courier_trips ct`;

const addDays = (iso: string, days: number): IsoDate => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10) as IsoDate;
};

/** The Monday of `iso`'s week. */
export const mondayOf = (iso: string): IsoDate => {
  const weekday = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return addDays(iso, weekday === 0 ? -6 : 1 - weekday);
};

/** The board's weekdays: Monday to Friday of `weekOf`'s week and the next. */
export const boardDays = (weekOf: string): ReadonlyArray<IsoDate> => {
  const monday = mondayOf(weekOf);
  return Array.from({ length: DELIVERY_BOARD_DAYS }, (_, i) => addDays(monday, i < 5 ? i : i + 2));
};

/** A card's own row: the line and its instalment (0 for none). */
const seqOf = (callOffSeq: number | null) => callOffSeq ?? 0;

/** The delivery board (docs/transport.md, "Delivery board"). */
export class DeliveryBoardService extends Context.Service<
  DeliveryBoardService,
  {
    readonly board: (input: DeliveryBoardPayload & Followed) => Effect.Effect<DeliveryBoard>;
    readonly move: (
      input: MoveDeliveryCardPayload,
      userId: string,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed>;
    readonly setLabels: (
      input: SetDeliveryCardLabelsPayload,
      userId: string,
    ) => Effect.Effect<void, NotFound>;
    readonly saveNote: (
      input: SaveDeliveryNotePayload,
      userId: string,
    ) => Effect.Effect<DeliveryNote, NotFound | ValidationFailed>;
    readonly deleteNote: (noteId: number) => Effect.Effect<void, NotFound>;
    readonly saveQuickStop: (
      input: SaveQuickStopPayload,
      userId: string,
    ) => Effect.Effect<BoardStop, NotFound | InvalidState | ValidationFailed>;
    readonly addPoPickup: (
      input: AddPoPickupPayload,
      userId: string,
    ) => Effect.Effect<ReadonlyArray<BoardStop>, NotFound | InvalidState | ValidationFailed>;
    readonly moveStop: (
      input: MoveBoardStopPayload,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed>;
    readonly deleteStop: (stopId: number) => Effect.Effect<void, NotFound | InvalidState>;
    readonly setStopDone: (
      stopId: number,
      done: boolean,
      userId: string,
    ) => Effect.Effect<void, NotFound | InvalidState>;
    readonly saveCourierTrip: (
      input: SaveCourierTripPayload,
      userId: string,
    ) => Effect.Effect<CourierTrip, NotFound | ValidationFailed>;
    readonly deleteCourierTrip: (courierTripId: number) => Effect.Effect<void, NotFound>;
  }
>()("rl-one/transport/DeliveryBoardService") {
  static readonly layer = Layer.effect(
    DeliveryBoardService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const trips = yield* TripService;
      const collections = yield* CollectionTripService;

      /** Stops matching `where`, each with its PO lines. */
      const stopsWhere = (where: Statement.Fragment) =>
        Effect.gen(function* () {
          const rows = yield* sql`
            ${sql.literal(STOP_SELECT)} WHERE ${where}
            ORDER BY tr.trip_date NULLS FIRST, p.trip_no NULLS FIRST, p.seq, p.created_at, p.id
          `.pipe(Effect.flatMap(decodeStops), Effect.orDie);
          const ids = rows.filter((r) => r.kind === "collect").map((r) => Number(r.stopId));
          if (ids.length === 0) return rows;
          const lines = yield* sql`${sql.literal(STOP_LINES_SELECT(ids.join(", ")))}`.pipe(
            Effect.flatMap(decodeStopLines),
            Effect.orDie,
          );
          return rows.map((r) => ({
            ...r,
            lines: lines.filter((l) => l.stopId === r.stopId).map(({ stopId: _s, ...l }) => l),
          }));
        });

      const board = Effect.fn("DeliveryBoardService.board")(function* (
        input: DeliveryBoardPayload & Followed,
      ) {
        const days = boardDays(input.weekOf);
        const first = days[0]!;
        const last = days[days.length - 1]!;
        const today = businessDate();
        const earliest = addDays(first, -DELIVERY_BOARD_OVERDUE_DAYS);
        const filters = followFilters(sql, input, {
          customer: 'b."customerCode"',
          order: 'b."orderNo"',
        });
        // Due by the last day, or put somewhere on the board, or on a trip.
        const cards = yield* sql`
          SELECT b.*,
                 CASE WHEN b."tripNo" IS NOT NULL THEN 'day'
                      ELSE coalesce(pl.lane, 'unscheduled') END AS lane,
                 CASE WHEN b."tripNo" IS NOT NULL THEN b."tripDate"
                      WHEN pl.lane = 'day' THEN pl.plan_date::text END AS "plannedOn",
                 CASE WHEN b."tripNo" IS NULL THEN pl.courier_trip_id END AS "courierTripId",
                 coalesce(pl.labels, '{}'::text[]) AS labels
          FROM (
            ${sql.literal(SCHEDULE_SELECT(`'${today}'::date`))}
              AND (d.due_on BETWEEN ${earliest}::date AND ${last}::date
                   OR tol.trip_no IS NOT NULL
                   OR EXISTS (SELECT 1 FROM delivery_board_places bp
                              WHERE bp.sales_order_line_id = sol.id
                                AND bp.call_off_seq = coalesce(d.seq, 0)
                                AND bp.lane <> 'unscheduled'))
            ) l
          ) b
          LEFT JOIN delivery_board_places pl
            ON pl.sales_order_line_id = b."salesOrderLineId"
           AND pl.call_off_seq = coalesce(b."callOffSeq", 0)
          WHERE ${sql.and(filters)}
          ORDER BY b."dueOn", b."customerCode", b."orderNo", b."lineNo", b."callOffSeq"
          LIMIT ${SCHEDULE_LIMIT}
        `.pipe(Effect.flatMap(decodeCards), Effect.orDie);

        const notes = yield* sql`
          SELECT id AS "noteId", lane, note_date::text AS "noteDate", body,
                 updated_at AS "updatedAt"
          FROM delivery_board_notes
          WHERE lane <> 'day' OR note_date BETWEEN ${first}::date AND ${last}::date
          ORDER BY note_date NULLS FIRST, created_at, id
        `.pipe(Effect.flatMap(decodeNotes), Effect.orDie);

        const courierTrips = yield* sql`
          ${sql.literal(COURIER_TRIP_SELECT)}
          WHERE ct.trip_date BETWEEN ${first}::date AND ${last}::date
          ORDER BY ct.trip_date, ct.id
        `.pipe(Effect.flatMap(decodeCourierTrips), Effect.orDie);

        const dayTrips = yield* trips.list({ from: first, to: last });
        const shown: ReadonlyArray<DeliveryBoardTrip> = [...dayTrips]
          .sort(
            (a, b) =>
              a.tripDate.localeCompare(b.tripDate) ||
              (a.departAt ?? "").localeCompare(b.departAt ?? "") ||
              a.tripNo - b.tripNo,
          )
          .map((t, i, all) => ({
            tripNo: t.tripNo,
            tripDate: t.tripDate,
            // Its place in its day: the day's trips come together, in this order.
            dayNo: i + 1 - all.findIndex((o) => o.tripDate === t.tripDate),
            status: t.status,
            truckCode: t.truckCode,
            truckName: t.truckName,
            driverCode: t.driverCode,
            driverName: t.driverName,
            departAt: t.departAt,
            stops: t.stops.length,
            spotsUsed: t.spotsUsed,
            spots: t.floorSpots * t.stackHigh,
          }));

        // Off a trip: on a day shown, or in a holding lane until done. On a trip: the trips shown.
        const stops = yield* stopsWhere(sql`
          (p.trip_no IS NULL
           AND ((p.lane = 'day' AND p.plan_date BETWEEN ${first}::date AND ${last}::date)
                OR (p.lane <> 'day' AND p.done_at IS NULL)))
          OR (tr.kind = 'delivery' AND tr.trip_date BETWEEN ${first}::date AND ${last}::date)
        `);

        return { days, trips: shown, courierTrips, cards, notes, stops };
      });

      /** The line, locked, with whether it has anything left to ship. */
      const lockLine = (salesOrderLineId: number) =>
        Effect.gen(function* () {
          const [line] = yield* sql<{
            orderNo: number;
            lineNo: number;
            open: boolean;
          }>`
            SELECT sol.order_no AS "orderNo", sol.line_no AS "lineNo",
                   (sol.status = 'open' AND sol.quantity > sol.despatched_qty) AS open
            FROM sales_order_lines sol
            WHERE sol.id = ${salesOrderLineId}
            FOR UPDATE
          `.pipe(Effect.orDie);
          if (!line)
            return yield* new NotFound({ entity: "Order line", key: String(salesOrderLineId) });
          return line;
        });

      const move = Effect.fn("DeliveryBoardService.move")(function* (
        input: MoveDeliveryCardPayload,
        userId: string,
      ) {
        if (input.lane === "day" && input.date === undefined)
          return yield* new ValidationFailed({ message: "Pick the day it goes" });
        const tripNo = input.lane === "day" ? (input.tripNo ?? null) : null;
        const courierTripId = input.lane === "day" ? (input.courierTripId ?? null) : null;
        if (input.lane !== "day" && (input.tripNo != null || input.courierTripId != null))
          return yield* new ValidationFailed({ message: "Only a day has trips" });
        if (tripNo !== null && courierTripId !== null)
          return yield* new ValidationFailed({
            message: "A delivery goes on our trip or a courier's, not both",
          });
        const date = input.lane === "day" ? input.date! : null;
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const line = yield* lockLine(input.salesOrderLineId);
              const name = `Order ${line.orderNo}/${line.lineNo}`;
              if (!line.open)
                return yield* new InvalidState({
                  entity: "Order line",
                  key: name,
                  message: `${name} has nothing left to ship`,
                });
              if (tripNo !== null) {
                const [trip] = yield* sql<{ tripDate: string; kind: string }>`
                  SELECT trip_date::text AS "tripDate", kind FROM trips WHERE trip_no = ${tripNo}
                `.pipe(Effect.orDie);
                if (trip?.kind !== "delivery")
                  return yield* new NotFound({ entity: "Trip", key: tripLabel(tripNo) });
                if (trip.tripDate !== date)
                  return yield* new ValidationFailed({
                    message: `${tripLabel(tripNo)} goes on another day`,
                  });
              }
              if (courierTripId !== null) {
                const [courier] = yield* sql<{ tripDate: string }>`
                  SELECT trip_date::text AS "tripDate" FROM delivery_courier_trips
                  WHERE id = ${courierTripId}
                `.pipe(Effect.orDie);
                if (!courier)
                  return yield* new NotFound({
                    entity: "Courier trip",
                    key: String(courierTripId),
                  });
                if (courier.tripDate !== date)
                  return yield* new ValidationFailed({
                    message: "That courier trip goes on another day",
                  });
              }
              // On the trip, or off whatever trip it was on (refused if that one has left).
              yield* trips.planLines({ tripNo, salesOrderLineIds: [input.salesOrderLineId] });
              yield* sql`
                INSERT INTO delivery_board_places
                  (sales_order_line_id, call_off_seq, lane, plan_date, courier_trip_id,
                   updated_by)
                VALUES (${input.salesOrderLineId}, ${seqOf(input.callOffSeq)}, ${input.lane},
                        ${date}, ${courierTripId}, ${userId})
                ON CONFLICT (sales_order_line_id, call_off_seq) DO UPDATE
                SET lane = excluded.lane, plan_date = excluded.plan_date,
                    courier_trip_id = excluded.courier_trip_id,
                    updated_by = excluded.updated_by, updated_at = now()
              `.pipe(Effect.orDie);
              yield* forgetBare(input.salesOrderLineId, input.callOffSeq);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      /** A place that says nothing (Unscheduled, no labels) is no place. */
      const forgetBare = (salesOrderLineId: number, callOffSeq: number | null) =>
        sql`
          DELETE FROM delivery_board_places
          WHERE sales_order_line_id = ${salesOrderLineId} AND call_off_seq = ${seqOf(callOffSeq)}
            AND lane = 'unscheduled' AND labels = '{}'
        `.pipe(Effect.orDie);

      const setLabels = Effect.fn("DeliveryBoardService.setLabels")(function* (
        input: SetDeliveryCardLabelsPayload,
        userId: string,
      ) {
        const labels = [...new Set(input.labels)];
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* lockLine(input.salesOrderLineId);
              yield* sql`
                INSERT INTO delivery_board_places
                  (sales_order_line_id, call_off_seq, lane, labels, updated_by)
                VALUES (${input.salesOrderLineId}, ${seqOf(input.callOffSeq)}, 'unscheduled',
                        ${labels}, ${userId})
                ON CONFLICT (sales_order_line_id, call_off_seq) DO UPDATE
                SET labels = excluded.labels, updated_by = excluded.updated_by,
                    updated_at = now()
              `.pipe(Effect.orDie);
              yield* forgetBare(input.salesOrderLineId, input.callOffSeq);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const NOTE_COLUMNS = sql.literal(
        `id AS "noteId", lane, note_date::text AS "noteDate", body, updated_at AS "updatedAt"`,
      );

      const saveNote = Effect.fn("DeliveryBoardService.saveNote")(function* (
        input: SaveDeliveryNotePayload,
        userId: string,
      ) {
        if (input.lane === "day" && input.date === undefined)
          return yield* new ValidationFailed({ message: "Pick the day the note goes on" });
        const date = input.lane === "day" ? input.date! : null;
        const rows =
          input.noteId === undefined
            ? yield* sql`
                INSERT INTO delivery_board_notes (lane, note_date, body, created_by)
                VALUES (${input.lane}, ${date}, ${input.body}, ${userId})
                RETURNING ${NOTE_COLUMNS}
              `.pipe(Effect.flatMap(decodeNotes), Effect.orDie)
            : yield* sql`
                UPDATE delivery_board_notes
                SET lane = ${input.lane}, note_date = ${date}, body = ${input.body},
                    updated_at = now()
                WHERE id = ${input.noteId}
                RETURNING ${NOTE_COLUMNS}
              `.pipe(Effect.flatMap(decodeNotes), Effect.orDie);
        const [note] = rows;
        if (!note)
          return yield* new NotFound({ entity: "Delivery note", key: String(input.noteId) });
        return note;
      });

      const deleteNote = Effect.fn("DeliveryBoardService.deleteNote")(function* (noteId: number) {
        const rows = yield* sql`
          DELETE FROM delivery_board_notes WHERE id = ${noteId} RETURNING id
        `.pipe(Effect.orDie);
        if (rows.length === 0)
          return yield* new NotFound({ entity: "Delivery note", key: String(noteId) });
      });

      /** Where a stop goes, checked as a delivery's is. */
      const placeOf = Effect.fn("DeliveryBoardService.placeOf")(function* (input: {
        readonly lane: BoardPlace["lane"];
        readonly date?: string;
        readonly tripNo?: number | null;
      }) {
        if (input.lane === "day" && input.date === undefined)
          return yield* new ValidationFailed({ message: "Pick the day it goes" });
        if (input.lane !== "day" && input.tripNo != null)
          return yield* new ValidationFailed({ message: "Only a day has trips" });
        return {
          lane: input.lane,
          date: input.lane === "day" ? input.date! : null,
          tripNo: input.lane === "day" ? (input.tripNo ?? null) : null,
        } satisfies BoardPlace;
      });

      /** The trip a stop goes on: a planned delivery trip of the stop's day. Locked. */
      const checkTrip = Effect.fn("DeliveryBoardService.checkTrip")(function* (
        tripNo: number,
        date: string | null,
      ) {
        const [trip] = yield* sql<{ tripDate: string; kind: string; status: string }>`
          SELECT trip_date::text AS "tripDate", kind, status FROM trips
          WHERE trip_no = ${tripNo} FOR UPDATE
        `.pipe(Effect.orDie);
        if (trip?.kind !== "delivery")
          return yield* new NotFound({ entity: "Trip", key: tripLabel(tripNo) });
        if (trip.tripDate !== date)
          return yield* new ValidationFailed({
            message: `${tripLabel(tripNo)} goes on another day`,
          });
        if (trip.status !== "planned")
          return yield* new InvalidState({
            entity: "Trip",
            key: tripLabel(tripNo),
            message: `${tripLabel(tripNo)} has left: put it back to planned to add to it`,
          });
      });

      /** The stop, locked: its kind and trip. */
      const lockStop = Effect.fn("DeliveryBoardService.lockStop")(function* (stopId: number) {
        const [row] = yield* sql<{
          kind: string;
          tripNo: number | null;
          tripStatus: string | null;
        }>`
          SELECT p.kind, p.trip_no AS "tripNo", tr.status AS "tripStatus"
          FROM trip_pickups p LEFT JOIN trips tr ON tr.trip_no = p.trip_no
          WHERE p.id = ${stopId}
          FOR UPDATE OF p
        `.pipe(Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "Stop", key: String(stopId) });
        return {
          kind: row.kind,
          tripNo: row.tripNo === null ? null : Number(row.tripNo),
          tripStatus: row.tripStatus,
        };
      });

      const leftState = (tripNo: number) =>
        new InvalidState({
          entity: "Trip",
          key: tripLabel(tripNo),
          message: `${tripLabel(tripNo)} has left: put it back to planned to change its stops`,
        });

      /** Put quick stop `stopId` (on `from`) at `place`. Inside the caller's transaction. */
      const placeQuick = Effect.fn("DeliveryBoardService.placeQuick")(function* (
        stopId: number,
        from: { readonly tripNo: number | null; readonly tripStatus: string | null },
        place: BoardPlace,
      ) {
        const to = place.tripNo;
        if (from.tripNo !== null && from.tripNo !== to) {
          if (from.tripStatus !== "planned") return yield* leftState(from.tripNo);
          yield* sql`
            UPDATE trip_pickups SET trip_no = NULL, seq = NULL WHERE id = ${stopId}
          `.pipe(Effect.orDie);
          yield* touchTrip(from.tripNo);
        }
        if (to !== null && from.tripNo !== to) {
          yield* checkTrip(to, place.date);
          // After the trip's last stop; the trip's page moves it among the drops.
          yield* sql`
            UPDATE trip_pickups p
            SET trip_no = ${to},
                seq = (SELECT coalesce(max(seq), 0) + 1
                       FROM (SELECT seq FROM trip_stops WHERE trip_no = ${to}
                             UNION ALL SELECT seq FROM trip_pickups WHERE trip_no = ${to}) o)
            WHERE p.id = ${stopId}
          `.pipe(Effect.orDie);
          yield* touchTrip(to);
        }
        yield* sql`
          UPDATE trip_pickups SET lane = ${place.lane}, plan_date = ${place.date}, updated_at = now()
          WHERE id = ${stopId}
        `.pipe(Effect.orDie);
      });

      const touchTrip = (tripNo: number) =>
        sql`UPDATE trips SET updated_at = now() WHERE trip_no = ${tripNo}`.pipe(Effect.orDie);

      const oneStop = (stopId: number) =>
        stopsWhere(sql`p.id = ${stopId}`).pipe(Effect.map((rows) => rows[0]!));

      const saveQuickStop = Effect.fn("DeliveryBoardService.saveQuickStop")(function* (
        input: SaveQuickStopPayload,
        userId: string,
      ) {
        const details = {
          kind: input.kind,
          description: input.description,
          address: input.address,
          ...(input.contact === undefined ? {} : { contact: input.contact }),
          ...(input.phone === undefined ? {} : { phone: input.phone }),
          ...(input.notes === undefined ? {} : { notes: input.notes }),
          ...(input.pallets === undefined ? {} : { pallets: input.pallets }),
          ...(input.location === undefined
            ? {}
            : {
                latitude: input.location?.lat ?? null,
                longitude: input.location?.lng ?? null,
              }),
        };
        const stopId = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              if (input.stopId !== undefined) {
                const stop = yield* lockStop(input.stopId);
                if (stop.kind === "collect")
                  return yield* new ValidationFailed({
                    message: "A PO pickup's lines change on its trip's page",
                  });
                yield* sql`
                  UPDATE trip_pickups SET ${sql.update(details)}, updated_at = now()
                  WHERE id = ${input.stopId}
                `.pipe(Effect.orDie);
                return input.stopId;
              }
              const place = yield* placeOf(input);
              // Made waiting in its lane (a trip's day), then put on the trip.
              const [row] = yield* sql<{ id: number }>`
                INSERT INTO trip_pickups ${sql.insert({
                  ...details,
                  lane: place.lane,
                  plan_date: place.date,
                  created_by: userId,
                })}
                RETURNING id
              `.pipe(Effect.orDie);
              const id = Number(row!.id);
              if (place.tripNo !== null)
                yield* placeQuick(id, { tripNo: null, tripStatus: null }, place);
              return id;
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* oneStop(stopId);
      });

      const addPoPickup = Effect.fn("DeliveryBoardService.addPoPickup")(function* (
        input: AddPoPickupPayload,
        userId: string,
      ) {
        const place = yield* placeOf(input);
        const ids = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              if (place.tripNo !== null) yield* checkTrip(place.tripNo, place.date);
              return yield* collections.addPoPickups(
                input.poLineIds,
                place,
                input.notes ?? "",
                userId,
              );
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* stopsWhere(sql`p.id IN ${sql.in([...ids])}`);
      });

      const moveStop = Effect.fn("DeliveryBoardService.moveStop")(function* (
        input: MoveBoardStopPayload,
      ) {
        const place = yield* placeOf(input);
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const stop = yield* lockStop(input.stopId);
              if (place.tripNo !== null && place.tripNo !== stop.tripNo)
                yield* checkTrip(place.tripNo, place.date);
              if (stop.kind === "collect") yield* collections.placePickup(input.stopId, place);
              else yield* placeQuick(input.stopId, stop, place);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const deleteStop = Effect.fn("DeliveryBoardService.deleteStop")(function* (stopId: number) {
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const stop = yield* lockStop(stopId);
              if (stop.kind === "collect") return yield* collections.deletePickup(stopId);
              if (stop.tripNo !== null) {
                if (stop.tripStatus !== "planned") return yield* leftState(stop.tripNo);
                yield* touchTrip(stop.tripNo);
              }
              yield* sql`DELETE FROM trip_pickups WHERE id = ${stopId}`.pipe(Effect.orDie);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const setStopDone = Effect.fn("DeliveryBoardService.setStopDone")(function* (
        stopId: number,
        done: boolean,
        userId: string,
      ) {
        const rows = yield* sql`
          UPDATE trip_pickups
          SET done_at = CASE WHEN ${done} THEN coalesce(done_at, now()) END,
              done_by = CASE WHEN ${done} THEN coalesce(done_by, ${userId}) END,
              updated_at = now()
          WHERE id = ${stopId} AND kind <> 'collect'
          RETURNING id
        `.pipe(Effect.orDie);
        if (rows.length > 0) return;
        const [other] = yield* sql`SELECT id FROM trip_pickups WHERE id = ${stopId}`.pipe(
          Effect.orDie,
        );
        if (!other) return yield* new NotFound({ entity: "Stop", key: String(stopId) });
        return yield* new InvalidState({
          entity: "Stop",
          key: String(stopId),
          message: "A PO pickup is done once its lines are collected",
        });
      });

      const courierTrip = (courierTripId: number) =>
        sql`
          ${sql.literal(COURIER_TRIP_SELECT)} WHERE ct.id = ${courierTripId}
        `.pipe(
          Effect.flatMap(decodeCourierTrips),
          Effect.orDie,
          Effect.flatMap(([trip]) =>
            trip
              ? Effect.succeed(trip)
              : Effect.fail(new NotFound({ entity: "Courier trip", key: String(courierTripId) })),
          ),
        );

      const saveCourierTrip = Effect.fn("DeliveryBoardService.saveCourierTrip")(function* (
        input: SaveCourierTripPayload,
        userId: string,
      ) {
        if (input.courierTripId === undefined) {
          if (input.date === undefined)
            return yield* new ValidationFailed({ message: "Pick the day the courier trip goes" });
          const [row] = yield* sql<{ id: number }>`
            INSERT INTO delivery_courier_trips (trip_date, carrier, created_by)
            VALUES (${input.date}::date, ${input.carrier ?? ""}, ${userId})
            RETURNING id
          `.pipe(Effect.orDie);
          return yield* courierTrip(row!.id);
        }
        const rows = yield* sql`
          UPDATE delivery_courier_trips
          SET carrier = ${input.carrier ?? ""}, updated_at = now()
          WHERE id = ${input.courierTripId}
          RETURNING id
        `.pipe(Effect.orDie);
        if (rows.length === 0)
          return yield* new NotFound({ entity: "Courier trip", key: String(input.courierTripId) });
        return yield* courierTrip(input.courierTripId);
      });

      const deleteCourierTrip = Effect.fn("DeliveryBoardService.deleteCourierTrip")(function* (
        courierTripId: number,
      ) {
        const rows = yield* sql`
          DELETE FROM delivery_courier_trips WHERE id = ${courierTripId} RETURNING id
        `.pipe(Effect.orDie);
        if (rows.length === 0)
          return yield* new NotFound({ entity: "Courier trip", key: String(courierTripId) });
      });

      return DeliveryBoardService.of({
        board,
        move,
        setLabels,
        saveNote,
        deleteNote,
        saveQuickStop,
        addPoPickup,
        moveStop,
        deleteStop,
        setStopDone,
        saveCourierTrip,
        deleteCourierTrip,
      });
    }),
  );
}
