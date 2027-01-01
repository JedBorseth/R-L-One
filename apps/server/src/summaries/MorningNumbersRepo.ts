import type {
  DashboardSummaryInput,
  DowntimeLine,
  IsoDate,
  MorningNumbers,
  PlantEfficiency,
  WeekDowntime,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ARRIVAL, ARRIVAL_JOINS, ARRIVED_ON } from "../despatch/onTime.ts";
import { addDays } from "../production/Calendar.ts";
import { ProductionReportRepo } from "../production/ProductionReportRepo.ts";
import { shipmentPromisedOn } from "../sales/deliveries.ts";
import { monthOf, weekStart } from "./SummaryRepo.ts";

const round = (value: number, places: number) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

/** The share with the most hours, first by code on a tie; null when none has any. */
const largest = (
  lines: ReadonlyArray<DowntimeLine>,
  key: (l: DowntimeLine) => string | null,
  description: (l: DowntimeLine) => string,
) => {
  const byKey = new Map<string, { code: string | null; description: string; hours: number }>();
  for (const l of lines) {
    const code = key(l);
    const entry = byKey.get(code ?? "") ?? { code, description: description(l), hours: 0 };
    entry.hours += l.downHours;
    byKey.set(code ?? "", entry);
  }
  const [top] = [...byKey.values()]
    .filter((e) => e.hours > 0)
    .sort((a, b) => b.hours - a.hours || (a.code ?? "~").localeCompare(b.code ?? "~"));
  return top ? { ...top, hours: round(top.hours, 2) } : null;
};

/**
 * The week's downtime from the Downtime report's lines (`ProductionReportRepo.downtime`):
 * total hours and stops, the reason with the most hours and the machine with the most.
 */
export const weekDowntime = (from: IsoDate, lines: ReadonlyArray<DowntimeLine>): WeekDowntime => ({
  from,
  hours: round(
    lines.reduce((t, l) => t + l.downHours, 0),
    2,
  ),
  stops: lines.reduce((t, l) => t + l.stops, 0),
  topReason: largest(
    lines,
    (l) => l.reasonCode,
    (l) => (l.reasonCode ? (l.reasonDescription ?? l.reasonCode) : "No reason given"),
  ),
  worstMachine: largest(
    lines,
    (l) => l.machineCode,
    (l) => l.machineDescription,
  ),
});

/** Standard over actual hours; null without hours. */
export const efficiencyRate = (standardHours: number, actualHours: number) =>
  actualHours > 0 ? round(standardHours / actualHours, 4) : null;

const Counts = Schema.Struct({ delivered: Schema.Int, onTime: Schema.Int });
const Won = Schema.Struct({ count: Schema.Int, value: Schema.Number });
const decodeRow = Schema.decodeUnknownEffect(
  Schema.Struct({
    onTimeWeek: Counts,
    onTimeMonth: Counts,
    wonWeek: Won,
    wonMonth: Won,
    efficiency: Schema.Struct({
      operations: Schema.Int,
      standardHours: Schema.Number,
      actualHours: Schema.Number,
    }),
    revenue: Schema.Number,
    labourHours: Schema.Number,
    target: Schema.NullOr(Schema.Number),
  }),
);

/**
 * The owner's morning numbers (rl-erp's home screen), unredacted: the handler blanks the
 * sections a user may not see.
 */
export class MorningNumbersRepo extends Context.Service<
  MorningNumbersRepo,
  {
    readonly get: (input: DashboardSummaryInput) => Effect.Effect<MorningNumbers>;
  }
>()("rl-one/summaries/MorningNumbersRepo") {
  static readonly layer = Layer.effect(
    MorningNumbersRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reports = yield* ProductionReportRepo;

      const get = Effect.fn("MorningNumbersRepo.get")(function* (input: DashboardSummaryInput) {
        const asOf = input.asOf;
        const week = weekStart(asOf);
        const month = `${monthOf(asOf)}-01` as IsoDate;
        const since = [week, month].sort()[0] ?? month;
        const effFrom = addDays(asOf, -6);
        const numbers = sql`
          WITH recent AS (
            -- Order lines with a despatch since the earlier period start: the only ones whose
            -- latest despatch can fall in either period, read through the despatch date index.
            SELECT DISTINCT dl.sales_order_line_id AS id
            FROM despatch_notes d
            JOIN despatch_lines dl ON dl.despatch_no = d.despatch_no
            WHERE d.status <> 'cancelled'
              AND d.despatch_date >= ${since}::date AND d.despatch_date <= ${asOf}::date
          ),
          deliveries AS (
            -- An order line, or an instalment of one, at its latest despatch up to asOf: on time
            -- when the last of it arrived by the day it was due. One still on its way counts once
            -- that day has passed.
            SELECT max(x.despatch_date) AS last_on,
                   coalesce(max(x.arrived_on) FILTER (WHERE x.arrival = 'arrived')
                              <= min(x.due_on)
                            AND NOT bool_or(x.arrival = 'open'), false) AS on_time
            FROM (
              SELECT dl.sales_order_line_id, dl.call_off_id, d.despatch_date,
                     ${sql.literal(ARRIVAL)} AS arrival, ${sql.literal(ARRIVED_ON)} AS arrived_on,
                     ${sql.literal(shipmentPromisedOn("l", "co"))} AS due_on
              FROM recent r
              JOIN despatch_lines dl ON dl.sales_order_line_id = r.id
              JOIN despatch_notes d ON d.despatch_no = dl.despatch_no
              JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
              LEFT JOIN sales_order_call_offs co ON co.id = dl.call_off_id
              ${sql.literal(ARRIVAL_JOINS)}
              WHERE d.status <> 'cancelled' AND d.despatch_date <= ${asOf}::date
            ) x
            GROUP BY x.sales_order_line_id, x.call_off_id
            HAVING max(x.despatch_date) >= ${since}::date
              AND NOT (bool_or(x.arrival = 'open') AND max(x.arrived_on) <= min(x.due_on))
          ),
          won AS (
            SELECT q.decided_at::date AS day,
                   coalesce((SELECT max(qb.total) FROM quote_breaks qb WHERE qb.quote_id = q.id),
                            0)::float8 AS value
            FROM quotes q
            WHERE q.status = 'won'
              -- An old item quoted again to fill it in is no new business.
              AND q.rebuild_spec_version_id IS NULL
              AND q.decided_at >= ${since}::date AND q.decided_at < ${asOf}::date + 1
          ),
          candidates AS (
            SELECT DISTINCT pb.job_operation_id AS id
            FROM production_bookings pb
            WHERE pb.corrects_id IS NULL
              AND pb.booked_at >= ${effFrom}::date AND pb.booked_at < ${asOf}::date + 1
          ),
          steps AS (
            SELECT o.id,
                   max(pb.booked_at::date) FILTER (WHERE pb.corrects_id IS NULL) AS last_on,
                   o.setup_minutes / 60.0
                     + CASE WHEN o.run_speed > 0
                            THEN (CASE WHEN o.planned_qty > 0 THEN o.planned_qty
                                       ELSE sum(pb.good_qty) END) / o.run_speed
                            ELSE 0 END AS standard,
                   sum(pb.setup_hours + pb.run_hours) AS actual
            FROM candidates c
            JOIN job_operations o ON o.id = c.id
            JOIN production_bookings pb ON pb.job_operation_id = o.id
            WHERE o.completed_at IS NOT NULL
            GROUP BY o.id
          ),
          finished AS (
            SELECT * FROM steps
            WHERE last_on BETWEEN ${effFrom}::date AND ${asOf}::date
              AND standard > 0 AND actual > 0
          )
          SELECT
            (SELECT json_build_object(
                      'delivered', count(*)::int,
                      'onTime', (count(*) FILTER (WHERE on_time))::int)
             FROM deliveries WHERE last_on >= ${week}::date) AS "onTimeWeek",
            (SELECT json_build_object(
                      'delivered', count(*)::int,
                      'onTime', (count(*) FILTER (WHERE on_time))::int)
             FROM deliveries WHERE last_on >= ${month}::date) AS "onTimeMonth",
            (SELECT json_build_object('count', count(*)::int, 'value', coalesce(sum(value), 0))
             FROM won WHERE day >= ${week}::date) AS "wonWeek",
            (SELECT json_build_object('count', count(*)::int, 'value', coalesce(sum(value), 0))
             FROM won WHERE day >= ${month}::date) AS "wonMonth",
            (SELECT json_build_object(
                      'operations', count(*)::int,
                      'standardHours', coalesce(sum(standard), 0)::float8,
                      'actualHours', coalesce(sum(actual), 0)::float8)
             FROM finished) AS efficiency,
            -- In Canadian dollars: a US dollar invoice at its order's rate.
            (SELECT coalesce(sum(CASE WHEN i.type = 'credit_note' THEN -1 ELSE 1 END
                                 * i.goods_total * coalesce(i.exchange_rate, 1)), 0)::float8
             FROM invoices i
             WHERE i.status IN ('issued', 'posted')
               AND i.invoice_date BETWEEN ${month}::date AND ${asOf}::date) AS revenue,
            (SELECT coalesce(sum(pb.setup_hours + pb.run_hours + pb.down_hours), 0)::float8
             FROM production_bookings pb
             WHERE pb.booked_at >= ${month}::date AND pb.booked_at < ${asOf}::date + 1)
              AS "labourHours",
            (SELECT revenue_per_labour_hour_target::float8 FROM company_settings WHERE id)
              AS target
        `.pipe(
          Effect.flatMap((rows) => decodeRow(rows[0])),
          Effect.orDie,
        );
        // Independent reads: side by side rather than one round trip after the other.
        const redosFrom = (from: IsoDate) =>
          reports.redoCosts({ from, to: asOf }).pipe(
            Effect.map((lines) => ({
              from,
              jobs: new Set(lines.map((l) => l.woNo)).size,
              material: round(
                lines.reduce((sum, l) => sum + l.material, 0),
                2,
              ),
            })),
            Effect.orDie,
          );
        const [row, downtimeLines, redosWeek, redosMonth] = yield* Effect.all(
          [
            numbers,
            reports.downtime({ from: week, to: asOf }).pipe(Effect.orDie),
            redosFrom(week),
            redosFrom(month),
          ],
          { concurrency: "unbounded" },
        );

        const onTime = (from: IsoDate, c: typeof Counts.Type) => ({
          from,
          ...c,
          rate: c.delivered > 0 ? round(c.onTime / c.delivered, 4) : null,
        });
        const efficiency: PlantEfficiency = {
          from: effFrom,
          to: asOf,
          operations: row.efficiency.operations,
          standardHours: round(row.efficiency.standardHours, 2),
          actualHours: round(row.efficiency.actualHours, 2),
          rate: efficiencyRate(row.efficiency.standardHours, row.efficiency.actualHours),
        };
        return {
          onTime: { week: onTime(week, row.onTimeWeek), month: onTime(month, row.onTimeMonth) },
          downtime: weekDowntime(week, downtimeLines),
          quotesWon: {
            week: { from: week, ...row.wonWeek, value: round(row.wonWeek.value, 2) },
            month: { from: month, ...row.wonMonth, value: round(row.wonMonth.value, 2) },
          },
          efficiency,
          revenuePerLabourHour: {
            from: month,
            revenue: round(row.revenue, 2),
            labourHours: round(row.labourHours, 2),
            value: row.labourHours > 0 ? round(row.revenue / row.labourHours, 2) : null,
            target: row.target,
          },
          redos: { week: redosWeek, month: redosMonth },
        };
      });

      return MorningNumbersRepo.of({ get });
    }),
  );
}
