import {
  CUSTOMER_RETURN_REASON_LABELS,
  type CustomerReturnReason,
  type DowntimeLine,
  EfficiencyLine,
  type IsoDate,
  type JobProfitInput,
  JobProfitLine,
  type MachineOee,
  PRODUCTION_REPORT_MAX_DAYS,
  type ProductionEfficiency,
  type ProductionEfficiencyInput,
  type ProductionOee,
  type ProductionReportInput,
  type ProductionReportLine,
  type ProductionValuationInput,
  type ProductionWaste,
  RedoCostLine,
  type RedoCostsInput,
  ValidationFailed,
  type ValuationLine,
  WasteLine,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { followFilters } from "../shared/followFilters.ts";
import { daysBetween, isNormalDay, ProductionCalendar } from "./Calendar.ts";
import {
  ALL_COMPLETE,
  ALL_COMPLETED_AT,
  IS_SOLD,
  LANDED_COST,
  MATERIAL_COST,
  NO_RATE_MACHINES,
  QUOTED_COST,
  SALES_VALUE,
  SOLD_QTY,
  withSplits,
} from "./jobProfitSql.ts";
import { OUTWORK_COST } from "./outworkSql.ts";
import { BOX_BLANK_AREA } from "./pieces.ts";
import { REDO_JOBS } from "./redoSql.ts";
import { LABOUR_COST } from "./rows.ts";

/** A booked line with what the reports need beyond the Production Report's columns. */
const BookedLine = Schema.Struct({
  ...EfficiencyLine.fields,
  /** The crew booked, else the operation's. */
  crew: Schema.Number,
  labourRate: Schema.Number,
  fixedRate: Schema.Number,
  /** The operation's run speed (good an hour); 0 when it has none. */
  runSpeed: Schema.Number,
});
type BookedLine = typeof BookedLine.Type;
const decodeBookedLines = Schema.decodeUnknownEffect(Schema.Array(BookedLine));

const round = (value: number, places: number) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

const checkRange = (input: { readonly from: IsoDate; readonly to: IsoDate }) => {
  const days = daysBetween(input.from, input.to);
  if (days < 0)
    return Effect.fail(new ValidationFailed({ message: "The first date is after the last date" }));
  if (days >= PRODUCTION_REPORT_MAX_DAYS) {
    return Effect.fail(
      new ValidationFailed({
        message: `a production report covers at most ${PRODUCTION_REPORT_MAX_DAYS} days`,
      }),
    );
  }
  return Effect.void;
};

const reportLine = ({
  stdSetupHours: _s,
  stdRunHours: _r,
  crew: _c,
  labourRate: _l,
  fixedRate: _f,
  runSpeed: _v,
  ...line
}: BookedLine): ProductionReportLine => line;

const efficiencyLine = ({
  crew: _c,
  labourRate: _l,
  fixedRate: _f,
  runSpeed: _v,
  ...line
}: BookedLine): EfficiencyLine => line;

/** A downtime line as the database gives it: with the cost, never redacted here. */
const DowntimeRow = Schema.Struct({
  day: Schema.String,
  machineCode: Schema.String,
  machineDescription: Schema.String,
  reasonCode: Schema.NullOr(Schema.String),
  reasonDescription: Schema.NullOr(Schema.String),
  operatorCode: Schema.NullOr(Schema.String),
  operatorName: Schema.NullOr(Schema.String),
  woNo: Schema.Int,
  seq: Schema.Int,
  operationCode: Schema.NullOr(Schema.String),
  customerPo: Schema.String,
  partNo: Schema.String,
  downHours: Schema.Number,
  stops: Schema.Int,
  downCost: Schema.Number,
  noLabourRate: Schema.Boolean,
});
const decodeDowntimeRows = Schema.decodeUnknownEffect(Schema.Array(DowntimeRow));
const decodeRedoCosts = Schema.decodeUnknownEffect(Schema.Array(RedoCostLine));

/** A redo's reason in words: a return keeps a code, a complaint its description. */
export const redoReason = (redo: { readonly source: string; readonly reason: string }) =>
  redo.source === "return"
    ? CUSTOMER_RETURN_REASON_LABELS[redo.reason as CustomerReturnReason]
    : redo.reason;
const decodeJobProfitLines = Schema.decodeUnknownEffect(Schema.Array(JobProfitLine));
const decodeWasteLines = Schema.decodeUnknownEffect(Schema.Array(WasteLine));

/** The calendar of one machine over a report's range, day by day. */
type CalendarDays = ReadonlyArray<{
  readonly day: string;
  readonly hours: number;
  readonly catchUp: boolean;
}>;

/**
 * A machine's working hours over a range: every normal working day, and a catch-up day
 * (Monday, overtime) only when the machine ran on it.
 */
export const availableHours = (days: CalendarDays, worked: ReadonlySet<string>) =>
  round(
    days
      .filter((d) => isNormalDay(d) || (d.hours > 0 && worked.has(d.day)))
      .reduce((sum, d) => sum + d.hours, 0),
    2,
  );

/** The figures of booked lines that OEE needs. */
export type OeeLine = Pick<
  BookedLine,
  | "day"
  | "machineCode"
  | "machineDescription"
  | "goodQty"
  | "scrapQty"
  | "setupHours"
  | "runHours"
  | "downHours"
  | "runSpeed"
>;

const ratio = (value: number) => round(value, 4);

/**
 * One machine's OEE from its booked lines and its calendar, as rl-erp works it out
 * (legacy/js/modules/efficiency.js, `oee`), on RL One's bookings and working calendar:
 *
 * - Planned hours: the calendar's hours on each day the machine had setup, run or down
 *   hours booked (rl-erp: one paid shift per staffed day), the hours booked on a day the
 *   calendar has closed, and never less than all the hours booked. Days the machine stood
 *   unstaffed are left out, as operators run one machine at a time.
 * - Availability: (planned - down) / planned.
 * - Performance: good plus scrap at each operation's run speed over the run hours booked
 *   (rl-erp: units per run hour over the work centre's standard rate, its run time being
 *   logged time less an estimated setup; RL One books setup and run apart). Operations
 *   without a run speed are left out.
 * - Quality: good / (good + scrap).
 * - OEE: availability x performance, at most 1, x quality.
 */
export const machineOee = (
  lines: ReadonlyArray<OeeLine>,
  calendar: CalendarDays,
): Omit<MachineOee, "machineCode" | "machineDescription"> => {
  const hours = (l: OeeLine) => l.setupHours + l.runHours + l.downHours;
  const bookedByDay = new Map<string, number>();
  for (const l of lines) {
    if (hours(l) > 0) bookedByDay.set(l.day, (bookedByDay.get(l.day) ?? 0) + hours(l));
  }
  const calendarHours = new Map(calendar.map((d) => [d.day, d.hours]));
  let planned = 0;
  for (const [day, booked] of bookedByDay) {
    const scheduled = calendarHours.get(day) ?? 0;
    planned += scheduled > 0 ? scheduled : booked;
  }
  const sum = (pick: (l: OeeLine) => number) => lines.reduce((t, l) => t + pick(l), 0);
  const setupHours = sum((l) => l.setupHours);
  const runHours = sum((l) => l.runHours);
  const downHours = sum((l) => l.downHours);
  const goodQty = sum((l) => l.goodQty);
  const scrapQty = sum((l) => l.scrapQty);
  planned = Math.max(planned, setupHours + runHours + downHours);
  const timed = lines.filter((l) => l.runSpeed > 0);
  const standardRunHours = timed.reduce((t, l) => t + (l.goodQty + l.scrapQty) / l.runSpeed, 0);
  const timedRunHours = timed.reduce((t, l) => t + l.runHours, 0);
  const units = goodQty + scrapQty;
  const availability = planned > 0 ? Math.max(0, (planned - downHours) / planned) : null;
  const performance =
    timedRunHours > 0 && standardRunHours > 0 ? standardRunHours / timedRunHours : null;
  const quality = units > 0 ? Math.max(0, goodQty / units) : null;
  const oee =
    availability !== null && performance !== null && quality !== null
      ? availability * Math.min(1, performance) * quality
      : null;
  return {
    availableHours: availableHours(calendar, new Set(bookedByDay.keys())),
    daysWorked: bookedByDay.size,
    plannedHours: round(planned, 2),
    setupHours: round(setupHours, 2),
    runHours: round(runHours, 2),
    downHours: round(downHours, 2),
    goodQty,
    scrapQty,
    standardRunHours: round(standardRunHours, 2),
    availability: availability === null ? null : ratio(availability),
    performance: performance === null ? null : ratio(performance),
    quality: quality === null ? null : ratio(quality),
    oee: oee === null ? null : ratio(oee),
  };
};

/** The plant's OEE: each machine's weighted by its planned hours; null when none has one. */
export const plantOee = (machines: ReadonlyArray<MachineOee>): number | null => {
  const rated = machines.filter((m) => m.oee !== null);
  const planned = rated.reduce((t, m) => t + m.plannedHours, 0);
  return planned > 0
    ? ratio(rated.reduce((t, m) => t + (m.oee ?? 0) * m.plannedHours, 0) / planned)
    : null;
};

/**
 * Values booked lines (OrderlineBOX Production Valuation): per machine and job, standard
 * machine hours, crew hours (setup at one person unless `fullCrewInSetup`, run at the full
 * crew, as quoting costs an operation; docs/functional/01-sales-estimating.md), and those at
 * the machine's labour and fixed rates. Hand work booked by crew counts the crew that did it
 * and no setup (go-live questionnaire P10).
 */
export const valueLines = (
  lines: ReadonlyArray<BookedLine>,
  fullCrewInSetup: boolean,
): ReadonlyArray<ValuationLine> => {
  const byKey = new Map<string, ValuationLine>();
  for (const line of lines) {
    const key = `${line.machineCode}\u0000${line.woNo}`;
    const setupCrew = fullCrewInSetup ? Math.max(line.crew, 1) : 1;
    const labourHours = line.stdSetupHours * setupCrew + line.stdRunHours * line.crew;
    const machineHours = line.stdSetupHours + line.stdRunHours;
    const previous = byKey.get(key);
    byKey.set(key, {
      machineCode: line.machineCode,
      machineDescription: line.machineDescription,
      woNo: line.woNo,
      orderNo: line.orderNo,
      customerPo: line.customerPo,
      lineNo: line.lineNo,
      partNo: line.partNo,
      customerCode: line.customerCode,
      customerName: line.customerName,
      customerRef: line.customerRef,
      goodQty: (previous?.goodQty ?? 0) + line.goodQty,
      areaSqFt: (previous?.areaSqFt ?? 0) + line.areaSqFt,
      stdMachineHours: (previous?.stdMachineHours ?? 0) + machineHours,
      stdLabourHours: (previous?.stdLabourHours ?? 0) + labourHours,
      labourValue: (previous?.labourValue ?? 0) + labourHours * line.labourRate,
      fixedOverheadValue: (previous?.fixedOverheadValue ?? 0) + machineHours * line.fixedRate,
      noLabourRate: line.labourRate === 0,
    });
  }
  return [...byKey.values()]
    .map((v) => ({
      ...v,
      areaSqFt: round(v.areaSqFt, 1),
      stdMachineHours: round(v.stdMachineHours, 2),
      stdLabourHours: round(v.stdLabourHours, 2),
      labourValue: round(v.labourValue, 2),
      fixedOverheadValue: round(v.fixedOverheadValue, 2),
    }))
    .sort((a, b) => a.machineCode.localeCompare(b.machineCode) || a.woNo - b.woNo);
};

/**
 * The production reports, read from production bookings. A correction counts on the day,
 * and under the operator, of the booking it corrects (following chains of corrections), so
 * a past period's figures include every later correction to them.
 */
export class ProductionReportRepo extends Context.Service<
  ProductionReportRepo,
  {
    readonly report: (
      input: ProductionReportInput,
    ) => Effect.Effect<ReadonlyArray<ProductionReportLine>, ValidationFailed>;
    readonly efficiency: (
      input: ProductionEfficiencyInput,
    ) => Effect.Effect<ProductionEfficiency, ValidationFailed>;
    readonly valuation: (
      input: ProductionValuationInput,
    ) => Effect.Effect<ReadonlyArray<ValuationLine>, ValidationFailed>;
    /** What each job completed in the range sold for and cost (redacted by the handler). */
    readonly jobProfit: (
      input: JobProfitInput & { readonly viewerId: string },
    ) => Effect.Effect<ReadonlyArray<JobProfitLine>, ValidationFailed>;
    /** Material issued to jobs that make goods again, by job and week. */
    readonly redoCosts: (
      input: RedoCostsInput,
    ) => Effect.Effect<ReadonlyArray<RedoCostLine>, ValidationFailed>;
    /** Down hours by day, machine, reason and job, with their cost (redacted by the handler). */
    readonly downtime: (
      input: ProductionReportInput,
    ) => Effect.Effect<
      ReadonlyArray<DowntimeLine & { readonly downCost: number }>,
      ValidationFailed
    >;
    readonly waste: (
      input: ProductionReportInput,
    ) => Effect.Effect<ProductionWaste, ValidationFailed>;
    readonly oee: (input: ProductionReportInput) => Effect.Effect<ProductionOee, ValidationFailed>;
  }
>()("rl-one/production/ProductionReportRepo") {
  static readonly layer = Layer.effect(
    ProductionReportRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const calendar = yield* ProductionCalendar;

      const booked = Effect.fn("ProductionReportRepo.booked")(function* (input: {
        readonly from: IsoDate;
        readonly to: IsoDate;
        readonly machineCode?: string | undefined;
        readonly costCentreCode?: string | undefined;
      }) {
        yield* checkRange(input);
        const filters = [sql`true`];
        if (input.machineCode !== undefined) {
          filters.push(sql`o.machine_code = ${input.machineCode}`);
        }
        if (input.costCentreCode !== undefined) {
          filters.push(sql`m.cost_centre_code = ${input.costCentreCode}`);
        }
        const rows = yield* sql`
          WITH RECURSIVE tree AS (
            SELECT pb.id, pb.booked_at::date AS day, pb.operator_code, pb.crew_size
            FROM production_bookings pb
            WHERE pb.corrects_id IS NULL
              AND pb.booked_at >= ${input.from}::date
              AND pb.booked_at < ${input.to}::date + 1
            UNION ALL
            SELECT c.id, t.day, t.operator_code, t.crew_size
            FROM production_bookings c JOIN tree t ON c.corrects_id = t.id
          ),
          lines AS (
            SELECT t.day, t.operator_code, t.crew_size, pb.job_operation_id AS op_id,
                   sum(pb.good_qty) AS good_qty, sum(pb.scrap_qty) AS scrap_qty,
                   sum(pb.setup_hours) AS setup_hours, sum(pb.run_hours) AS run_hours,
                   sum(pb.down_hours) AS down_hours
            FROM tree t JOIN production_bookings pb ON pb.id = t.id
            GROUP BY t.day, t.operator_code, t.crew_size, pb.job_operation_id
          ),
          helped AS (
            SELECT day, operator_code, crew_size, op_id, array_agg(name ORDER BY name, code) AS names
            FROM (
              SELECT DISTINCT t.day, t.operator_code, t.crew_size, pt.job_operation_id AS op_id,
                     h.code, coalesce(nullif(h.description, ''), h.code) AS name
              FROM tree t
              JOIN production_timers pt ON pt.booking_id = t.id
              JOIN reference_codes h ON h.kind = 'operator' AND h.code = ANY(pt.helper_codes)) people
            GROUP BY day, operator_code, crew_size, op_id
          ),
          op_tree AS (
            SELECT pb.id AS root_id, pb.id
            FROM production_bookings pb
            WHERE pb.corrects_id IS NULL AND pb.crew_size IS NULL
              AND pb.job_operation_id IN (SELECT op_id FROM lines)
            UNION ALL
            SELECT t.root_id, c.id
            FROM production_bookings c JOIN op_tree t ON c.corrects_id = t.id
          ),
          -- A booking taken back in full is not the operation's first: its line is not shown.
          first_booking AS (
            SELECT DISTINCT ON (pb.job_operation_id)
                   pb.job_operation_id AS op_id, pb.booked_at::date AS day, pb.operator_code
            FROM production_bookings pb
            WHERE pb.id IN (
              SELECT t.root_id FROM op_tree t JOIN production_bookings b ON b.id = t.id
              GROUP BY t.root_id
              HAVING sum(b.good_qty) <> 0 OR sum(b.scrap_qty) <> 0 OR sum(b.setup_hours) <> 0
                  OR sum(b.run_hours) <> 0 OR sum(b.down_hours) <> 0)
            ORDER BY pb.job_operation_id, pb.booked_at, pb.id
          )
          SELECT l.day::text AS day, o.machine_code AS "machineCode",
                 m.description AS "machineDescription", m.cost_centre_code AS "costCentreCode",
                 l.operator_code AS "operatorCode", op.description AS "operatorName",
                 coalesce(hp.names, '{}') AS "helperNames", l.crew_size AS "crewSize",
                 o.wo_no AS "woNo", o.seq, o.operation_code AS "operationCode",
                 so.order_no AS "orderNo", sol.line_no AS "lineNo", p.part_no AS "partNo",
                 coalesce(nullif(sol.customer_po, ''), so.customer_po, '') AS "customerPo",
                 c.code AS "customerCode", c.name AS "customerName",
                 coalesce(v.customer_ref, '') AS "customerRef",
                 l.good_qty::float8 AS "goodQty", l.scrap_qty::float8 AS "scrapQty",
                 l.setup_hours::float8 AS "setupHours", l.run_hours::float8 AS "runHours",
                 l.down_hours::float8 AS "downHours",
                 -- Square sixteenths of an inch to square feet: / (16 x 16 x 144).
                 round(l.good_qty * ${sql.literal(BOX_BLANK_AREA)} / 36864.0, 1)::float8
                   AS "areaSqFt",
                 (CASE WHEN l.crew_size IS NULL AND fb.day = l.day
                            AND fb.operator_code IS NOT DISTINCT FROM l.operator_code
                       THEN o.setup_minutes / 60.0 ELSE 0 END)::float8 AS "stdSetupHours",
                 (CASE WHEN o.run_speed > 0 THEN l.good_qty / o.run_speed ELSE 0 END)::float8
                   AS "stdRunHours",
                 coalesce(l.crew_size, o.operators)::float8 AS crew,
                 m.labour_rate::float8 AS "labourRate",
                 m.fixed_rate::float8 AS "fixedRate",
                 coalesce(o.run_speed, 0)::float8 AS "runSpeed"
          FROM lines l
          JOIN job_operations o ON o.id = l.op_id
          JOIN machines m ON m.code = o.machine_code
          JOIN works_orders w ON w.wo_no = o.wo_no
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          LEFT JOIN specs s ON s.id = v.spec_id
          LEFT JOIN sales_order_lines sol ON sol.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          LEFT JOIN sales_orders so ON so.order_no = sol.order_no
          LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code,
                                                     s.customer_code)
          LEFT JOIN reference_codes op ON op.kind = 'operator' AND op.code = l.operator_code
          LEFT JOIN first_booking fb ON fb.op_id = l.op_id
          LEFT JOIN helped hp ON hp.op_id = l.op_id AND hp.day = l.day
            AND hp.operator_code IS NOT DISTINCT FROM l.operator_code
            AND hp.crew_size IS NOT DISTINCT FROM l.crew_size
          WHERE ${sql.and(filters)}
            AND (l.good_qty <> 0 OR l.scrap_qty <> 0 OR l.setup_hours <> 0
                 OR l.run_hours <> 0 OR l.down_hours <> 0)
          ORDER BY l.day, o.machine_code, l.operator_code NULLS LAST, o.wo_no, o.seq,
                   l.crew_size NULLS FIRST
        `.pipe(Effect.flatMap(decodeBookedLines), Effect.orDie);
        return rows;
      });

      const report = Effect.fn("ProductionReportRepo.report")(function* (
        input: ProductionReportInput,
      ) {
        const lines = yield* booked(input);
        return lines.map(reportLine);
      });

      const efficiency = Effect.fn("ProductionReportRepo.efficiency")(function* (
        input: ProductionEfficiencyInput,
      ) {
        // A crew's booking has no hours to set against the standard: counting the standard
        // hours it earned would lift every total it is in.
        const lines = (yield* booked(input)).filter((line) => line.crewSize === null);
        const codes = [...new Set(lines.map((l) => l.machineCode))].sort();
        const calendarDays = yield* calendar.daysByMachine(codes, input.from, input.to);
        const machines = codes.map((machineCode) => {
          const bookedDays = [
            ...new Set(lines.filter((l) => l.machineCode === machineCode).map((l) => l.day)),
          ];
          const byDay = new Map<string, number>(
            (calendarDays.get(machineCode) ?? []).map((d) => [d.day as string, d.hours]),
          );
          return {
            machineCode,
            // Catch-up days (Mondays, overtime) count as available only when the machine ran.
            availableHours: availableHours(
              calendarDays.get(machineCode) ?? [],
              new Set<string>(bookedDays),
            ),
            days: bookedDays.map((day) => ({ day, hours: byDay.get(day) ?? 0 })),
          };
        });
        const sorted = [...lines].sort(
          (a, b) =>
            a.machineCode.localeCompare(b.machineCode) ||
            a.day.localeCompare(b.day) ||
            a.woNo - b.woNo ||
            a.seq - b.seq,
        );
        return { lines: sorted.map(efficiencyLine), machines };
      });

      const valuation = Effect.fn("ProductionReportRepo.valuation")(function* (
        input: ProductionValuationInput,
      ) {
        const lines = yield* booked(input);
        return valueLines(lines, input.fullCrewInSetup ?? false);
      });

      /**
       * Bookings with down hours (or scrap), each with the reason of the booking it started
       * from: a correction carries its original's day, operator and reason.
       */
      const reasonTree = (input: ProductionReportInput, reason: "downtime" | "waste") => {
        const column =
          reason === "downtime" ? sql`pb.downtime_reason_code` : sql`pb.waste_reason_code`;
        return sql`
          WITH RECURSIVE tree AS (
            SELECT pb.id, pb.id AS root, pb.booked_at::date AS day, pb.operator_code,
                   ${column} AS reason
            FROM production_bookings pb
            WHERE pb.corrects_id IS NULL
              AND pb.booked_at >= ${input.from}::date
              AND pb.booked_at < ${input.to}::date + 1
            UNION ALL
            SELECT c.id, t.root, t.day, t.operator_code, t.reason
            FROM production_bookings c JOIN tree t ON c.corrects_id = t.id
          ),
          roots AS (
            SELECT t.root, t.day, t.operator_code, t.reason, pb.job_operation_id AS op_id,
                   sum(pb.down_hours) AS down_hours, sum(pb.scrap_qty) AS scrap_qty
            FROM tree t JOIN production_bookings pb ON pb.id = t.id
            GROUP BY t.root, t.day, t.operator_code, t.reason, pb.job_operation_id
          )`;
      };

      const machineFilter = (input: ProductionReportInput) =>
        input.machineCode === undefined ? sql`true` : sql`o.machine_code = ${input.machineCode}`;

      const downtime = Effect.fn("ProductionReportRepo.downtime")(function* (
        input: ProductionReportInput,
      ) {
        yield* checkRange(input);
        const rows = yield* sql`
          ${reasonTree(input, "downtime")},
          lines AS (
            SELECT day, operator_code, reason, op_id, sum(down_hours) AS down_hours,
                   count(*) FILTER (WHERE down_hours > 0) AS stops
            FROM roots GROUP BY day, operator_code, reason, op_id
          )
          SELECT l.day::text AS day, o.machine_code AS "machineCode",
                 m.description AS "machineDescription",
                 l.reason AS "reasonCode", r.description AS "reasonDescription",
                 l.operator_code AS "operatorCode", op.description AS "operatorName",
                 o.wo_no AS "woNo", o.seq, o.operation_code AS "operationCode",
                 coalesce(nullif(sol.customer_po, ''), so.customer_po, '') AS "customerPo",
                 p.part_no AS "partNo",
                 l.down_hours::float8 AS "downHours", l.stops::int AS stops,
                 round(l.down_hours * (m.labour_rate * greatest(o.operators, 1) + m.fixed_rate),
                       2)::float8 AS "downCost",
                 m.labour_rate = 0 AS "noLabourRate"
          FROM lines l
          JOIN job_operations o ON o.id = l.op_id
          JOIN machines m ON m.code = o.machine_code
          JOIN works_orders w ON w.wo_no = o.wo_no
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN sales_order_lines sol ON sol.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          LEFT JOIN sales_orders so ON so.order_no = sol.order_no
          LEFT JOIN reference_codes op ON op.kind = 'operator' AND op.code = l.operator_code
          LEFT JOIN reference_codes r ON r.kind = 'downtime_reason' AND r.code = l.reason
          WHERE ${machineFilter(input)} AND l.down_hours <> 0
          ORDER BY l.day, o.machine_code, l.reason NULLS LAST, l.operator_code NULLS LAST,
                   o.wo_no, o.seq
        `.pipe(Effect.flatMap(decodeDowntimeRows), Effect.orDie);
        return rows.map((row) => ({ ...row, day: row.day as IsoDate }));
      });

      const waste = Effect.fn("ProductionReportRepo.waste")(function* (
        input: ProductionReportInput,
      ) {
        yield* checkRange(input);
        const [lines, output] = yield* Effect.all([
          sql`
            ${reasonTree(input, "waste")},
            lines AS (
              SELECT day, operator_code, reason, op_id, sum(scrap_qty) AS scrap_qty
              FROM roots GROUP BY day, operator_code, reason, op_id
            )
            SELECT l.day::text AS day, o.machine_code AS "machineCode",
                   m.description AS "machineDescription",
                   l.reason AS "reasonCode", r.description AS "reasonDescription",
                   l.operator_code AS "operatorCode", op.description AS "operatorName",
                   o.wo_no AS "woNo", o.seq, o.operation_code AS "operationCode",
                   coalesce(nullif(sol.customer_po, ''), so.customer_po, '') AS "customerPo",
                   p.part_no AS "partNo", l.scrap_qty::float8 AS "scrapQty",
                   -- Square sixteenths of an inch to square feet: / (16 x 16 x 144).
                   round(l.scrap_qty * ${sql.literal(BOX_BLANK_AREA)} / 36864.0, 1)::float8
                     AS "scrapAreaSqFt"
            FROM lines l
            JOIN job_operations o ON o.id = l.op_id
            JOIN machines m ON m.code = o.machine_code
            JOIN works_orders w ON w.wo_no = o.wo_no
            JOIN parts p ON p.id = w.part_id
            LEFT JOIN sales_order_lines sol ON sol.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
            LEFT JOIN sales_orders so ON so.order_no = sol.order_no
            LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
            LEFT JOIN reference_codes op ON op.kind = 'operator' AND op.code = l.operator_code
            LEFT JOIN reference_codes r ON r.kind = 'waste_reason' AND r.code = l.reason
            WHERE ${machineFilter(input)} AND l.scrap_qty <> 0
            ORDER BY l.day, o.machine_code, l.reason NULLS LAST, l.operator_code NULLS LAST,
                     o.wo_no, o.seq
          `.pipe(Effect.flatMap(decodeWasteLines), Effect.orDie),
          booked(input),
        ]);
        const machines = new Map<
          string,
          { machineCode: string; machineDescription: string; goodQty: number; scrapQty: number }
        >();
        for (const l of output) {
          const m = machines.get(l.machineCode) ?? {
            machineCode: l.machineCode,
            machineDescription: l.machineDescription,
            goodQty: 0,
            scrapQty: 0,
          };
          m.goodQty += l.goodQty;
          m.scrapQty += l.scrapQty;
          machines.set(l.machineCode, m);
        }
        return {
          lines,
          machines: [...machines.values()].sort((a, b) =>
            a.machineCode.localeCompare(b.machineCode),
          ),
        };
      });

      const oee = Effect.fn("ProductionReportRepo.oee")(function* (input: ProductionReportInput) {
        // A crew's booking has no hours: it would add output with no time to make it in.
        const lines = (yield* booked(input)).filter((line) => line.crewSize === null);
        const codes = [...new Set(lines.map((l) => l.machineCode))].sort();
        const calendarDays = yield* calendar.daysByMachine(codes, input.from, input.to);
        const machines = codes.map((machineCode) => {
          const own = lines.filter((l) => l.machineCode === machineCode);
          return {
            machineCode,
            machineDescription: own[0]!.machineDescription,
            ...machineOee(own, calendarDays.get(machineCode) ?? []),
          };
        });
        return { machines, plantOee: plantOee(machines) };
      });

      const jobProfit = Effect.fn("ProductionReportRepo.jobProfit")(function* (
        input: JobProfitInput & { readonly viewerId: string },
      ) {
        yield* checkRange(input);
        const where = [
          // A line made by several jobs counts once, the day the last of them was completed.
          sql.literal(ALL_COMPLETE),
          sql`${sql.literal(ALL_COMPLETED_AT)} >= ${input.from}::date
              AND ${sql.literal(ALL_COMPLETED_AT)} < ${input.to}::date + 1`,
          sql.literal(IS_SOLD),
          ...(input.customerCode === undefined ? [] : [sql`c.code = ${input.customerCode}`]),
          ...followFilters(sql, input, { customer: "c.code", order: "so.order_no" }),
        ];
        return yield* sql`
          SELECT j.*, nullif(j.material + j.labour + j.outwork + j.landed, 0) AS "actualCost"
          FROM (
            SELECT w.wo_no AS "woNo", ${sql.literal(ALL_COMPLETED_AT)}::date::text AS "completedOn",
                   c.code AS "customerCode", c.name AS "customerName",
                   c.rep_code AS "repCode", rep.description AS "repName",
                   so.order_no AS "orderNo", l.line_no AS "lineNo", p.part_no AS "partNo",
                   l.description, ${sql.literal(SOLD_QTY)}::float8 AS "soldQty",
                   l.status = 'complete' AS shipped,
                   round(${sql.literal(SALES_VALUE)}, 2)::float8 AS sales,
                   round(${sql.literal(QUOTED_COST)}, 2)::float8 AS "quotedCost",
                   round(${sql.literal(withSplits(MATERIAL_COST))}, 2)::float8 AS material,
                   round(${sql.literal(withSplits(LABOUR_COST))}, 2)::float8 AS labour,
                   ${sql.literal(NO_RATE_MACHINES)} AS "noRateMachines",
                   round(${sql.literal(withSplits(OUTWORK_COST))}, 2)::float8 AS outwork,
                   round(${sql.literal(withSplits(LANDED_COST))}, 2)::float8 AS landed
            FROM works_orders w
            JOIN sales_order_lines l ON l.id = w.sales_order_line_id
            JOIN sales_orders so ON so.order_no = l.order_no
            JOIN customers c ON c.code = so.customer_code
            JOIN parts p ON p.id = w.part_id
            LEFT JOIN reference_codes rep ON rep.kind = 'rep' AND rep.code = c.rep_code
            WHERE ${sql.and(where)}
          ) j
          ORDER BY j."completedOn", j."woNo"
        `.pipe(Effect.flatMap(decodeJobProfitLines), Effect.orDie);
      });

      const redoCosts = Effect.fn("ProductionReportRepo.redoCosts")(function* (
        input: RedoCostsInput,
      ) {
        yield* checkRange(input);
        const rows = yield* sql`
          WITH redo AS (
            SELECT r.*, w.status, w.part_id, w.quantity, w.created_at::date AS raised_on
            FROM ${sql.literal(REDO_JOBS)} r
            JOIN works_orders w ON w.wo_no = r.wo_no
            ${input.customerCode === undefined ? sql`` : sql`WHERE r.customer_code = ${input.customerCode}`}
          ),
          issued AS (
            SELECT i.wo_no, date_trunc('week', i.issued_at)::date AS week_of,
                   sum(i.quantity * i.unit_cost) AS material
            FROM material_issues i JOIN redo ON redo.wo_no = i.wo_no
            WHERE i.issued_at >= ${input.from}::date AND i.issued_at < ${input.to}::date + 1
            GROUP BY i.wo_no, date_trunc('week', i.issued_at)::date
          ),
          weeks AS (
            SELECT wo_no, week_of, material FROM issued
            UNION ALL
            SELECT wo_no, date_trunc('week', raised_on)::date, 0 FROM redo
            WHERE raised_on BETWEEN ${input.from}::date AND ${input.to}::date
              AND status <> 'cancelled'
              AND NOT EXISTS (SELECT 1 FROM issued WHERE issued.wo_no = redo.wo_no)
          )
          SELECT weeks.week_of::text AS "weekOf", redo.wo_no AS "woNo", redo.status,
                 redo.raised_on::text AS "raisedOn", redo.source, redo.source_no AS "sourceNo",
                 redo.reason, redo.customer_code AS "customerCode", c.name AS "customerName",
                 redo.original_order_no AS "originalOrderNo",
                 redo.original_wo_no AS "originalWoNo", p.part_no AS "partNo",
                 p.description, redo.quantity::float8 AS quantity,
                 round(weeks.material, 2)::float8 AS material
          FROM weeks
          JOIN redo ON redo.wo_no = weeks.wo_no
          JOIN customers c ON c.code = redo.customer_code
          JOIN parts p ON p.id = redo.part_id
          ORDER BY weeks.week_of, redo.wo_no
        `.pipe(Effect.flatMap(decodeRedoCosts), Effect.orDie);
        return rows.map((line) => ({ ...line, reason: redoReason(line) }));
      });

      return ProductionReportRepo.of({
        report,
        efficiency,
        valuation,
        jobProfit,
        redoCosts,
        downtime,
        waste,
        oee,
      });
    }),
  );
}
