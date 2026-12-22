import {
  type AddPoPickupPayload,
  BoardStop,
  BoardStopLine,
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
  type MoveBoardStopPayload,
  type MoveDeliveryCardPayload,
  NotFound,
  type OrderDeliveryLanePayload,
  type SaveCourierTripPayload,
  type SaveDeliveryNotePayload,
  type SaveDeliveryTagPayload,
  type SaveQuickStopPayload,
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
         p.trip_no AS "tripNo", tr.status AS "tripStatus", p.seq,
         CASE WHEN p.trip_no IS NULL THEN p.sort_order ELSE p.seq END AS position, p.description,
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
      userId: string,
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

        // Off a trip: on a day shown, or in a holding lane until done. On a trip: the trips shown.
        const stops = yield* stopsWhere(sql`
          (p.trip_no IS NULL
           AND ((p.lane = 'day' AND p.plan_date BETWEEN ${first}::date AND ${last}::date)
                OR (p.lane <> 'day' AND p.done_at IS NULL)))
          OR (tr.kind = 'delivery' AND tr.trip_date BETWEEN ${first}::date AND ${last}::date)
        `);

        const tagList = yield* tags();
        return { days, trips: shown, courierTrips, cards, notes, tags: tagList, stops };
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

      /**
       * The last place taken in a lane (a day's: on no trip), 0 for none: its deliveries' and
       * its stops' (docs/transport.md, "Board stops"), which share the lane's order.
       */
      const laneMax = (spot: Spot) =>
        sql<{ max: number }>`
          SELECT greatest(
            (SELECT coalesce(max(sort_order), 0) FROM delivery_board_places
             WHERE lane = ${spot.lane} AND plan_date IS NOT DISTINCT FROM ${spot.date}::date
               AND courier_trip_id IS NOT DISTINCT FROM ${spot.courierTripId}::int),
            (SELECT coalesce(max(sort_order), 0) FROM trip_pickups
             WHERE trip_no IS NULL AND lane = ${spot.lane}
               AND plan_date IS NOT DISTINCT FROM ${spot.date}::date
               AND ${spot.courierTripId}::int IS NULL)
          )::int AS max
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
       * Lays out a lane's cards in the order given, in the places they hold (`lanePositions`):
       * deliveries and stops that are not deliveries alike. On a trip that is the trip's order
       * of its lines, which the trip, its sheet and the trips board follow; a trip's stops keep
       * the trip's order of stops. Cards not in the spot are passed over.
       */
      const arrange = (spot: Spot, all: ReadonlyArray<DeliveryBoardItem>, userId: string) =>
        Effect.gen(function* () {
          const items = all.filter(
            (i): i is Extract<DeliveryBoardItem, { kind: "delivery" }> => i.kind === "delivery",
          );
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
          // The order given, each card once; `n` is its place in it.
          const seen = new Set<string>();
          const keys: Array<{ line: number; call: number; n: number }> = [];
          const stopKeys: Array<{ id: number; n: number }> = [];
          for (const [n, i] of all.entries()) {
            const key =
              i.kind === "stop" ? `s${i.stopId}` : `${i.salesOrderLineId}-${seqOf(i.callOffSeq)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (i.kind === "stop") stopKeys.push({ id: i.stopId, n });
            else keys.push({ line: i.salesOrderLineId, call: seqOf(i.callOffSeq), n });
          }
          // Each listed delivery's place now; unknown lines drop out.
          const rows: ReadonlyArray<{
            line: number;
            call: number;
            n: number;
            lane: string | null;
            planDate: string | null;
            courierTripId: number | null;
            sortOrder: number | null;
            onTrip: boolean;
          }> =
            keys.length === 0
              ? []
              : yield* sql<{
                  line: number;
                  call: number;
                  n: number;
                  lane: string | null;
                  planDate: string | null;
                  courierTripId: number | null;
                  sortOrder: number | null;
                  onTrip: boolean;
                }>`
                  SELECT k.line, k.call, k.n, pl.lane, pl.plan_date::text AS "planDate",
                         pl.courier_trip_id AS "courierTripId", pl.sort_order AS "sortOrder",
                         EXISTS (SELECT 1 FROM trip_order_lines tol
                                 WHERE tol.sales_order_line_id = k.line) AS "onTrip"
                  FROM unnest(${keys.map((k) => k.line)}::int[], ${keys.map((k) => k.call)}::int[],
                              ${keys.map((k) => k.n)}::int[]) AS k(line, call, n)
                  JOIN sales_order_lines sol ON sol.id = k.line
                  LEFT JOIN delivery_board_places pl
                    ON pl.sales_order_line_id = k.line AND pl.call_off_seq = k.call
                `.pipe(Effect.orDie);
          // Each listed stop's place now, locked; one on a trip or gone drops out.
          const stops: ReadonlyArray<{
            id: number;
            lane: string | null;
            planDate: string | null;
            sortOrder: number | null;
          }> =
            stopKeys.length === 0
              ? []
              : yield* sql<{
                  id: number;
                  lane: string | null;
                  planDate: string | null;
                  sortOrder: number | null;
                }>`
                  SELECT id, lane, plan_date::text AS "planDate", sort_order AS "sortOrder"
                  FROM trip_pickups
                  WHERE id IN ${sql.in(stopKeys.map((k) => k.id))} AND trip_no IS NULL
                  FOR UPDATE
                `.pipe(Effect.orDie);
          const inSpot = (
            lane: string | null,
            date: string | null,
            courierTripId: number | null,
          ) =>
            spot.lane === "unscheduled"
              ? (lane ?? "unscheduled") === "unscheduled"
              : lane === spot.lane && date === spot.date && courierTripId === spot.courierTripId;
          const stopAt = new Map(stopKeys.map((k) => [k.id, k.n]));
          const listed = [
            ...rows
              .filter((r) => !r.onTrip && inSpot(r.lane, r.planDate, r.courierTripId))
              .map((r) => ({ ...r, stopId: null as number | null })),
            ...stops
              .filter((r) => inSpot(r.lane, r.planDate, null))
              .map((r) => ({
                line: 0,
                call: 0,
                n: stopAt.get(Number(r.id))!,
                sortOrder: r.sortOrder,
                stopId: Number(r.id) as number | null,
              })),
          ].sort((a, b) => a.n - b.n);
          if (listed.length === 0) return;
          const next = lanePositions(
            listed.map((r) => r.sortOrder),
            yield* laneMax(spot),
          );
          const placed = listed.map((r, i) => ({ ...r, at: next[i]! }));
          const deliveries = placed.filter((r) => r.stopId === null);
          const stopsPlaced = placed.filter((r) => r.stopId !== null);
          if (deliveries.length > 0)
            yield* sql`
              INSERT INTO delivery_board_places
                (sales_order_line_id, call_off_seq, lane, plan_date, courier_trip_id, sort_order,
                 updated_by)
              SELECT v.line, v.call, ${spot.lane}, ${spot.date}::date, ${spot.courierTripId}::int,
                     v.n, ${userId}
              FROM unnest(${deliveries.map((r) => r.line)}::int[],
                          ${deliveries.map((r) => r.call)}::int[],
                          ${deliveries.map((r) => r.at)}::int[]) AS v(line, call, n)
              ON CONFLICT (sales_order_line_id, call_off_seq) DO UPDATE
              SET sort_order = excluded.sort_order, updated_by = excluded.updated_by,
                  updated_at = now()
            `.pipe(Effect.orDie);
          if (stopsPlaced.length > 0)
            yield* sql`
              UPDATE trip_pickups p SET sort_order = v.n, updated_at = now()
              FROM unnest(${stopsPlaced.map((r) => r.stopId!)}::int[],
                          ${stopsPlaced.map((r) => r.at)}::int[]) AS v(id, n)
              WHERE p.id = v.id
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

      /** A stop's spot on the board for the lane's order, null on a trip (its own order). */
      const stopSpot = (place: BoardPlace): Spot | null =>
        place.tripNo !== null
          ? null
          : { lane: place.lane, date: place.date, tripNo: null, courierTripId: null };

      /**
       * Stops that just came to `place`: last in its lane (Trello card 75), or, in Unscheduled,
       * among the cards nobody has ordered; on a trip they keep its order of stops. Inside the
       * caller's transaction.
       */
      const toLaneEnd = (stopIds: ReadonlyArray<number>, place: BoardPlace) =>
        Effect.gen(function* () {
          const spot = stopSpot(place);
          for (const id of stopIds) {
            yield* sql`UPDATE trip_pickups SET sort_order = NULL WHERE id = ${id}`.pipe(
              Effect.orDie,
            );
            if (spot === null || spot.lane === "unscheduled") continue;
            const at = (yield* laneMax(spot)) + 1;
            yield* sql`
              UPDATE trip_pickups SET sort_order = ${at} WHERE id = ${id} AND trip_no IS NULL
            `.pipe(Effect.orDie);
          }
        });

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
              else yield* toLaneEnd([id], place);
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
              const made = yield* collections.addPoPickups(
                input.poLineIds,
                place,
                input.notes ?? "",
                userId,
              );
              // A PO pickup already in the lane keeps its place; a new one goes last.
              const fresh = yield* sql<{ id: number }>`
                SELECT id FROM trip_pickups
                WHERE id IN ${sql.in([...made])} AND trip_no IS NULL AND sort_order IS NULL
                ORDER BY id
              `.pipe(Effect.orDie);
              yield* toLaneEnd(
                fresh.map((r) => Number(r.id)),
                place,
              );
              return made;
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* stopsWhere(sql`p.id IN ${sql.in([...ids])}`);
      });

      const moveStop = Effect.fn("DeliveryBoardService.moveStop")(function* (
        input: MoveBoardStopPayload,
        userId: string,
      ) {
        const place = yield* placeOf(input);
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const stop = yield* lockStop(input.stopId);
              if (place.tripNo !== null && place.tripNo !== stop.tripNo)
                yield* checkTrip(place.tripNo, place.date);
              const [before] = yield* sql<{ lane: string | null; planDate: string | null }>`
                SELECT lane, plan_date::text AS "planDate" FROM trip_pickups WHERE id = ${input.stopId}
              `.pipe(Effect.orDie);
              if (stop.kind === "collect") yield* collections.placePickup(input.stopId, place);
              else yield* placeQuick(input.stopId, stop, place);
              // A stop that stays in its lane keeps its place there; one that comes in goes last.
              const stays =
                stop.tripNo === place.tripNo &&
                (place.tripNo !== null ||
                  (before?.lane === place.lane && (before?.planDate ?? null) === place.date));
              if (!stays) yield* toLaneEnd([input.stopId], place);
              // Dropped among the lane's cards: where it was let go.
              const spot = stopSpot(place);
              if (input.order !== undefined && spot !== null)
                yield* arrange(spot, input.order, userId);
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
        order,
        setTags,
        setAppointment,
        tags,
        saveTag,
        deleteTag,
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
