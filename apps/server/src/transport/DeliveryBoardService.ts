import {
  type AddPoPickupPayload,
  BoardStop,
  BoardStopLine,
  businessDate,
  CameBackBol,
  CourierTrip,
  DELIVERY_BOARD_DAYS,
  DELIVERY_BOARD_OVERDUE_DAYS,
  type DeliveryBoardItem,
  type DeliveryBoardPayload,
  type DeliveryBoardTrip,
  DeliveryCard,
  type DeliveryLane,
  DeliveryNote,
  DeliveryTag,
  type IsoDate,
  type MoveBoardStopPayload,
  type MoveDeliveryCardPayload,
  type MoveDeliveryNotePayload,
  OffTripBol,
  type OrderDeliveryLanePayload,
  RouteStop,
  type SaveCourierTripPayload,
  type SaveDeliveryNotePayload,
  type SaveDeliveryTagPayload,
  type SaveQuickStopPayload,
  SCHEDULE_LIMIT,
  type SetDeliveryCardAppointmentPayload,
  type SetDeliveryCardTagsPayload,
  tripLabel,
  tripRoute,
  tripWarnings,
  type ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { type Followed, followFilters } from "../shared/followFilters.ts";
import { onlyGiven } from "../shared/given.ts";
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { ON_OUR_TRUCK } from "../shared/ourTruck.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import {
  type BoardPlace,
  CollectionTripService,
  PICKUP_LOCATION,
} from "./CollectionTripService.ts";
import { toCollectSql } from "./collectionSql.ts";
import { leftBefore } from "./earlierDays.ts";
import { SHIP_TO_LOCATION } from "./planningSql.ts";
import { SCHEDULE_SELECT } from "./ScheduleRepo.ts";
import { cameBackSql, offTripSql, signedAtSql } from "./stopDeliveries.ts";
import { TripService } from "./TripService.ts";
import { nextSeq, notingTripOrder } from "./tripOrder.ts";
import { lockTrip, noTrip, touchTrip, tripState } from "./tripRows.ts";

const readNotes = rowsAs(DeliveryNote);

/** A note as the board shows it (Trello card 81). */
const NOTE_COLUMNS = `id AS "noteId", lane, note_date::text AS "noteDate", trip_no AS "tripNo",
  courier_trip_id AS "courierTripId", sort_order AS position, colour, body,
  updated_at AS "updatedAt"`;

/** The address of row `a` on one line. */
const addressLine = (a: string) =>
  `concat_ws(', ', nullif(array_to_string(${a}.address_lines, ', '), ''),
             nullif(concat_ws(' ', nullif(${a}.city, ''), nullif(${a}.region, ''),
                              nullif(${a}.postcode, '')), ''),
             CASE WHEN ${a}.country <> 'CA' THEN nullif(${a}.country, '') END)`;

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
         ${PICKUP_LOCATION} AS location,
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

const readTags = rowsAs(DeliveryTag);
const TAG_COLUMNS = `id AS "tagId", name, colour, blind, delivery_window AS "deliveryWindow"`;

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
interface Spot extends BoardPlace {
  /** A courier trip on the day: a lane of its own, ordered like the day's no-trip cards. */
  readonly courierTripId: number | null;
}

interface SpotInput {
  readonly lane: DeliveryLane;
  readonly date?: IsoDate;
  readonly tripNo?: number | null;
  readonly courierTripId?: number | null;
}

const spotOf = (input: SpotInput): Effect.Effect<Spot, ValidationFailed> => {
  const { lane, tripNo = null, courierTripId = null } = input;
  const date = (lane === "day" && input.date) || null;
  if (lane === "day" && date === null) return Effect.fail(invalid("Pick the day it goes"));
  if (lane !== "day" && (tripNo !== null || courierTripId !== null))
    return Effect.fail(invalid("Only a day has trips"));
  if (tripNo !== null && courierTripId !== null)
    return Effect.fail(invalid("A delivery goes on our trip or a courier's, not both"));
  return Effect.succeed({ lane, date, tripNo, courierTripId });
};

/** Where a card, stop or note off our trips is now: with no row of its own, Unscheduled. */
interface Place {
  readonly lane: string | null;
  readonly date: string | null;
  readonly courierTripId: number | null;
}

const isIn = (spot: Spot, at: Place | undefined) =>
  (at?.lane ?? "unscheduled") === spot.lane &&
  (at?.date ?? null) === spot.date &&
  (at?.courierTripId ?? null) === spot.courierTripId;

/** A card of a lane's order; `call` is a delivery's instalment (`seqOf`). */
interface Card {
  readonly kind: DeliveryBoardItem["kind"];
  readonly id: number;
  readonly call: number;
}

const cardOf = (i: DeliveryBoardItem): Card =>
  i.kind === "delivery"
    ? { kind: i.kind, id: i.salesOrderLineId, call: seqOf(i.callOffSeq) }
    : { kind: i.kind, id: i.kind === "stop" ? i.stopId : i.noteId, call: 0 };

const keyOf = (c: Card) => `${c.kind} ${c.id} ${c.call}`;

/** A card and the place it holds in its lane; null for none yet. */
type Placed = Card & { readonly at: number | null };

const hasLeft = (tripNo: number, doing: string) =>
  tripState(tripNo, `${tripLabel(tripNo)} has left: put it back to planned to ${doing}`);

/** The delivery board (docs/transport.md, "Delivery board"). */
export class DeliveryBoardService extends Context.Service<DeliveryBoardService>()(
  "rl-one/transport/DeliveryBoardService",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const trips = yield* TripService;
      const collections = yield* CollectionTripService;

      /** Stops matching `where`, each with its PO lines. */
      const stopsWhere = (where: Statement.Fragment) =>
        Effect.gen(function* () {
          const rows = yield* sql`
            ${sql.literal(STOP_SELECT)} WHERE ${where}
            ORDER BY tr.trip_date NULLS FIRST, p.trip_no NULLS FIRST, p.seq, p.created_at, p.id
          `.pipe(rowsAs(BoardStop));
          const ids = rows.filter((r) => r.kind === "collect").map((r) => r.stopId);
          if (ids.length === 0) return rows;
          const lines = yield* sql`${sql.literal(STOP_LINES_SELECT(ids.join(", ")))}`.pipe(
            rowsOf({ stopId: Schema.Int, ...BoardStopLine.fields }),
          );
          return rows.map((r) => ({
            ...r,
            lines: lines.filter((l) => l.stopId === r.stopId).map(({ stopId: _s, ...l }) => l),
          }));
        });

      const tags = sql`
          SELECT ${sql.literal(TAG_COLUMNS)} FROM delivery_board_tags ORDER BY sort_order, id
        `.pipe(readTags);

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
                 o."deliveryWindow", o."deliveryAddressId", o."specialInstructions",
                 o."alwaysBlind", o."orderLineIndex", o."orderLineCount", co.id AS "callOffId",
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
            SELECT ${sql.literal(LINE_SHIP_TO())} AS "deliveryAddressId",
                   c.delivery_window AS "deliveryWindow",
                   so.special_instructions AS "specialInstructions",
                   coalesce(oda.always_blind, false) AS "alwaysBlind",
                   owed.place AS "orderLineIndex", owed.lines AS "orderLineCount"
            FROM sales_order_lines sol
            JOIN sales_orders so ON so.order_no = sol.order_no
            JOIN customers c ON c.code = so.customer_code
            LEFT JOIN delivery_addresses oda ON oda.id = ${sql.literal(LINE_SHIP_TO())}
            CROSS JOIN LATERAL (
              SELECT count(*)::int AS lines,
                     (count(*) FILTER (WHERE ol.line_no <= b."lineNo"))::int AS place
              FROM sales_order_lines ol
              WHERE ol.order_no = so.order_no AND ol.status = 'open'
                AND ol.quantity > ol.despatched_qty
            ) owed
            WHERE sol.id = b."salesOrderLineId"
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
        `.pipe(rowsAs(DeliveryCard));

        const notes = yield* sql`
          SELECT ${sql.literal(NOTE_COLUMNS)}
          FROM delivery_board_notes
          WHERE lane <> 'day' OR note_date BETWEEN ${first}::date AND ${last}::date
          ORDER BY note_date NULLS FIRST, created_at, id
        `.pipe(readNotes);

        const courierTrips = yield* sql`
          ${sql.literal(COURIER_TRIP_SELECT)}
          WHERE ct.trip_date BETWEEN ${first}::date AND ${last}::date
          ORDER BY ct.trip_date, ct.id
        `.pipe(rowsAs(CourierTrip));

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
            route: tripRoute(t),
            warnings: tripWarnings(t),
          }));

        // Each courier trip's deliveries where they go, in its order (Trello card 82).
        const courierStops =
          courierTrips.length === 0
            ? []
            : yield* sql`
                SELECT pl.courier_trip_id AS "courierTripId",
                       coalesce(nullif(da.name, ''), c.name) AS name,
                       ${sql.literal(SHIP_TO_LOCATION)} AS location,
                       CASE WHEN da.id IS NULL THEN ${sql.literal(addressLine("c"))}
                            ELSE ${sql.literal(addressLine("da"))} END AS address
                FROM delivery_board_places pl
                JOIN sales_order_lines sol ON sol.id = pl.sales_order_line_id
                JOIN sales_orders so ON so.order_no = sol.order_no
                JOIN customers c ON c.code = so.customer_code
                LEFT JOIN delivery_addresses da ON da.id = ${sql.literal(LINE_SHIP_TO())}
                WHERE pl.courier_trip_id IN ${sql.in(courierTrips.map((t) => t.courierTripId))}
                  AND sol.status = 'open' AND sol.quantity > sol.despatched_qty
                  AND NOT EXISTS (SELECT 1 FROM trip_order_lines tol
                                  WHERE tol.sales_order_line_id = sol.id)
                ORDER BY pl.courier_trip_id, pl.sort_order NULLS LAST, pl.sales_order_line_id,
                         pl.call_off_seq
              `.pipe(rowsOf({ courierTripId: Schema.Int, ...RouteStop.fields }));
        const courierRoutes = courierTrips.map((t) => ({
          courierTripId: t.courierTripId,
          stops: courierStops
            .filter((r) => r.courierTripId === t.courierTripId)
            .map(({ courierTripId: _c, ...stop }) => stop),
        }));

        // Off a trip: on a day shown, or in a holding lane until done. On a trip: the trips shown.
        const stops = yield* stopsWhere(sql`
          (p.trip_no IS NULL
           AND ((p.lane = 'day' AND p.plan_date BETWEEN ${first}::date AND ${last}::date)
                OR (p.lane <> 'day' AND p.done_at IS NULL)))
          OR (tr.kind = 'delivery' AND tr.trip_date BETWEEN ${first}::date AND ${last}::date)
        `);

        // Whatever the week shown and the filters: a load that came back needs a trip.
        const cameBack = yield* sql`
          SELECT d.despatch_no AS "despatchNo", d.customer_code AS "customerCode",
                 c.name AS "customerName", cb.trip_no AS "tripNo", cb.captured_at AS at,
                 cb.note AS reason
          FROM (SELECT DISTINCT despatch_no FROM delivery_history WHERE replaced_at IS NULL) f
          JOIN despatch_notes d ON d.despatch_no = f.despatch_no
          JOIN customers c ON c.code = d.customer_code
          CROSS JOIN LATERAL ${sql.literal(cameBackSql("d.despatch_no"))} cb
          WHERE d.status = 'confirmed' AND ${sql.literal(ON_OUR_TRUCK("d"))}
            AND NOT EXISTS (SELECT 1 FROM trip_stops ts
                            WHERE ts.despatch_no = d.despatch_no AND ts.not_delivered_id IS NULL)
            AND ${sql.literal(signedAtSql("d"))} IS NULL
          ORDER BY cb.captured_at, d.despatch_no
        `.pipe(rowsAs(CameBackBol));

        // Taken off a trip once shipped: it needs another, whatever the week shown.
        const offTrip = yield* sql`
          SELECT d.despatch_no AS "despatchNo", d.customer_code AS "customerCode",
                 c.name AS "customerName", d.off_trip_no AS "tripNo",
                 d.off_trip_date::text AS "tripDate"
          FROM despatch_notes d JOIN customers c ON c.code = d.customer_code
          WHERE d.status = 'confirmed' AND ${sql.literal(ON_OUR_TRUCK("d"))}
            AND ${sql.literal(offTripSql("d"))}
            AND NOT EXISTS (SELECT 1 FROM trip_stops ts
                            WHERE ts.despatch_no = d.despatch_no AND ts.not_delivered_id IS NULL)
          ORDER BY d.despatch_date, d.despatch_no
        `.pipe(rowsAs(OffTripBol));
        const left = yield* leftBefore(sql, today);
        const shipped = dayTrips.flatMap((t) =>
          t.stops.map((s) => ({
            tripNo: t.tripNo,
            despatchNo: s.despatchNo,
            customerCode: s.customerCode,
            customerName: s.customerName,
            customerPos: s.customerPos,
            pallets: s.pallets,
            done: s.delivery !== null,
          })),
        );

        return {
          days,
          trips: shown,
          courierTrips,
          cards,
          notes,
          tags: yield* tags,
          stops,
          courierRoutes,
          cameBack,
          offTrip,
          left,
          shipped,
        };
      });

      /** The line, locked, with whether it has anything left to ship. */
      const lockLine = (salesOrderLineId: number) =>
        Effect.gen(function* () {
          const [line] = yield* sql<{ orderNo: number; lineNo: number; open: boolean }>`
            SELECT sol.order_no AS "orderNo", sol.line_no AS "lineNo",
                   (sol.status = 'open' AND sol.quantity > sol.despatched_qty) AS open
            FROM sales_order_lines sol
            WHERE sol.id = ${salesOrderLineId}
            FOR UPDATE
          `;
          return line ?? (yield* notFound("Order line", salesOrderLineId));
        });

      /**
       * The last place taken in a lane (a day's: on no trip), 0 for none: its deliveries',
       * its stops' (docs/transport.md, "Board stops") and its notes' (Trello card 81), which
       * share the lane's order.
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
               AND ${spot.courierTripId}::int IS NULL),
            (SELECT coalesce(max(sort_order), 0) FROM delivery_board_notes
             WHERE trip_no IS NULL AND lane = ${spot.lane}
               AND note_date IS NOT DISTINCT FROM ${spot.date}::date
               AND courier_trip_id IS NOT DISTINCT FROM ${spot.courierTripId}::int)
          )::int AS max
        `.pipe(Effect.map(([row]) => row!.max));

      /** Locks a delivery trip that can still change, on `date` when given. */
      const lockPlannedTrip = Effect.fn("DeliveryBoardService.lockPlannedTrip")(function* (
        tripNo: number,
        doing: string,
        date?: string | null,
      ) {
        const trip = yield* lockTrip(sql, "delivery", tripNo);
        if (date !== undefined && trip.tripDate !== date)
          return yield* invalid(`${tripLabel(tripNo)} goes on another day`);
        if (trip.status !== "planned") return yield* hasLeft(tripNo, doing);
      });

      /** The trip or courier trip of `spot` is on its day. */
      const checkSpot = Effect.fn("DeliveryBoardService.checkSpot")(function* (spot: Spot) {
        const { tripNo, courierTripId, date } = spot;
        if (tripNo !== null) {
          const [trip] = yield* sql<{ tripDate: string; kind: string }>`
            SELECT trip_date::text AS "tripDate", kind FROM trips WHERE trip_no = ${tripNo}
          `.pipe(Effect.orDie);
          if (trip?.kind !== "delivery") return yield* noTrip("delivery", tripNo);
          if (trip.tripDate !== date)
            return yield* invalid(`${tripLabel(tripNo)} goes on another day`);
        }
        if (courierTripId !== null) {
          const courier = yield* sql<{ tripDate: string }>`
            SELECT trip_date::text AS "tripDate" FROM delivery_courier_trips
            WHERE id = ${courierTripId}
          `.pipe(Effect.orDie, oneOr(notFound("Courier trip", courierTripId)));
          if (courier.tripDate !== date)
            return yield* invalid("That courier trip goes on another day");
        }
      });

      /** Notes, locked: where each is now. */
      const lockNotes = (noteIds: ReadonlyArray<number>) =>
        sql<Placed & Place & { tripNo: number | null }>`
          SELECT 'note' AS kind, id, 0 AS call, sort_order AS at, lane, note_date::text AS date,
                 trip_no AS "tripNo", courier_trip_id AS "courierTripId"
          FROM delivery_board_notes WHERE id IN ${sql.in(noteIds)}
          FOR UPDATE
        `;

      const noteIsIn = (spot: Spot, note: Place & { readonly tripNo: number | null }) =>
        note.tripNo === spot.tripNo && isIn(spot, note);

      const unnested = (cards: ReadonlyArray<Placed>) =>
        sql`unnest(${cards.map((c) => c.id)}::int[], ${cards.map((c) => c.call)}::int[],
                   ${cards.map((c) => c.at)}::int[]) AS v(id, call, n)`;

      const placeNotes = (notes: ReadonlyArray<Placed>) =>
        notes.length === 0
          ? Effect.void
          : sql`
              UPDATE delivery_board_notes n SET sort_order = v.n
              FROM ${unnested(notes)} WHERE n.id = v.id
            `;

      /**
       * Lays out a lane's cards in the order given, in the places they hold (`lanePositions`):
       * deliveries and stops that are not deliveries alike. On a trip that is the trip's order
       * of its lines, which the trip, its sheet and the trips board follow; a trip's stops keep
       * the trip's order of stops. Cards not in the spot are passed over.
       */
      const arrange = Effect.fn("DeliveryBoardService.arrange")(function* (
        spot: Spot,
        items: ReadonlyArray<DeliveryBoardItem>,
        userId: string,
      ) {
        const { lane, date, tripNo, courierTripId } = spot;
        // Each card once. A trip takes a whole line: its instalments are one card.
        const wanted = new Map(
          items
            .map(cardOf)
            .map((c) => (tripNo === null ? c : { ...c, call: 0 }))
            .map((c) => [keyOf(c), c]),
        );
        const order = [...wanted.keys()];
        const listed = (kind: Card["kind"]) => [...wanted.values()].filter((c) => c.kind === kind);
        /** `cards` in the order given, in their new places; `of` picks those of a kind. */
        const layOut = (cards: ReadonlyArray<Placed>, max: number) => {
          const sorted = cards.toSorted(
            (a, b) => order.indexOf(keyOf(a)) - order.indexOf(keyOf(b)),
          );
          const places = lanePositions(
            sorted.map((c) => c.at),
            max,
          );
          const placed = sorted.map((c, i) => ({ ...c, at: places[i]! }));
          return (kind: Card["kind"]) => placed.filter((c) => c.kind === kind);
        };

        const noteIds = listed("note").map((c) => c.id);
        const notes =
          noteIds.length === 0
            ? []
            : (yield* lockNotes(noteIds)).filter((note) => noteIsIn(spot, note));
        if (tripNo !== null) {
          // A trip's order: its lines' and its notes' (Trello card 81), in one set of numbers.
          yield* lockPlannedTrip(tripNo, "change it");
          const lines = yield* sql<Placed & { at: number }>`
            SELECT 'delivery' AS kind, sales_order_line_id AS id, 0 AS call, seq AS at
            FROM trip_order_lines WHERE trip_no = ${tripNo}
          `;
          const [noteMax] = yield* sql<{ max: number }>`
            SELECT coalesce(max(sort_order), 0)::int AS max FROM delivery_board_notes
            WHERE trip_no = ${tripNo}
          `;
          const placed = layOut(
            [...lines.filter((l) => wanted.has(keyOf(l))), ...notes],
            Math.max(0, noteMax!.max, ...lines.map((l) => l.at)),
          );
          const moved = placed("delivery");
          if (moved.length > 0) {
            yield* sql`
              UPDATE trip_order_lines t SET seq = v.n FROM ${unnested(moved)}
              WHERE t.trip_no = ${tripNo} AND t.sales_order_line_id = v.id
            `.pipe(notingTripOrder(sql, tripNo));
            yield* touchTrip(sql, tripNo);
          }
          return yield* placeNotes(placed("note"));
        }
        const lines = listed("delivery");
        // Each listed delivery's place now; unknown lines drop out.
        const deliveries =
          lines.length === 0
            ? []
            : yield* sql<Placed & Place & { onTrip: boolean }>`
                SELECT 'delivery' AS kind, k.id, k.call, pl.sort_order AS at, pl.lane,
                       pl.plan_date::text AS date, pl.courier_trip_id AS "courierTripId",
                       EXISTS (SELECT 1 FROM trip_order_lines tol
                               WHERE tol.sales_order_line_id = k.id) AS "onTrip"
                FROM unnest(${lines.map((c) => c.id)}::int[], ${lines.map((c) => c.call)}::int[])
                       AS k(id, call)
                JOIN sales_order_lines sol ON sol.id = k.id
                LEFT JOIN delivery_board_places pl
                  ON pl.sales_order_line_id = k.id AND pl.call_off_seq = k.call
              `;
        const stopIds = listed("stop").map((c) => c.id);
        // Each listed stop's place now, locked; one on a trip or gone drops out.
        const stops =
          stopIds.length === 0
            ? []
            : yield* sql<Placed & Place>`
                SELECT 'stop' AS kind, id, 0 AS call, sort_order AS at, lane,
                       plan_date::text AS date, NULL AS "courierTripId"
                FROM trip_pickups WHERE id IN ${sql.in(stopIds)} AND trip_no IS NULL
                FOR UPDATE
              `;
        const here = [
          ...deliveries.filter((c) => !c.onTrip && isIn(spot, c)),
          ...stops.filter((c) => isIn(spot, c)),
          ...notes,
        ];
        if (here.length === 0) return;
        const placed = layOut(here, yield* laneMax(spot));
        yield* placeNotes(placed("note"));
        if (placed("delivery").length > 0)
          yield* sql`
            INSERT INTO delivery_board_places
              (sales_order_line_id, call_off_seq, lane, plan_date, courier_trip_id, sort_order,
               updated_by)
            SELECT v.id, v.call, ${lane}, ${date}::date, ${courierTripId}::int, v.n, ${userId}
            FROM ${unnested(placed("delivery"))}
            ON CONFLICT (sales_order_line_id, call_off_seq) DO UPDATE
            SET sort_order = excluded.sort_order, updated_by = excluded.updated_by,
                updated_at = now()
          `;
        if (placed("stop").length > 0)
          yield* sql`
            UPDATE trip_pickups p SET sort_order = v.n, updated_at = now()
            FROM ${unnested(placed("stop"))} WHERE p.id = v.id
          `;
      });

      const move = Effect.fn("DeliveryBoardService.move")(function* (
        input: MoveDeliveryCardPayload,
        userId: string,
      ) {
        const spot = yield* spotOf(input);
        const { lane, date, tripNo, courierTripId } = spot;
        const { salesOrderLineId } = input;
        const seq = seqOf(input.callOffSeq);
        yield* Effect.gen(function* () {
          const line = yield* lockLine(salesOrderLineId);
          const name = `Order ${line.orderNo}/${line.lineNo}`;
          if (!line.open)
            return yield* invalidState("Order line", name, `${name} has nothing left to ship`);
          yield* checkSpot(spot);
          // Where it was: a card that stays in its spot keeps its place in the lane.
          const [before] = yield* sql<
            Place & { readonly at: number | null; readonly tripNo: number | null }
          >`
            SELECT pl.lane, pl.plan_date::text AS date, pl.courier_trip_id AS "courierTripId",
                   pl.sort_order AS at,
                   (SELECT tol.trip_no FROM trip_order_lines tol
                    WHERE tol.sales_order_line_id = ${salesOrderLineId}) AS "tripNo"
            FROM (SELECT 1) one
            LEFT JOIN delivery_board_places pl
              ON pl.sales_order_line_id = ${salesOrderLineId} AND pl.call_off_seq = ${seq}
          `;
          const stays = before!.tripNo === tripNo && (tripNo !== null || isIn(spot, before));
          // Last in its new lane; in Unscheduled, among the cards nobody has ordered.
          const sortOrder = stays
            ? before!.at
            : tripNo !== null || lane === "unscheduled"
              ? null
              : (yield* laneMax(spot)) + 1;
          // On the trip, or off whatever trip it was on (refused if that one has left).
          yield* trips.planLines({ tripNo, salesOrderLineIds: [salesOrderLineId] });
          yield* sql`
            INSERT INTO delivery_board_places
              (sales_order_line_id, call_off_seq, lane, plan_date, courier_trip_id, sort_order,
               updated_by)
            VALUES (${salesOrderLineId}, ${seq}, ${lane}, ${date}, ${courierTripId}, ${sortOrder},
                    ${userId})
            ON CONFLICT (sales_order_line_id, call_off_seq) DO UPDATE
            SET lane = excluded.lane, plan_date = excluded.plan_date,
                courier_trip_id = excluded.courier_trip_id, sort_order = excluded.sort_order,
                updated_by = excluded.updated_by, updated_at = now()
          `;
          // Dropped among the lane's cards: where it was let go.
          if (input.order !== undefined) yield* arrange(spot, input.order, userId);
          // A place that says nothing (Unscheduled, in no order) is no place.
          yield* sql`
            DELETE FROM delivery_board_places
            WHERE sales_order_line_id = ${salesOrderLineId} AND call_off_seq = ${seq}
              AND lane = 'unscheduled' AND sort_order IS NULL
          `;
        }).pipe(atomic(sql));
      });

      const order = Effect.fn("DeliveryBoardService.order")(function* (
        input: OrderDeliveryLanePayload,
        userId: string,
      ) {
        const spot = yield* spotOf(input);
        yield* arrange(spot, input.items, userId).pipe(atomic(sql));
      });

      const setTags = Effect.fn("DeliveryBoardService.setTags")(function* ({
        salesOrderLineId,
        callOffSeq,
        add,
        remove,
      }: SetDeliveryCardTagsPayload) {
        const tagIds = [...new Set(add)];
        const seq = seqOf(callOffSeq);
        yield* lockLine(salesOrderLineId);
        if (tagIds.length > 0) {
          const found = yield* sql<{ id: number }>`
            SELECT id FROM delivery_board_tags WHERE id IN ${sql.in(tagIds)}
          `;
          const missing = tagIds.find((id) => !found.some((t) => t.id === id));
          if (missing !== undefined) return yield* notFound("Tag", missing);
        }
        const [was] = yield* sql<{ blind: boolean }>`
          SELECT EXISTS (SELECT 1 FROM delivery_board_card_tags ct
                         JOIN delivery_board_tags t ON t.id = ct.tag_id AND t.blind
                         WHERE ct.sales_order_line_id = ${salesOrderLineId}
                           AND ct.call_off_seq = ${seq}) AS blind
        `;
        if (remove.length > 0)
          yield* sql`
            DELETE FROM delivery_board_card_tags
            WHERE sales_order_line_id = ${salesOrderLineId} AND call_off_seq = ${seq}
              AND tag_id IN ${sql.in(remove)}
          `;
        if (tagIds.length === 0) return;
        yield* sql`
          INSERT INTO delivery_board_card_tags (sales_order_line_id, call_off_seq, tag_id)
          SELECT ${salesOrderLineId}, ${seq}, unnest(${tagIds}::int[])
          ON CONFLICT DO NOTHING
        `;
        // Tagged blind after its BOL was drafted: the draft goes blind too, and what was
        // printed of it shows our name, so it is to print again.
        if (!was!.blind)
          yield* sql`
            UPDATE draft_despatches dd
            SET blind = true, printed_at = NULL, printed_by = NULL
            WHERE dd.status = 'open' AND NOT dd.blind
              AND EXISTS (SELECT 1 FROM delivery_board_tags t
                          WHERE t.blind AND t.id IN ${sql.in(tagIds)})
              AND EXISTS (SELECT 1 FROM delivery_addresses a
                          WHERE a.id = dd.delivery_address_id AND btrim(a.name) <> '')
              AND EXISTS (SELECT 1 FROM draft_despatch_lines ddl
                          LEFT JOIN sales_order_call_offs co ON co.id = ddl.call_off_id
                          WHERE ddl.draft_no = dd.draft_no
                            AND ddl.sales_order_line_id = ${salesOrderLineId}
                            AND (NOT ddl.call_off_named OR coalesce(co.seq, 0) = ${seq}))
          `;
      }, atomic(sql));

      const setAppointment = Effect.fn("DeliveryBoardService.setAppointment")(function* (
        { salesOrderLineId, callOffSeq, appointment }: SetDeliveryCardAppointmentPayload,
        userId: string,
      ) {
        const { from = null, to = null, note = "" } = appointment ?? {};
        if (to !== null && from === null) return yield* invalid("Give the time the window starts");
        if (to !== null && from !== null && to <= from)
          return yield* invalid("The window must end after it starts");
        const seq = seqOf(callOffSeq);
        yield* lockLine(salesOrderLineId).pipe(
          Effect.andThen(
            appointment === null
              ? sql`
                  DELETE FROM delivery_board_appointments
                  WHERE sales_order_line_id = ${salesOrderLineId} AND call_off_seq = ${seq}
                `
              : sql`
                  INSERT INTO delivery_board_appointments
                    (sales_order_line_id, call_off_seq, starts_at, ends_at, note, updated_by)
                  VALUES (${salesOrderLineId}, ${seq}, ${from}::time, ${to}::time, ${note},
                          ${userId})
                  ON CONFLICT (sales_order_line_id, call_off_seq) DO UPDATE
                  SET starts_at = excluded.starts_at, ends_at = excluded.ends_at,
                      note = excluded.note, updated_by = excluded.updated_by, updated_at = now()
                `,
          ),
          atomic(sql),
        );
      });

      const saveTag = Effect.fn("DeliveryBoardService.saveTag")(function* (
        input: SaveDeliveryTagPayload,
      ) {
        const [clash] = yield* sql<{ id: number }>`
          SELECT id FROM delivery_board_tags
          WHERE lower(btrim(name)) = lower(${input.name})
            AND id IS DISTINCT FROM ${input.tagId ?? null}::int
        `.pipe(Effect.orDie);
        if (clash) return yield* invalid(`There is already a tag "${input.name}"`);
        const [tag] = yield* (
          input.tagId === undefined
            ? sql`
                INSERT INTO delivery_board_tags (name, colour, blind, delivery_window, sort_order)
                VALUES (${input.name}, ${input.colour}, ${input.blind ?? false},
                        ${input.deliveryWindow ?? null},
                        (SELECT coalesce(max(sort_order), 0) + 1 FROM delivery_board_tags))
                RETURNING ${sql.literal(TAG_COLUMNS)}
              `
            : sql`
                UPDATE delivery_board_tags
                SET name = ${input.name}, colour = ${input.colour},
                    blind = coalesce(${input.blind ?? null}::boolean, blind),
                    delivery_window = CASE WHEN ${input.deliveryWindow === undefined}
                                           THEN delivery_window
                                           ELSE ${input.deliveryWindow ?? null}::text END,
                    updated_at = now()
                WHERE id = ${input.tagId}
                RETURNING ${sql.literal(TAG_COLUMNS)}
              `
        ).pipe(readTags);
        return tag ?? (yield* notFound("Tag", input.tagId));
      });

      /** Deletes row `id` of `table`, `what` to staff. */
      const deleteFrom = (table: string, what: string) =>
        Effect.fn(`DeliveryBoardService.deleteFrom.${table}`)(function* (id: number) {
          const rows = yield* sql`DELETE FROM ${sql(table)} WHERE id = ${id} RETURNING id`.pipe(
            Effect.orDie,
          );
          if (rows.length === 0) return yield* notFound(what, id);
        });

      /** Where a note goes, checked: not Unscheduled; its trip or courier trip on its day. */
      const noteSpot = Effect.fn("DeliveryBoardService.noteSpot")(function* (input: SpotInput) {
        if (input.lane === "day" && input.date === undefined)
          return yield* invalid("Pick the day the note goes on");
        if (input.lane === "unscheduled") return yield* invalid("A note can't go in Unscheduled");
        const spot = yield* spotOf(input);
        yield* checkSpot(spot);
        return spot;
      });

      const lockNote = Effect.fn("DeliveryBoardService.lockNote")(function* (noteId: number) {
        const [note] = yield* lockNotes([noteId]);
        return note ?? (yield* notFound("Delivery note", noteId));
      });

      const oneNote = (noteId: number) =>
        sql`SELECT ${sql.literal(NOTE_COLUMNS)} FROM delivery_board_notes WHERE id = ${noteId}`.pipe(
          readNotes,
          Effect.map((rows) => rows[0]!),
        );

      const saveNote = Effect.fn("DeliveryBoardService.saveNote")(function* (
        input: SaveDeliveryNotePayload,
        userId: string,
      ) {
        const spot = yield* noteSpot(input);
        const noteId = input.noteId;
        if (noteId === undefined) {
          // A new note goes at the top where it is added (Trello card 81).
          const [made] = yield* sql<{ id: number }>`
            INSERT INTO delivery_board_notes
              (lane, note_date, trip_no, courier_trip_id, colour, body, created_by)
            VALUES (${spot.lane}, ${spot.date}, ${spot.tripNo}, ${spot.courierTripId},
                    ${input.colour ?? "yellow"}, ${input.body}, ${userId})
            RETURNING id
          `.pipe(Effect.orDie);
          return yield* oneNote(made!.id);
        }
        return yield* Effect.gen(function* () {
          const before = yield* lockNote(noteId);
          // Somewhere else: at the top there; where it was, it keeps its place.
          const stays = noteIsIn(spot, before);
          yield* sql`
                UPDATE delivery_board_notes
                SET lane = ${spot.lane}, note_date = ${spot.date}, trip_no = ${spot.tripNo},
                    courier_trip_id = ${spot.courierTripId},
                    sort_order = CASE WHEN ${stays}::boolean THEN sort_order END,
                    colour = coalesce(${input.colour ?? null}::text, colour), body = ${input.body},
                    updated_at = now()
                WHERE id = ${noteId}
              `;
          return yield* oneNote(noteId);
        }).pipe(atomic(sql));
      });

      /** Put a note somewhere on the board, among the cards there (Trello card 81). */
      const moveNote = Effect.fn("DeliveryBoardService.moveNote")(function* (
        input: MoveDeliveryNotePayload,
        userId: string,
      ) {
        const spot = yield* noteSpot(input);
        yield* Effect.gen(function* () {
          const before = yield* lockNote(input.noteId);
          if (!noteIsIn(spot, before))
            yield* sql`
                  UPDATE delivery_board_notes
                  SET lane = ${spot.lane}, note_date = ${spot.date}, trip_no = ${spot.tripNo},
                      courier_trip_id = ${spot.courierTripId}, sort_order = NULL,
                      updated_at = now()
                  WHERE id = ${input.noteId}
                `;
          // Dropped among the cards there: where it was let go.
          if (input.order !== undefined) yield* arrange(spot, input.order, userId);
        }).pipe(atomic(sql));
      });

      /** The stop, locked: its kind, where it is and its trip. */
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
        `;
        return row ?? (yield* notFound("Stop", stopId));
      });

      /** Put quick stop `stopId` (on `from`) at `place`. Inside the caller's transaction. */
      const placeQuick = Effect.fn("DeliveryBoardService.placeQuick")(function* (
        stopId: number,
        from: { readonly tripNo: number | null; readonly tripStatus: string | null },
        { tripNo: to, lane, date }: BoardPlace,
      ) {
        if (from.tripNo !== null && from.tripNo !== to) {
          if (from.tripStatus !== "planned") return yield* hasLeft(from.tripNo, "change its stops");
          yield* sql`UPDATE trip_pickups SET trip_no = NULL, seq = NULL WHERE id = ${stopId}`;
          yield* touchTrip(sql, from.tripNo);
        }
        if (to !== null && from.tripNo !== to) {
          yield* lockPlannedTrip(to, "add to it", date);
          // After the trip's last stop; the trip's page moves it among the drops.
          yield* sql`
            UPDATE trip_pickups SET trip_no = ${to}, seq = ${nextSeq(sql, to)} WHERE id = ${stopId}
          `;
          yield* touchTrip(sql, to);
        }
        yield* sql`
          UPDATE trip_pickups SET lane = ${lane}, plan_date = ${date}, updated_at = now()
          WHERE id = ${stopId}
        `;
      });

      /**
       * Stops that just came to `spot`: last in its lane (Trello card 75), or, in Unscheduled,
       * among the cards nobody has ordered; on a trip they keep its order of stops. Inside the
       * caller's transaction.
       */
      const toLaneEnd = (stopIds: ReadonlyArray<number>, spot: Spot) =>
        Effect.gen(function* () {
          for (const id of stopIds) {
            yield* sql`UPDATE trip_pickups SET sort_order = NULL WHERE id = ${id}`;
            if (spot.tripNo !== null || spot.lane === "unscheduled") continue;
            const at = (yield* laneMax(spot)) + 1;
            yield* sql`
              UPDATE trip_pickups SET sort_order = ${at} WHERE id = ${id} AND trip_no IS NULL
            `;
          }
        });

      const saveQuickStop = Effect.fn("DeliveryBoardService.saveQuickStop")(function* (
        input: SaveQuickStopPayload,
        userId: string,
      ) {
        const { kind, description, address, contact, phone, notes, pallets, location } = input;
        const details = onlyGiven({
          kind,
          description,
          address,
          contact,
          phone,
          notes,
          pallets,
          ...(location !== undefined && {
            latitude: location?.lat ?? null,
            longitude: location?.lng ?? null,
          }),
        });
        const stopId = yield* Effect.gen(function* () {
          if (input.stopId !== undefined) {
            const stop = yield* lockStop(input.stopId);
            if (stop.kind === "collect")
              return yield* invalid("A PO pickup's lines change on its trip's page");
            yield* sql`
                  UPDATE trip_pickups SET ${sql.update(details)}, updated_at = now()
                  WHERE id = ${input.stopId}
                `;
            return input.stopId;
          }
          const spot = yield* spotOf(input);
          // Made waiting in its lane (a trip's day), then put on the trip.
          const [row] = yield* sql<{ id: number }>`
                INSERT INTO trip_pickups ${sql.insert({
                  ...details,
                  lane: spot.lane,
                  plan_date: spot.date,
                  created_by: userId,
                })}
                RETURNING id
              `;
          const id = row!.id;
          if (spot.tripNo === null) yield* toLaneEnd([id], spot);
          else yield* placeQuick(id, { tripNo: null, tripStatus: null }, spot);
          return id;
        }).pipe(atomic(sql));
        const [stop] = yield* stopsWhere(sql`p.id = ${stopId}`);
        return stop!;
      });

      const addPoPickup = Effect.fn("DeliveryBoardService.addPoPickup")(function* (
        input: AddPoPickupPayload,
        userId: string,
      ) {
        const spot = yield* spotOf(input);
        const ids = yield* Effect.gen(function* () {
          if (spot.tripNo !== null) yield* lockPlannedTrip(spot.tripNo, "add to it", spot.date);
          const made = yield* collections.addPoPickups(
            input.poLineIds,
            spot,
            input.notes ?? "",
            userId,
          );
          // A PO pickup already in the lane keeps its place; a new one goes last.
          const fresh = yield* sql<{ id: number }>`
                SELECT id FROM trip_pickups
                WHERE id IN ${sql.in(made)} AND trip_no IS NULL AND sort_order IS NULL
                ORDER BY id
              `;
          yield* toLaneEnd(
            fresh.map((r) => r.id),
            spot,
          );
          return made;
        }).pipe(atomic(sql));
        return yield* stopsWhere(sql`p.id IN ${sql.in(ids)}`);
      });

      const moveStop = Effect.fn("DeliveryBoardService.moveStop")(function* (
        input: MoveBoardStopPayload,
        userId: string,
      ) {
        const spot = yield* spotOf(input);
        const { stopId } = input;
        const { tripNo } = spot;
        yield* Effect.gen(function* () {
          const stop = yield* lockStop(stopId);
          const comes = stop.tripNo !== tripNo;
          if (tripNo !== null && comes) yield* lockPlannedTrip(tripNo, "add to it", spot.date);
          const [before] = yield* sql<Place>`
            SELECT lane, plan_date::text AS date, NULL AS "courierTripId" FROM trip_pickups
            WHERE id = ${stopId}
          `;
          if (stop.kind === "collect") yield* collections.placePickup(stopId, spot);
          else yield* placeQuick(stopId, stop, spot);
          // A stop that stays in its lane keeps its place there; one that comes in goes last.
          if (comes || (tripNo === null && !isIn(spot, before))) yield* toLaneEnd([stopId], spot);
          // Dropped among the lane's cards: where it was let go.
          if (input.order !== undefined && tripNo === null)
            yield* arrange(spot, input.order, userId);
        }).pipe(atomic(sql));
      });

      const deleteStop = Effect.fn("DeliveryBoardService.deleteStop")(function* (stopId: number) {
        const stop = yield* lockStop(stopId);
        if (stop.kind === "collect") return yield* collections.deletePickup(stopId);
        if (stop.tripNo !== null) {
          if (stop.tripStatus !== "planned") return yield* hasLeft(stop.tripNo, "change its stops");
          yield* touchTrip(sql, stop.tripNo);
        }
        yield* sql`DELETE FROM trip_pickups WHERE id = ${stopId}`;
      }, atomic(sql));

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
        const other = yield* sql`SELECT id FROM trip_pickups WHERE id = ${stopId}`.pipe(
          Effect.orDie,
          oneOr(notFound("Stop", stopId)),
        );
        return yield* invalidState(
          "Stop",
          stopId,
          "A PO pickup is done once its lines are collected",
        );
      });

      const saveCourierTrip = Effect.fn("DeliveryBoardService.saveCourierTrip")(function* (
        { courierTripId, date, carrier = "" }: SaveCourierTripPayload,
        userId: string,
      ) {
        if (courierTripId === undefined && date === undefined)
          return yield* invalid("Pick the day the courier trip goes");
        const [saved] = yield* (
          courierTripId === undefined
            ? sql<{ id: number }>`
                INSERT INTO delivery_courier_trips (trip_date, carrier, created_by)
                VALUES (${date}::date, ${carrier}, ${userId})
                RETURNING id
              `
            : sql<{ id: number }>`
                UPDATE delivery_courier_trips SET carrier = ${carrier}, updated_at = now()
                WHERE id = ${courierTripId}
                RETURNING id
              `
        ).pipe(Effect.orDie);
        const [trip] = saved
          ? yield* sql`
              ${sql.literal(COURIER_TRIP_SELECT)} WHERE ct.id = ${saved.id}
            `.pipe(rowsAs(CourierTrip))
          : [];
        return trip ?? (yield* notFound("Courier trip", courierTripId ?? saved!.id));
      });

      return {
        board,
        move,
        order,
        setTags,
        setAppointment,
        tags,
        saveTag,
        deleteTag: deleteFrom("delivery_board_tags", "Tag"),
        saveNote,
        moveNote,
        deleteNote: deleteFrom("delivery_board_notes", "Delivery note"),
        saveQuickStop,
        addPoPickup,
        moveStop,
        deleteStop,
        setStopDone,
        saveCourierTrip,
        deleteCourierTrip: deleteFrom("delivery_courier_trips", "Courier trip"),
      };
    }),
  },
) {
  static readonly layer = Layer.effect(DeliveryBoardService, DeliveryBoardService.make);
}
