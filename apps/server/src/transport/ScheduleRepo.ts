import {
  businessDate,
  type DeliverySchedulePayload,
  IsoDate,
  SCHEDULE_LIMIT,
  SCHEDULE_MAX_DAYS,
  SCHEDULE_WORKING_DAYS,
  type ScheduleDay,
  ScheduleRow,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { postCodeEntry } from "../freight/postCodeSql.ts";
import { pieceMeasures } from "../production/pieceMeasures.ts";
import { BOARD_FIGURES, boardState } from "../queues/boardSql.ts";
import { hasSchedule, outstandingDeliveries } from "../sales/deliveries.ts";
import { AT_CUSTOMER_LOCATION } from "../shared/customerLocations.ts";
import { type Followed, followFilters } from "../shared/followFilters.ts";
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { estimatedPallets, estimatedWeight } from "./planningSql.ts";

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(ScheduleRow));

/** A delivery that may not go out, and why (`BriefDeliveryProblem`). */
const AtRiskRow = Schema.Struct({
  ...ScheduleRow.fields,
  lineOutstandingQty: Schema.Number,
  /** It goes on our truck: not by carrier, picked up, or shipped by the supplier it is bought from. */
  onOurTrips: Schema.Boolean,
  total: Schema.Int,
});
export type AtRiskRow = typeof AtRiskRow.Type;
const decodeAtRisk = Schema.decodeUnknownEffect(Schema.Array(AtRiskRow));

const decodeDays = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ day: IsoDate, working: Schema.Boolean })),
);

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * CTEs ending in `claims`: per delivery still owed (`line_id`, and `seq`, null for one no
 * instalment calls off), the pieces of its part's free stock that other lines' earlier
 * deliveries take (`before`). A delivery takes only what its line's own job stock leaves short.
 */
const FREE_STOCK_CLAIMS = `
  owed AS (
    SELECT ol.id AS line_id, ol.part_id, ol.order_no, ol.line_no, od.seq, od.due_on, od.quantity,
           sum(od.quantity) OVER (PARTITION BY ol.id ORDER BY od.due_on, od.seq NULLS LAST
                                  ROWS UNBOUNDED PRECEDING) AS upto,
           coalesce((SELECT sum(pa.quantity) FROM works_orders ow
                     JOIN pallets pa ON pa.works_order_no = ow.wo_no
                     WHERE ow.sales_order_line_id = ol.id AND pa.part_id = ol.part_id
                       AND pa.quantity > 0 AND NOT ${AT_CUSTOMER_LOCATION("pa")}), 0) AS job_stock
    FROM sales_order_lines ol
    CROSS JOIN LATERAL (${outstandingDeliveries("ol")}) od
    WHERE ol.status = 'open'
  ), short AS (
    SELECT o.*, greatest(o.upto - o.job_stock, 0)
                - greatest(o.upto - o.quantity - o.job_stock, 0) AS claim
    FROM owed o
  ), claims AS MATERIALIZED (
    SELECT s.line_id, s.seq,
           sum(s.claim) OVER (PARTITION BY s.part_id
                              ORDER BY s.due_on, s.order_no, s.line_no, s.seq NULLS LAST
                              ROWS UNBOUNDED PRECEDING)
           - sum(s.claim) OVER (PARTITION BY s.line_id ORDER BY s.due_on, s.seq NULLS LAST
                                ROWS UNBOUNDED PRECEDING) AS before
    FROM short s
  )`;

/**
 * Open order lines due between two dates, one row per delivery still owed (a call-off line
 * has a row per instalment), with the stock that could cover the line, where its job and
 * board are, and the trip it is planned on. The stock rule is Delivery requirements' (the
 * job's pallets and the part's free pallets, none already at the customer), and the board's is
 * the board status's. Free pallets go to the part's open deliveries in due order, whichever dates
 * are asked for, so a row's free stock is what the orders due before it leave: two orders of 85
 * are not both covered by the same 93. Its zone is the delivery address's, else the zone its post code maps to
 * (PCKm020), else the account's; its colour is its post code's.
 */
export const SCHEDULE_SELECT = (today: string) => `
  SELECT * FROM (
    WITH ${FREE_STOCK_CLAIMS}
    SELECT sol.id AS "salesOrderLineId", so.order_no AS "orderNo", sol.line_no AS "lineNo",
           d.seq AS "callOffSeq", d.due_on::text AS "dueOn",
           so.customer_code AS "customerCode", c.name AS "customerName",
           c.delivery_method AS "deliveryMethod",
           coalesce(nullif(da.name, ''), c.name) AS "deliverToName",
           CASE WHEN da.id IS NULL THEN c.city ELSE da.city END AS city,
           CASE WHEN da.id IS NULL THEN c.postcode ELSE da.postcode END AS postcode,
           CASE WHEN da.id IS NULL THEN coalesce(c.zone_code, pc.zone_code)
                ELSE coalesce(da.zone_code, pc.zone_code, c.zone_code) END AS "zoneCode",
           pc.colour AS "postcodeColour",
           coalesce(nullif(sol.customer_po, ''), so.customer_po) AS "customerPo",
           coalesce(v.customer_ref, '') AS "customerRef",
           sol.part_id AS "partId", p.part_no AS "partNo",
           (SELECT si.item_no FROM specs si WHERE si.id = v.spec_id) AS "specNo",
           v.version_no AS "versionNo",
           coalesce(nullif(sol.description, ''), p.description) AS description,
           d.quantity::float8 AS quantity,
           ${estimatedPallets("d.quantity")} AS pallets,
           ${estimatedWeight("d.quantity", `${estimatedPallets("d.quantity")} * pm.pallet_lb`)} AS "weightLb",
           (sol.quantity - sol.despatched_qty)::float8 AS "lineOutstandingQty",
           c.delivery_method = 'own_truck'
             AND v.bought_in_type IS DISTINCT FROM 'supplier_despatch' AS "onOurTrips",
           st.allocated::float8 AS "allocatedStock", st.free::float8 AS "freeStock",
           (st.allocated + st.free >= sol.quantity - sol.despatched_qty) AS covered,
           w.wo_no AS "worksOrderNo", w.status AS "jobStatus",
           (SELECT o.machine_code FROM job_operations o
            WHERE o.wo_no = w.wo_no AND (o.booked_qty > 0 OR o.completed_at IS NOT NULL)
            ORDER BY o.seq DESC LIMIT 1) AS "lastMachine",
           CASE WHEN w.wo_no IS NULL THEN NULL ELSE ${boardState(today)} END AS board,
           coalesce(d.due_on < ${today}
             OR (st.allocated + st.free < sol.quantity - sol.despatched_qty
                 AND (SELECT max(o.planned_on) FROM job_operations o
                      WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL) > d.due_on),
             false) AS late, sol.rush,
           tol.trip_no AS "tripNo", tr.trip_date::text AS "tripDate", tr.status AS "tripStatus"
    FROM sales_order_lines sol
    JOIN sales_orders so ON so.order_no = sol.order_no
    JOIN customers c ON c.code = so.customer_code
    JOIN parts p ON p.id = sol.part_id
    LEFT JOIN spec_versions v ON v.id = p.spec_version_id
    LEFT JOIN LATERAL (${pieceMeasures("sol.part_id")}) pm ON true
    LEFT JOIN delivery_addresses da ON da.id = ${LINE_SHIP_TO()}
    LEFT JOIN LATERAL (
      ${postCodeEntry("CASE WHEN da.id IS NULL THEN c.postcode ELSE da.postcode END")}
    ) pc ON true
    LEFT JOIN works_orders w ON w.sales_order_line_id = sol.id
    LEFT JOIN trip_order_lines tol ON tol.sales_order_line_id = sol.id
    LEFT JOIN trips tr ON tr.trip_no = tol.trip_no
    CROSS JOIN LATERAL (${outstandingDeliveries("sol")}) d
    LEFT JOIN claims ON claims.line_id = sol.id AND claims.seq IS NOT DISTINCT FROM d.seq
    CROSS JOIN LATERAL (
      SELECT coalesce((SELECT sum(pa.quantity) FROM pallets pa
                       WHERE w.wo_no IS NOT NULL AND pa.works_order_no = w.wo_no
                         AND pa.part_id = sol.part_id AND pa.quantity > 0
                         AND NOT ${AT_CUSTOMER_LOCATION("pa")}), 0) AS allocated,
             greatest(coalesce((SELECT sum(pa.quantity) FROM pallets pa
                                WHERE pa.part_id = sol.part_id AND pa.works_order_no IS NULL
                                  AND pa.quantity > 0
                                  AND NOT ${AT_CUSTOMER_LOCATION("pa")}), 0)
                      - coalesce(claims.before, 0), 0) AS free
    ) st
    ${BOARD_FIGURES}
    WHERE sol.status = 'open'`;

/**
 * Row `d` of `SCHEDULE_SELECT` is a delivery someone asked for. What a line in instalments has
 * left to call off is not: nobody knows when it goes, so it is on Shipping and the order alone.
 */
const CALLED_FOR = `(d.call_off_id IS NOT NULL OR NOT ${hasSchedule("sol")})`;

/** The delivery schedule and the schedule by day (docs/transport.md, "Delivery schedule"). */
export class ScheduleRepo extends Context.Service<
  ScheduleRepo,
  {
    readonly schedule: (
      input: DeliverySchedulePayload & Followed & PageBounds,
    ) => Effect.Effect<ReadonlyArray<ScheduleRow>, ValidationFailed>;
    readonly byDay: (
      input: { readonly from: IsoDate; readonly overdue?: boolean | undefined } & Followed,
    ) => Effect.Effect<ReadonlyArray<ScheduleDay>>;
    /**
     * Deliveries due between two dates that stock doesn't cover, or that go on our truck and
     * are on no trip, soonest first; each row's `total` counts them all.
     */
    readonly atRisk: (input: {
      readonly from: IsoDate;
      readonly to: IsoDate;
      readonly limit: number;
    }) => Effect.Effect<ReadonlyArray<AtRiskRow>>;
  }
>()("rl-one/transport/ScheduleRepo") {
  static readonly layer = Layer.effect(
    ScheduleRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const rows = (
        from: string,
        to: string,
        filters: ReadonlyArray<Statement.Fragment>,
        order: Statement.Fragment,
        overdue: boolean,
        page: PageBounds = {},
      ) =>
        sql`
          ${sql.literal(SCHEDULE_SELECT(`'${businessDate()}'::date`))}
            AND ${sql.literal(CALLED_FOR)}
            AND (d.due_on BETWEEN ${from}::date AND ${to}::date
                 OR (${overdue} AND d.due_on < least(${from}::date, ${businessDate()}::date)))
          ) l
          WHERE ${sql.and(filters)}
          ORDER BY ${order}
          LIMIT ${page.limit ?? SCHEDULE_LIMIT} OFFSET ${page.offset ?? 0}
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);

      const followed = (input: Followed) =>
        followFilters(sql, input, { customer: 'l."customerCode"', order: 'l."orderNo"' });

      const schedule = Effect.fn("ScheduleRepo.schedule")(function* (
        input: DeliverySchedulePayload & Followed & PageBounds,
      ) {
        if (input.to < input.from)
          return yield* new ValidationFailed({ message: "The last due date is before the first" });
        if (daysBetween(input.from, input.to) >= SCHEDULE_MAX_DAYS)
          return yield* new ValidationFailed({
            message: `A schedule covers at most ${SCHEDULE_MAX_DAYS} days`,
          });
        const filters = [
          ...followed(input),
          ...(input.planned === "planned" ? [sql`l."tripNo" IS NOT NULL`] : []),
          ...(input.planned === "unplanned" ? [sql`l."tripNo" IS NULL`] : []),
          ...(input.stock === "sufficient" ? [sql`l.covered`] : []),
          ...(input.stock === "insufficient" ? [sql`NOT l.covered`] : []),
        ];
        const then = sql`l."dueOn", l."customerCode", l."orderNo", l."lineNo", l."callOffSeq"`;
        const order =
          input.sortBy === "customer"
            ? sql`l."customerCode", ${then}`
            : input.sortBy === "zone"
              ? sql`l."zoneCode" NULLS LAST, ${then}`
              : input.sortBy === "trip"
                ? sql`l."tripNo" NULLS LAST, ${then}`
                : then;
        return yield* rows(input.from, input.to, filters, order, input.overdue ?? false, input);
      });

      /**
       * The plant's working days from `from`: a day works when the plant calendar gives it
       * hours, else when the company's week does.
       */
      const byDay = Effect.fn("ScheduleRepo.byDay")(function* (
        input: { readonly from: IsoDate; readonly overdue?: boolean | undefined } & Followed,
      ) {
        const { from } = input;
        const calendar = yield* sql`
          SELECT g.day::date::text AS day,
                 coalesce(cd.hours, ww.hours, 0) > 0 AS working
          FROM generate_series(${from}::date, ${from}::date + 40, interval '1 day') AS g(day)
          LEFT JOIN calendar_days cd ON cd.machine_code IS NULL AND cd.day = g.day::date
          LEFT JOIN working_week_days ww
            ON ww.machine_code IS NULL AND ww.weekday = extract(isodow FROM g.day)::int
          ORDER BY g.day
        `.pipe(Effect.flatMap(decodeDays), Effect.orDie);
        const working = calendar.filter((d) => d.working).map((d) => d.day);
        const days = working.slice(0, SCHEDULE_WORKING_DAYS);
        if (days.length === 0) return [];
        // Up to the day before the next working day: a line due on a shut day shows on the
        // working day before it.
        const next = working[SCHEDULE_WORKING_DAYS];
        const last = next
          ? calendar[calendar.findIndex((d) => d.day === next) - 1]!.day
          : calendar[calendar.length - 1]!.day;
        const found = yield* rows(
          from,
          last,
          followed(input),
          sql`l."dueOn", l."customerCode", l."orderNo", l."lineNo", l."callOffSeq"`,
          input.overdue ?? false,
        );
        const overdue = found.filter((r) => r.dueOn < from);
        const due = found.filter((r) => r.dueOn >= from);
        return [
          ...(overdue.length > 0 ? [{ date: from, overdue: true, rows: overdue }] : []),
          ...days.map((date, i) => ({
            date,
            rows: due.filter(
              (r) =>
                (i === 0 || r.dueOn >= date) && (i === days.length - 1 || r.dueOn < days[i + 1]!),
            ),
          })),
        ];
      });

      const atRisk = Effect.fn("ScheduleRepo.atRisk")(function* (input: {
        readonly from: IsoDate;
        readonly to: IsoDate;
        readonly limit: number;
      }) {
        return yield* sql`
          SELECT r.*, count(*) OVER ()::int AS total FROM (
            ${sql.literal(SCHEDULE_SELECT(`'${businessDate()}'::date`))}
              AND ${sql.literal(CALLED_FOR)}
              AND d.due_on BETWEEN ${input.from}::date AND ${input.to}::date
            ) l
            WHERE NOT l.covered OR (l."onOurTrips" AND l."tripNo" IS NULL)
          ) r
          ORDER BY r."dueOn", r."customerCode", r."orderNo", r."lineNo", r."callOffSeq"
          LIMIT ${input.limit}
        `.pipe(Effect.flatMap(decodeAtRisk), Effect.orDie);
      });

      return ScheduleRepo.of({ schedule, byDay, atRisk });
    }),
  );
}
