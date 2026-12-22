import {
  businessDate,
  CourierTrip,
  DELIVERY_BOARD_DAYS,
  DELIVERY_BOARD_OVERDUE_DAYS,
  type DeliveryBoard,
  type DeliveryBoardItem,
  type DeliveryBoardPayload,
  type DeliveryBoardTrip,
  DeliveryCard,
  type DeliveryLane,
  DeliveryNote,
  DeliveryTag,
  InvalidState,
  type IsoDate,
  type MoveDeliveryCardPayload,
  NotFound,
  type OrderDeliveryLanePayload,
  type SaveCourierTripPayload,
  type SaveDeliveryNotePayload,
  type SaveDeliveryTagPayload,
  SCHEDULE_LIMIT,
  type SetDeliveryCardAppointmentPayload,
  type SetDeliveryCardTagsPayload,
  tripLabel,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { type Followed, followFilters } from "../shared/followFilters.ts";
import { SCHEDULE_SELECT } from "./ScheduleRepo.ts";
import { TripService } from "./TripService.ts";

const decodeCards = Schema.decodeUnknownEffect(Schema.Array(DeliveryCard));
const decodeNotes = Schema.decodeUnknownEffect(Schema.Array(DeliveryNote));
const decodeTags = Schema.decodeUnknownEffect(Schema.Array(DeliveryTag));

const TAG_COLUMNS = `id AS "tagId", name, colour, blind`;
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

/**
 * New places for a lane's listed cards, given the places they hold now in the order wanted
 * (Trello card 75): the same places, low first, and past the lane's last (`laneMax`) for those
 * with none; each above the one before. Cards left off the list keep theirs, so they stay where
 * they were among the listed ones.
 */
export const lanePositions = (
  current: ReadonlyArray<number | null>,
  laneMax: number,
): Array<number> => {
  let fresh = laneMax;
  const slots = current.map((p) => p ?? ++fresh).sort((a, b) => a - b);
  const out: Array<number> = [];
  for (const slot of slots) {
    const last = out[out.length - 1];
    out.push(last !== undefined && slot <= last ? last + 1 : slot);
  }
  return out;
};

/** A spot on the board, checked: its lane, its day (the day lane only) and trip. */
interface Spot {
  readonly lane: DeliveryLane;
  readonly date: string | null;
  readonly tripNo: number | null;
  /** A courier trip on the day: a lane of its own, ordered like the day's no-trip cards. */
  readonly courierTripId: number | null;
}

const spotOf = (input: {
  readonly lane: DeliveryLane;
  readonly date?: IsoDate;
  readonly tripNo?: number | null;
  readonly courierTripId?: number | null;
}): Effect.Effect<Spot, ValidationFailed> => {
  if (input.lane === "day" && input.date === undefined)
    return Effect.fail(new ValidationFailed({ message: "Pick the day it goes" }));
  if (input.lane !== "day" && (input.tripNo != null || input.courierTripId != null))
    return Effect.fail(new ValidationFailed({ message: "Only a day has trips" }));
  if (input.tripNo != null && input.courierTripId != null)
    return Effect.fail(
      new ValidationFailed({ message: "A delivery goes on our trip or a courier's, not both" }),
    );
  return input.lane === "day"
    ? Effect.succeed({
        lane: "day",
        date: input.date!,
        tripNo: input.tripNo ?? null,
        courierTripId: input.courierTripId ?? null,
      })
    : Effect.succeed({ lane: input.lane, date: null, tripNo: null, courierTripId: null });
};

/** The delivery board (docs/transport.md, "Delivery board"). */
export class DeliveryBoardService extends Context.Service<
  DeliveryBoardService,
  {
    readonly board: (input: DeliveryBoardPayload & Followed) => Effect.Effect<DeliveryBoard>;
    readonly move: (
      input: MoveDeliveryCardPayload,
      userId: string,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed>;
    readonly order: (
      input: OrderDeliveryLanePayload,
      userId: string,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed>;
    readonly setTags: (input: SetDeliveryCardTagsPayload) => Effect.Effect<void, NotFound>;
    readonly setAppointment: (
      input: SetDeliveryCardAppointmentPayload,
      userId: string,
    ) => Effect.Effect<void, NotFound | ValidationFailed>;
    readonly tags: () => Effect.Effect<ReadonlyArray<DeliveryTag>>;
    readonly saveTag: (
      input: SaveDeliveryTagPayload,
    ) => Effect.Effect<DeliveryTag, NotFound | ValidationFailed>;
    readonly deleteTag: (tagId: number) => Effect.Effect<void, NotFound>;
    readonly saveNote: (
      input: SaveDeliveryNotePayload,
      userId: string,
    ) => Effect.Effect<DeliveryNote, NotFound | ValidationFailed>;
    readonly deleteNote: (noteId: number) => Effect.Effect<void, NotFound>;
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

      const tags = () =>
        sql`
          SELECT ${sql.literal(TAG_COLUMNS)} FROM delivery_board_tags ORDER BY sort_order, id
        `.pipe(Effect.flatMap(decodeTags), Effect.orDie);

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
        // Due by the last day, or put somewhere on the board, or on a trip; with its tags,
        // appointment, and the open draft note (BOL) it is on.
        const cards = yield* sql`
          SELECT b.*,
                 CASE WHEN b."tripNo" IS NOT NULL THEN 'day'
                      ELSE coalesce(pl.lane, 'unscheduled') END AS lane,
                 CASE WHEN b."tripNo" IS NOT NULL THEN b."tripDate"
                      WHEN pl.lane = 'day' THEN pl.plan_date::text END AS "plannedOn",
                 coalesce((SELECT array_agg(ct.tag_id ORDER BY t.sort_order, t.id)
                           FROM delivery_board_card_tags ct
                           JOIN delivery_board_tags t ON t.id = ct.tag_id
                           WHERE ct.sales_order_line_id = b."salesOrderLineId"
                             AND ct.call_off_seq = coalesce(b."callOffSeq", 0)),
                          '{}'::int[]) AS "tagIds",
                 CASE WHEN ap.sales_order_line_id IS NULL THEN NULL
                      ELSE json_build_object('from', to_char(ap.starts_at, 'HH24:MI'),
                                             'to', to_char(ap.ends_at, 'HH24:MI'),
                                             'note', ap.note) END AS appointment,
                 o."deliveryWindow", o."deliveryAddressId", co.id AS "callOffId",
                 (b."callOffSeq" IS NULL AND EXISTS (
                    SELECT 1 FROM sales_order_call_offs sc
                    WHERE sc.sales_order_line_id = b."salesOrderLineId")) AS unscheduled,
                 dr.draft_no AS "bolDraftNo", dr.printed_at AS "bolPrintedAt",
                 dr.printed_by AS "bolPrintedBy", coalesce(dr.blind, false) AS "bolBlind",
                 CASE WHEN b."tripNo" IS NULL THEN pl.courier_trip_id END AS "courierTripId",
                 CASE WHEN b."tripNo" IS NOT NULL
                      THEN (SELECT tol.seq FROM trip_order_lines tol
                            WHERE tol.sales_order_line_id = b."salesOrderLineId")
                      ELSE pl.sort_order END AS position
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
          LEFT JOIN delivery_board_appointments ap
            ON ap.sales_order_line_id = b."salesOrderLineId"
           AND ap.call_off_seq = coalesce(b."callOffSeq", 0)
          CROSS JOIN LATERAL (
            SELECT so.delivery_address_id AS "deliveryAddressId",
                   c.delivery_window AS "deliveryWindow"
            FROM sales_orders so JOIN customers c ON c.code = so.customer_code
            WHERE so.order_no = b."orderNo"
          ) o
          LEFT JOIN sales_order_call_offs co
            ON co.sales_order_line_id = b."salesOrderLineId" AND co.seq = b."callOffSeq"
          LEFT JOIN LATERAL (
            SELECT dd.draft_no, dd.printed_at, u.name AS printed_by, dd.blind
            FROM draft_despatch_lines ddl
            JOIN draft_despatches dd ON dd.draft_no = ddl.draft_no AND dd.status = 'open'
            LEFT JOIN auth_user u ON u.id = dd.printed_by
            WHERE ddl.sales_order_line_id = b."salesOrderLineId"
              AND (NOT ddl.call_off_named OR ddl.call_off_id IS NOT DISTINCT FROM co.id)
            ORDER BY dd.draft_no
            LIMIT 1
          ) dr ON true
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

        const tagList = yield* tags();
        return { days, trips: shown, courierTrips, cards, notes, tags: tagList };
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

      /** The last place taken in a lane (a day's: on no trip), 0 for none. */
      const laneMax = (spot: Spot) =>
        sql<{ max: number }>`
          SELECT coalesce(max(sort_order), 0)::int AS max FROM delivery_board_places
          WHERE lane = ${spot.lane} AND plan_date IS NOT DISTINCT FROM ${spot.date}::date
            AND courier_trip_id IS NOT DISTINCT FROM ${spot.courierTripId}::int
        `.pipe(
          Effect.orDie,
          Effect.map(([row]) => row?.max ?? 0),
        );

      /** A delivery trip that can still change, locked. */
      const lockPlannedTrip = (tripNo: number) =>
        Effect.gen(function* () {
          const [trip] = yield* sql<{ tripDate: string; kind: string; status: string }>`
            SELECT trip_date::text AS "tripDate", kind, status FROM trips
            WHERE trip_no = ${tripNo}
            FOR UPDATE
          `.pipe(Effect.orDie);
          if (trip?.kind !== "delivery")
            return yield* new NotFound({ entity: "Trip", key: tripLabel(tripNo) });
          if (trip.status !== "planned")
            return yield* new InvalidState({
              entity: "Trip",
              key: tripLabel(tripNo),
              message: `${tripLabel(tripNo)} has left: put it back to planned to change it`,
            });
          return trip;
        });

      /**
       * Lays out a lane's cards in the order given, in the places they hold (`lanePositions`).
       * On a trip that is the trip's order of its lines, which the trip, its sheet and the
       * trips board follow. Cards not in the spot are passed over.
       */
      const arrange = (spot: Spot, items: ReadonlyArray<DeliveryBoardItem>, userId: string) =>
        Effect.gen(function* () {
          if (spot.tripNo !== null) {
            yield* lockPlannedTrip(spot.tripNo);
            const lineIds = [...new Set(items.map((i) => i.salesOrderLineId))];
            const rows = yield* sql<{ id: number; seq: number }>`
              SELECT sales_order_line_id AS id, seq FROM trip_order_lines
              WHERE trip_no = ${spot.tripNo}
            `.pipe(Effect.orDie);
            const seqs = new Map(rows.map((r) => [r.id, r.seq]));
            const listed = lineIds.filter((id) => seqs.has(id));
            if (listed.length === 0) return;
            const max = Math.max(...rows.map((r) => r.seq));
            const next = lanePositions(
              listed.map((id) => seqs.get(id)!),
              max,
            );
            yield* sql`
              UPDATE trip_order_lines t SET seq = v.seq
              FROM unnest(${listed}::int[], ${next}::int[]) AS v(id, seq)
              WHERE t.trip_no = ${spot.tripNo} AND t.sales_order_line_id = v.id
            `.pipe(Effect.orDie);
            yield* sql`UPDATE trips SET updated_at = now() WHERE trip_no = ${spot.tripNo}`.pipe(
              Effect.orDie,
            );
            return;
          }
          const seen = new Set<string>();
          const keys = items.filter((i) => {
            const key = `${i.salesOrderLineId}-${seqOf(i.callOffSeq)}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          if (keys.length === 0) return;
          const lines = keys.map((k) => k.salesOrderLineId);
          const calls = keys.map((k) => seqOf(k.callOffSeq));
          // Each listed card's place now, in the order given; unknown lines drop out.
          const rows = yield* sql<{
            line: number;
            call: number;
            lane: string | null;
            planDate: string | null;
            courierTripId: number | null;
            sortOrder: number | null;
            onTrip: boolean;
          }>`
            SELECT k.line, k.call, pl.lane, pl.plan_date::text AS "planDate",
                   pl.courier_trip_id AS "courierTripId", pl.sort_order AS "sortOrder",
                   EXISTS (SELECT 1 FROM trip_order_lines tol
                           WHERE tol.sales_order_line_id = k.line) AS "onTrip"
            FROM unnest(${lines}::int[], ${calls}::int[]) WITH ORDINALITY AS k(line, call, n)
            JOIN sales_order_lines sol ON sol.id = k.line
            LEFT JOIN delivery_board_places pl
              ON pl.sales_order_line_id = k.line AND pl.call_off_seq = k.call
            ORDER BY k.n
          `.pipe(Effect.orDie);
          const listed = rows.filter(
            (r) =>
              !r.onTrip &&
              (spot.lane === "unscheduled"
                ? (r.lane ?? "unscheduled") === "unscheduled"
                : r.lane === spot.lane &&
                  r.planDate === spot.date &&
                  r.courierTripId === spot.courierTripId),
          );
          if (listed.length === 0) return;
          const next = lanePositions(
            listed.map((r) => r.sortOrder),
            yield* laneMax(spot),
          );
          yield* sql`
            INSERT INTO delivery_board_places
              (sales_order_line_id, call_off_seq, lane, plan_date, courier_trip_id, sort_order,
               updated_by)
            SELECT v.line, v.call, ${spot.lane}, ${spot.date}::date, ${spot.courierTripId}::int,
                   v.n, ${userId}
            FROM unnest(${listed.map((r) => r.line)}::int[], ${listed.map((r) => r.call)}::int[],
                        ${next}::int[]) AS v(line, call, n)
            ON CONFLICT (sales_order_line_id, call_off_seq) DO UPDATE
            SET sort_order = excluded.sort_order, updated_by = excluded.updated_by,
                updated_at = now()
          `.pipe(Effect.orDie);
        });

      const move = Effect.fn("DeliveryBoardService.move")(function* (
        input: MoveDeliveryCardPayload,
        userId: string,
      ) {
        const spot = yield* spotOf(input);
        const { tripNo, courierTripId, date } = spot;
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
              // Where it was: a card that stays in its spot keeps its place in the lane.
              const [before] = yield* sql<{
                lane: string | null;
                planDate: string | null;
                courierTripId: number | null;
                sortOrder: number | null;
                tripNo: number | null;
              }>`
                SELECT pl.lane, pl.plan_date::text AS "planDate",
                       pl.courier_trip_id AS "courierTripId", pl.sort_order AS "sortOrder",
                       (SELECT tol.trip_no FROM trip_order_lines tol
                        WHERE tol.sales_order_line_id = ${input.salesOrderLineId}) AS "tripNo"
                FROM (SELECT 1) one
                LEFT JOIN delivery_board_places pl
                  ON pl.sales_order_line_id = ${input.salesOrderLineId}
                 AND pl.call_off_seq = ${seqOf(input.callOffSeq)}
              `.pipe(Effect.orDie);
              const stays =
                (before?.tripNo ?? null) === tripNo &&
                (tripNo !== null ||
                  ((before?.lane ?? "unscheduled") === spot.lane &&
                    (before?.planDate ?? null) === date &&
                    (before?.courierTripId ?? null) === courierTripId));
              // Last in its new lane; in Unscheduled, among the cards nobody has ordered.
              const sortOrder = stays
                ? (before?.sortOrder ?? null)
                : tripNo !== null || spot.lane === "unscheduled"
                  ? null
                  : (yield* laneMax(spot)) + 1;
              // On the trip, or off whatever trip it was on (refused if that one has left).
              yield* trips.planLines({ tripNo, salesOrderLineIds: [input.salesOrderLineId] });
              yield* sql`
                INSERT INTO delivery_board_places
                  (sales_order_line_id, call_off_seq, lane, plan_date, courier_trip_id,
                   sort_order, updated_by)
                VALUES (${input.salesOrderLineId}, ${seqOf(input.callOffSeq)}, ${spot.lane},
                        ${date}, ${courierTripId}, ${sortOrder}, ${userId})
                ON CONFLICT (sales_order_line_id, call_off_seq) DO UPDATE
                SET lane = excluded.lane, plan_date = excluded.plan_date,
                    courier_trip_id = excluded.courier_trip_id,
                    sort_order = excluded.sort_order,
                    updated_by = excluded.updated_by, updated_at = now()
              `.pipe(Effect.orDie);
              // Dropped among the lane's cards: where it was let go.
              if (input.order !== undefined) yield* arrange(spot, input.order, userId);
              yield* forgetBare(input.salesOrderLineId, input.callOffSeq);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const order = Effect.fn("DeliveryBoardService.order")(function* (
        input: OrderDeliveryLanePayload,
        userId: string,
      ) {
        const spot = yield* spotOf(input);
        yield* sql
          .withTransaction(arrange(spot, input.items, userId))
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      /** A place that says nothing (Unscheduled, in no order) is no place. */
      const forgetBare = (salesOrderLineId: number, callOffSeq: number | null) =>
        sql`
          DELETE FROM delivery_board_places
          WHERE sales_order_line_id = ${salesOrderLineId} AND call_off_seq = ${seqOf(callOffSeq)}
            AND lane = 'unscheduled' AND sort_order IS NULL
        `.pipe(Effect.orDie);

      const setTags = Effect.fn("DeliveryBoardService.setTags")(function* (
        input: SetDeliveryCardTagsPayload,
      ) {
        const tagIds = [...new Set(input.tagIds)];
        const seq = seqOf(input.callOffSeq);
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* lockLine(input.salesOrderLineId);
              if (tagIds.length > 0) {
                const found = yield* sql<{ id: number }>`
                  SELECT id FROM delivery_board_tags WHERE id IN ${sql.in(tagIds)}
                `.pipe(Effect.orDie);
                const missing = tagIds.find((id) => !found.some((t) => t.id === id));
                if (missing !== undefined)
                  return yield* new NotFound({ entity: "Tag", key: String(missing) });
              }
              yield* sql`
                DELETE FROM delivery_board_card_tags
                WHERE sales_order_line_id = ${input.salesOrderLineId} AND call_off_seq = ${seq}
              `.pipe(Effect.orDie);
              for (const tagId of tagIds) {
                yield* sql`
                  INSERT INTO delivery_board_card_tags (sales_order_line_id, call_off_seq, tag_id)
                  VALUES (${input.salesOrderLineId}, ${seq}, ${tagId})
                `.pipe(Effect.orDie);
              }
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const setAppointment = Effect.fn("DeliveryBoardService.setAppointment")(function* (
        input: SetDeliveryCardAppointmentPayload,
        userId: string,
      ) {
        const appointment = input.appointment;
        if (appointment !== null) {
          if (appointment.to !== null && appointment.from === null)
            return yield* new ValidationFailed({ message: "Give the time the window starts" });
          if (
            appointment.to !== null &&
            appointment.from !== null &&
            appointment.to <= appointment.from
          )
            return yield* new ValidationFailed({
              message: "The window must end after it starts",
            });
        }
        const seq = seqOf(input.callOffSeq);
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* lockLine(input.salesOrderLineId);
              if (appointment === null) {
                yield* sql`
                  DELETE FROM delivery_board_appointments
                  WHERE sales_order_line_id = ${input.salesOrderLineId} AND call_off_seq = ${seq}
                `.pipe(Effect.orDie);
                return;
              }
              yield* sql`
                INSERT INTO delivery_board_appointments
                  (sales_order_line_id, call_off_seq, starts_at, ends_at, note, updated_by)
                VALUES (${input.salesOrderLineId}, ${seq}, ${appointment.from}::time,
                        ${appointment.to}::time, ${appointment.note}, ${userId})
                ON CONFLICT (sales_order_line_id, call_off_seq) DO UPDATE
                SET starts_at = excluded.starts_at, ends_at = excluded.ends_at,
                    note = excluded.note, updated_by = excluded.updated_by, updated_at = now()
              `.pipe(Effect.orDie);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const saveTag = Effect.fn("DeliveryBoardService.saveTag")(function* (
        input: SaveDeliveryTagPayload,
      ) {
        const [clash] = yield* sql<{ id: number }>`
          SELECT id FROM delivery_board_tags
          WHERE lower(btrim(name)) = lower(${input.name})
            AND id IS DISTINCT FROM ${input.tagId ?? null}::int
        `.pipe(Effect.orDie);
        if (clash)
          return yield* new ValidationFailed({ message: `There is already a tag "${input.name}"` });
        const rows =
          input.tagId === undefined
            ? yield* sql`
                INSERT INTO delivery_board_tags (name, colour, blind, sort_order)
                VALUES (${input.name}, ${input.colour}, ${input.blind ?? false},
                        (SELECT coalesce(max(sort_order), 0) + 1 FROM delivery_board_tags))
                RETURNING ${sql.literal(TAG_COLUMNS)}
              `.pipe(Effect.flatMap(decodeTags), Effect.orDie)
            : yield* sql`
                UPDATE delivery_board_tags
                SET name = ${input.name}, colour = ${input.colour},
                    blind = coalesce(${input.blind ?? null}::boolean, blind), updated_at = now()
                WHERE id = ${input.tagId}
                RETURNING ${sql.literal(TAG_COLUMNS)}
              `.pipe(Effect.flatMap(decodeTags), Effect.orDie);
        const [tag] = rows;
        if (!tag) return yield* new NotFound({ entity: "Tag", key: String(input.tagId) });
        return tag;
      });

      const deleteTag = Effect.fn("DeliveryBoardService.deleteTag")(function* (tagId: number) {
        const rows = yield* sql`
          DELETE FROM delivery_board_tags WHERE id = ${tagId} RETURNING id
        `.pipe(Effect.orDie);
        if (rows.length === 0) return yield* new NotFound({ entity: "Tag", key: String(tagId) });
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
        order,
        setTags,
        setAppointment,
        tags,
        saveTag,
        deleteTag,
        saveNote,
        deleteNote,
        saveCourierTrip,
        deleteCourierTrip,
      });
    }),
  );
}
