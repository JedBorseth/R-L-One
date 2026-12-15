import {
  EfficiencyLine,
  type IsoDate,
  PRODUCTION_REPORT_MAX_DAYS,
  type ProductionEfficiency,
  type ProductionEfficiencyInput,
  type ProductionReportInput,
  type ProductionReportLine,
  type ProductionValuationInput,
  ValidationFailed,
  type ValuationLine,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { daysBetween, isNormalDay, ProductionCalendar } from "./Calendar.ts";

/** A booked line with what the reports need beyond the Production Report's columns. */
const BookedLine = Schema.Struct({
  ...EfficiencyLine.fields,
  /** The crew booked, else the operation's. */
  crew: Schema.Number,
  labourRate: Schema.Number,
  fixedRate: Schema.Number,
});
type BookedLine = typeof BookedLine.Type;
const decodeBookedLines = Schema.decodeUnknownEffect(Schema.Array(BookedLine));

const round = (value: number, places: number) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

const checkRange = (input: { readonly from: IsoDate; readonly to: IsoDate }) => {
  const days = daysBetween(input.from, input.to);
  if (days < 0) return Effect.fail(new ValidationFailed({ message: "`to` is before `from`" }));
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
  ...line
}: BookedLine): ProductionReportLine => line;

const efficiencyLine = ({
  crew: _c,
  labourRate: _l,
  fixedRate: _f,
  ...line
}: BookedLine): EfficiencyLine => line;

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
          first_booking AS (
            SELECT DISTINCT ON (pb.job_operation_id)
                   pb.job_operation_id AS op_id, pb.booked_at::date AS day, pb.operator_code
            FROM production_bookings pb
            WHERE pb.corrects_id IS NULL AND pb.crew_size IS NULL
              AND pb.job_operation_id IN (SELECT op_id FROM lines)
            ORDER BY pb.job_operation_id, pb.booked_at, pb.id
          )
          SELECT l.day::text AS day, o.machine_code AS "machineCode",
                 m.description AS "machineDescription", m.cost_centre_code AS "costCentreCode",
                 l.operator_code AS "operatorCode", op.description AS "operatorName",
                 l.crew_size AS "crewSize",
                 o.wo_no AS "woNo", o.seq, o.operation_code AS "operationCode",
                 so.order_no AS "orderNo", sol.line_no AS "lineNo", p.part_no AS "partNo",
                 coalesce(nullif(sol.customer_po, ''), so.customer_po, '') AS "customerPo",
                 c.code AS "customerCode", c.name AS "customerName",
                 coalesce(v.customer_ref, '') AS "customerRef",
                 l.good_qty::float8 AS "goodQty", l.scrap_qty::float8 AS "scrapQty",
                 l.setup_hours::float8 AS "setupHours", l.run_hours::float8 AS "runHours",
                 l.down_hours::float8 AS "downHours",
                 -- Square sixteenths of an inch to square feet: / (16 x 16 x 144).
                 round(l.good_qty * coalesce(v.blank_width_16ths, 0)
                       * coalesce(v.blank_length_16ths, 0) / 36864.0, 1)::float8
                   AS "areaSqFt",
                 (CASE WHEN l.crew_size IS NULL AND fb.day = l.day
                            AND fb.operator_code IS NOT DISTINCT FROM l.operator_code
                       THEN o.setup_minutes / 60.0 ELSE 0 END)::float8 AS "stdSetupHours",
                 (CASE WHEN o.run_speed > 0 THEN l.good_qty / o.run_speed ELSE 0 END)::float8
                   AS "stdRunHours",
                 coalesce(l.crew_size, o.operators)::float8 AS crew,
                 m.labour_rate::float8 AS "labourRate",
                 m.fixed_rate::float8 AS "fixedRate"
          FROM lines l
          JOIN job_operations o ON o.id = l.op_id
          JOIN machines m ON m.code = o.machine_code
          JOIN works_orders w ON w.wo_no = o.wo_no
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN specs s ON s.id = v.spec_id
          LEFT JOIN sales_order_lines sol ON sol.id = w.sales_order_line_id
          LEFT JOIN sales_orders so ON so.order_no = sol.order_no
          LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code,
                                                     s.customer_code)
          LEFT JOIN reference_codes op ON op.kind = 'operator' AND op.code = l.operator_code
          LEFT JOIN first_booking fb ON fb.op_id = l.op_id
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
          const booked = new Set<string>(bookedDays);
          const byDay = new Map<string, number>(
            (calendarDays.get(machineCode) ?? []).map((d) => [d.day as string, d.hours]),
          );
          // Catch-up days (Mondays, overtime) count as available only when the machine ran.
          const available = (calendarDays.get(machineCode) ?? []).filter(
            (d) => isNormalDay(d) || (d.hours > 0 && booked.has(d.day)),
          );
          return {
            machineCode,
            availableHours: round(
              available.reduce((sum, d) => sum + d.hours, 0),
              2,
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

      return ProductionReportRepo.of({ report, efficiency, valuation });
    }),
  );
}
