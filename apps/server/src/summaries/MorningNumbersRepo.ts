import {
  type DashboardSummaryInput,
  type DowntimeLine,
  efficiencyOf,
  type IsoDate,
  type MorningNumbers,
  type OnTimeDeliveriesInput,
  OnTimeDelivery,
  onTimeRate,
  type WeekDowntime,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { carriedOverCount, countedTo, onTimeDeliveries } from "../despatch/onTimeDeliveries.ts";
import { WHY_NOT_ON_TIME } from "../despatch/whyNotOnTime.ts";
import { addDays } from "../production/Calendar.ts";
import { ProductionReportRepo } from "../production/ProductionReportRepo.ts";
import { wonBetween } from "../quoting/wonSql.ts";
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

const decodeDeliveries = Schema.decodeUnknownEffect(Schema.Array(OnTimeDelivery));

const Counts = Schema.Struct({
  delivered: Schema.Int,
  onTime: Schema.Int,
  carriedOver: Schema.Int,
});
const Won = Schema.Struct({ count: Schema.Int, value: Schema.Number });
const decodeRow = Schema.decodeUnknownEffect(
  Schema.Struct({
    onTimeWeek: Counts,
    onTimeMonth: Counts,
    wonWeek: Won,
    wonMonth: Won,
    overdue: Schema.Int,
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
    /** The deliveries its on-time shipping counts, one by one, the earliest due first. */
    readonly onTime: (input: OnTimeDeliveriesInput) => Effect.Effect<ReadonlyArray<OnTimeDelivery>>;
  }
>()("rl-one/summaries/MorningNumbersRepo") {
  static readonly layer = Layer.effect(
    MorningNumbersRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reports = yield* ProductionReportRepo;

      const listOnTime = Effect.fn("MorningNumbersRepo.onTime")(function* ({
        from,
        to,
        customerCode,
      }: OnTimeDeliveriesInput) {
        return yield* sql`
          WITH ${onTimeDeliveries(sql, from, to)}
          SELECT j.line_id AS "salesOrderLineId", j.call_off_id AS "callOffId",
                 co.seq AS "callOffSeq", l.order_no AS "orderNo", l.line_no AS "lineNo",
                 coalesce(nullif(l.customer_po, ''), so.customer_po) AS "customerPo",
                 so.customer_code AS "customerCode", c.name AS "customerName",
                 p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), p.description) AS description,
                 j.due_on::text AS "dueOn", j.last_on::text AS "shippedOn",
                 j.despatch_no AS "despatchNo",
                 CASE WHEN NOT j.on_its_way THEN j.arrived_on::text END AS "deliveredOn",
                 j.to_ship::float8 AS "toShip", j.result,
                 CASE j.result WHEN 'not_shipped' THEN ${countedTo(sql, to)} - j.due_on
                               WHEN 'not_delivered' THEN NULL
                               ELSE j.arrived_on - j.due_on END AS "daysLate",
                 CASE WHEN j.result IN ('late', 'not_delivered')
                      THEN ${sql.literal(WHY_NOT_ON_TIME)} END AS why
          FROM judged j
          LEFT JOIN despatch_lines dl ON dl.id = j.why_line_id
          LEFT JOIN despatch_notes d ON d.despatch_no = dl.despatch_no
          JOIN sales_order_lines l ON l.id = j.line_id
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN customers c ON c.code = so.customer_code
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN sales_order_call_offs co ON co.id = j.call_off_id
          WHERE ${customerCode === undefined ? sql`true` : sql`so.customer_code = ${customerCode}`}
          ORDER BY j.due_on, l.order_no, l.line_no, co.seq
        `.pipe(Effect.flatMap(decodeDeliveries), Effect.orDie);
      });

      const get = Effect.fn("MorningNumbersRepo.get")(function* (input: DashboardSummaryInput) {
        const asOf = input.asOf;
        const week = weekStart(asOf);
        const month = `${monthOf(asOf)}-01` as IsoDate;
        const since = [week, month].sort()[0] ?? month;
        const effFrom = addDays(asOf, -6);
        /** Of `judged`, those last shipped from a day on, and those late since before it. */
        const onTimeCounts = (from: IsoDate) => sql`json_build_object(
          'delivered', (count(*) FILTER (WHERE j.last_on >= ${from}::date))::int,
          'onTime',
            (count(*) FILTER (WHERE j.last_on >= ${from}::date AND j.result = 'on_time'))::int,
          'carriedOver', ${carriedOverCount(sql, from)})`;
        const numbers = sql`
          WITH ${onTimeDeliveries(sql, since, asOf)},
          won AS (
            SELECT q.decided_at::date AS day,
                   coalesce((SELECT max(qb.total) FROM quote_breaks qb WHERE qb.quote_id = q.id),
                            0)::float8 AS value
            FROM quotes q
            WHERE ${wonBetween(sql, since, asOf)}
          )
          SELECT
            (SELECT ${onTimeCounts(week)} FROM judged j) AS "onTimeWeek",
            (SELECT ${onTimeCounts(month)} FROM judged j) AS "onTimeMonth",
            (SELECT json_build_object('count', count(*)::int, 'value', coalesce(sum(value), 0))
             FROM won WHERE day >= ${week}::date) AS "wonWeek",
            (SELECT json_build_object('count', count(*)::int, 'value', coalesce(sum(value), 0))
             FROM won WHERE day >= ${month}::date) AS "wonMonth",
            (SELECT count(*)::int FROM judged WHERE result = 'not_shipped') AS overdue,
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
        const [row, efficiencyReport, downtimeLines, redosWeek, redosMonth] = yield* Effect.all(
          [
            numbers,
            reports.efficiency({ from: effFrom, to: asOf }).pipe(Effect.orDie),
            reports.downtime({ from: week, to: asOf }).pipe(Effect.orDie),
            redosFrom(week),
            redosFrom(month),
          ],
          { concurrency: "unbounded" },
        );

        const onTime = (from: IsoDate, c: typeof Counts.Type) => {
          const rate = onTimeRate(from, { ...c, counted: c.delivered + row.overdue });
          return { from, ...c, overdue: row.overdue, rate: rate === null ? null : round(rate, 4) };
        };
        const efficiency = efficiencyOf(efficiencyReport.lines);
        return {
          onTime: { week: onTime(week, row.onTimeWeek), month: onTime(month, row.onTimeMonth) },
          downtime: weekDowntime(week, downtimeLines),
          quotesWon: {
            week: { from: week, ...row.wonWeek, value: round(row.wonWeek.value, 2) },
            month: { from: month, ...row.wonMonth, value: round(row.wonMonth.value, 2) },
          },
          efficiency: {
            from: effFrom,
            to: asOf,
            operations: efficiency.steps,
            standardHours: round(efficiency.standardHours, 2),
            actualHours: round(efficiency.actualHours, 2),
            rate: efficiency.rate,
          },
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

      return MorningNumbersRepo.of({ get, onTime: listOnTime });
    }),
  );
}
