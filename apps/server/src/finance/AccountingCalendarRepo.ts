import {
  type AccountingCalendar,
  AccountingPeriod,
  AccountingPeriodEvent,
  AccountingYear,
  businessDate,
  type CreateAccountingYearPayload,
  dateText,
  type IsoDate,
  type PlannedPeriod,
  periodName,
  periodSpan,
  planPeriods,
  type SaveAccountingYearPayload,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { actorId } from "../shared/Actor.ts";
import { atOnce } from "../shared/atOnce.ts";
import { invalid, invalidState } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { requireRecord } from "../shared/sqlParts.ts";
import { periodLabel } from "./periods.ts";

const { editable: _editable, periods: _periods, ...yearFields } = AccountingYear.fields;
const { status: _status, ...periodFields } = AccountingPeriod.fields;
const YearRow = Schema.Struct(yearFields);
const PointRow = Schema.Struct({ yearNo: Schema.Int, periodNo: Schema.Int });
type Point = typeof PointRow.Type;
const readYears = rowsAs(YearRow);
const readPeriods = rowsOf(periodFields);
const readPoints = rowsAs(PointRow);
const readNamed = rowsOf({ ...PointRow.fields, startsOn: Schema.String, endsOn: Schema.String });
const readLeft = rowsOf({
  pending: Schema.Int,
  unposted: Schema.Int,
  supplierUnposted: Schema.Int,
});
const readEvents = rowsAs(AccountingPeriodEvent);
const readCounts = rowsOf({ count: Schema.Int });

const plusDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const before = (a: Point, b: Point) =>
  a.yearNo < b.yearNo || (a.yearNo === b.yearNo && a.periodNo < b.periodNo);

/** The year that follows `last`, shaped the same: `weeks` are its periods' weeks. */
const yearAfter = (
  last: typeof YearRow.Type,
  yearNo: number,
  weeks: ReadonlyArray<number>,
): SaveAccountingYearPayload => ({
  yearNo,
  structure: last.structure,
  beginsOn: plusDays(last.endsOn, 1) as IsoDate,
  ...(last.structure === "weeks"
    ? {
        periodWeeks: weeks,
        ...(last.week1Year === null ? {} : { week1Year: last.week1Year + 1 }),
        ...(last.week1No === null ? {} : { week1No: last.week1No }),
      }
    : {}),
});

/** Its number, first day and last, for the question asked before it is made. */
const proposedYear = (input: SaveAccountingYearPayload) => {
  const periods = planPeriods(input.structure, input.beginsOn, input.periodWeeks);
  const last = typeof periods === "string" ? undefined : periods.at(-1);
  return last === undefined
    ? null
    : { yearNo: input.yearNo, beginsOn: input.beginsOn, endsOn: last.endsOn as IsoDate };
};

const refuseYear = (yearNo: number | string, message: string) =>
  invalidState("AccountYear", yearNo, message);
const refusePeriod = (yearNo: number, periodNo: number, message: string) =>
  invalidState("AccountingPeriod", periodLabel(yearNo, periodNo), message);

/**
 * The accounting calendar (UTLm009, UTLm009a) and period end (SOPs010). Every write takes
 * one advisory lock, so two people changing the calendar wait for each other.
 */
export class AccountingCalendarRepo extends Context.Service<AccountingCalendarRepo>()(
  "rl-one/finance/AccountingCalendarRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const lockCalendar = sql`SELECT pg_advisory_xact_lock(hashtext('accounting_calendar'))`.pipe(
        Effect.asVoid,
        Effect.orDie,
      );

      const currentPoint = sql`
        SELECT year_no AS "yearNo", period_no AS "periodNo" FROM accounting_current_period
      `.pipe(
        readPoints,
        Effect.map((rows) => rows[0] ?? null),
      );

      /**
       * What a period ending on `endsOn` still leaves to do: sales invoices not issued, which
       * would go into the next one, and those issued and supplier invoices accounting has not
       * keyed. By date, so nothing older left behind is missed.
       */
      const leftBehind = (endsOn: Statement.Fragment) =>
        sql`
          SELECT (SELECT count(*)::int FROM invoices
                  WHERE status = 'pending' AND invoice_date <= ${endsOn}) AS pending,
                 (SELECT count(*)::int FROM invoices
                  WHERE status = 'issued' AND invoice_date <= ${endsOn}) AS unposted,
                 (SELECT count(*)::int FROM purchase_invoices
                  WHERE status = 'entered' AND accounting_date <= ${endsOn}) AS "supplierUnposted"
        `.pipe(
          readLeft,
          Effect.map((rows) => rows[0]!),
        );

      const selectYears = sql`
        SELECT year_no AS "yearNo", structure, begins_on::text AS "beginsOn",
               ends_on::text AS "endsOn", week1_year AS "week1Year", week1_no AS "week1No"
        FROM accounting_years
      `;

      const get: Effect.Effect<AccountingCalendar> = Effect.gen(function* () {
        const [years, periods, point, events] = yield* atOnce([
          sql`${selectYears} ORDER BY year_no`.pipe(readYears),
          sql`
            SELECT p.year_no AS "yearNo", p.period_no AS "periodNo",
                   p.starts_on::text AS "startsOn", p.ends_on::text AS "endsOn", p.weeks,
                   pc.closed_at AS "closedAt", u.name AS "closedBy",
                   (SELECT count(*)::int FROM invoices i
                    WHERE i.period_year_no = p.year_no AND i.period_no = p.period_no
                      AND i.status = 'issued') AS unposted,
                   (SELECT count(*)::int FROM purchase_invoices pi
                    WHERE pi.status = 'entered'
                      AND pi.accounting_date BETWEEN p.starts_on AND p.ends_on) AS "supplierUnposted"
            FROM accounting_periods p
            LEFT JOIN LATERAL (
              SELECT closed_at, closed_by FROM accounting_period_closes
              WHERE year_no = p.year_no AND period_no = p.period_no
                AND (p.year_no, p.period_no) < (SELECT year_no, period_no
                                                FROM accounting_current_period)
              ORDER BY closed_at DESC, id DESC LIMIT 1
            ) pc ON true
            LEFT JOIN auth_user u ON u.id = pc.closed_by
            ORDER BY p.year_no, p.period_no
          `.pipe(readPeriods),
          currentPoint,
          sql`
            SELECT e.*, u.name AS by FROM (
              SELECT year_no AS "yearNo", period_no AS "periodNo", 'closed' AS kind,
                     closed_at AS at, closed_by AS by_id, '' AS reason
              FROM accounting_period_closes
              UNION ALL
              SELECT year_no, period_no, 'reopened', reopened_at, reopened_by, reason
              FROM accounting_period_reopens
            ) e LEFT JOIN auth_user u ON u.id = e.by_id
            ORDER BY e.at DESC, e.kind DESC
          `.pipe(readEvents),
        ]);
        const all = periods.map((row): AccountingPeriod => {
          const status =
            point === null || before(point, row)
              ? "future"
              : before(row, point)
                ? "closed"
                : "current";
          return { ...row, status };
        });
        const current = all.find((p) => p.status === "current") ?? null;
        const last = years.at(-1);
        const nextYear =
          last === undefined || last.yearNo + 101 > 9999
            ? null
            : proposedYear(
                yearAfter(
                  last,
                  last.yearNo + 101,
                  periods.filter((p) => p.yearNo === last.yearNo).map((p) => p.weeks ?? 0),
                ),
              );
        const left =
          current === null
            ? { pending: 0, unposted: 0, supplierUnposted: 0 }
            : yield* leftBehind(sql`${current.endsOn}::date`);
        return {
          years: years.map((year) => {
            const own = all.filter((p) => p.yearNo === year.yearNo);
            return { ...year, editable: own.every((p) => p.status !== "closed"), periods: own };
          }),
          current,
          next: current && (all[all.indexOf(current) + 1] ?? null),
          nextYearNo: nextYear?.yearNo ?? null,
          nextYear,
          pendingInCurrent: left.pending,
          unpostedInCurrent: left.unposted,
          supplierUnpostedInCurrent: left.supplierUnposted,
          lastClosed: all.findLast((p) => p.status === "closed") ?? null,
          events,
        };
      }).pipe(Effect.withSpan("AccountingCalendarRepo.get"));

      /** The checks every year must pass against the others, before it is written. */
      const checkPlacement = Effect.fn("AccountingCalendarRepo.checkPlacement")(function* (
        yearNo: number,
        beginsOn: string,
        endsOn: string,
      ) {
        const [overlap] = yield* sql`
          SELECT year_no AS "yearNo", 1 AS "periodNo" FROM accounting_years
          WHERE year_no <> ${yearNo}
            AND begins_on <= ${endsOn}::date AND ends_on >= ${beginsOn}::date
          ORDER BY year_no LIMIT 1
        `.pipe(readPoints);
        if (overlap) {
          return yield* invalid(
            `Year ${yearNo} (${dateText(beginsOn)} to ${dateText(endsOn)}) overlaps year ${overlap.yearNo}`,
          );
        }
        const [outOfOrder] = yield* sql`
          SELECT year_no AS "yearNo", 1 AS "periodNo" FROM accounting_years
          WHERE (year_no < ${yearNo} AND begins_on > ${beginsOn}::date)
             OR (year_no > ${yearNo} AND begins_on < ${beginsOn}::date)
          ORDER BY year_no LIMIT 1
        `.pipe(readPoints);
        if (outOfOrder) {
          return yield* invalid(
            `Year numbers follow the dates: year ${yearNo} cannot begin on ${dateText(beginsOn)} beside year ${outOfOrder.yearNo}`,
          );
        }
      });

      const plan = Effect.fnUntraced(function* (input: SaveAccountingYearPayload) {
        if (
          input.structure === "months" &&
          (input.week1Year !== undefined || input.week1No !== undefined)
        ) {
          return yield* invalid("A year of calendar months has no week numbers");
        }
        const periods = planPeriods(input.structure, input.beginsOn, input.periodWeeks);
        return typeof periods === "string" ? yield* invalid(periods) : periods;
      });

      const writePeriods = (yearNo: number, periods: ReadonlyArray<PlannedPeriod>) =>
        Effect.gen(function* () {
          for (const p of periods) {
            yield* sql`
              INSERT INTO accounting_periods (year_no, period_no, starts_on, ends_on, weeks)
              VALUES (${yearNo}, ${p.periodNo}, ${p.startsOn}::date, ${p.endsOn}::date, ${p.weeks})
              ON CONFLICT (year_no, period_no) DO UPDATE
              SET starts_on = excluded.starts_on, ends_on = excluded.ends_on,
                  weeks = excluded.weeks
            `;
          }
          yield* sql`
            DELETE FROM accounting_periods
            WHERE year_no = ${yearNo} AND period_no > ${periods.length}
          `;
        }).pipe(Effect.orDie);

      /**
       * Invoices issued before there was a year for them take the period of their date, so a
       * period end counts them and they post where the period matches. So do those that were put in
       * an open period of an earlier year for want of this one, as they all were until 2027. Waits
       * for any invoice being issued now (`assignPeriods`), which could not see this year yet.
       */
      const fileInvoices = (yearNo: number) =>
        Effect.gen(function* () {
          yield* sql`SELECT 1 FROM accounting_current_period FOR UPDATE`;
          yield* sql`
            UPDATE invoices i SET period_year_no = p.year_no, period_no = p.period_no
            FROM accounting_periods p, accounting_current_period c
            WHERE p.year_no = ${yearNo}
              AND (i.period_no IS NULL
                   OR (i.period_year_no < ${yearNo}
                       AND (i.period_year_no, i.period_no) >= (c.year_no, c.period_no)))
              AND i.status IN ('issued', 'posted')
              AND i.invoice_date BETWEEN p.starts_on AND p.ends_on
          `;
        }).pipe(Effect.orDie);

      const insertYear = (
        input: CreateAccountingYearPayload,
        periods: ReadonlyArray<PlannedPeriod>,
      ) =>
        Effect.gen(function* () {
          const point = yield* currentPoint;
          const firstOpen = input.firstOpenPeriodNo ?? 1;
          if (point === null && firstOpen > periods.length) {
            return yield* invalid(
              `Year ${input.yearNo} has ${periods.length} periods: open it from one of them`,
            );
          }
          const opensOn = periods[firstOpen - 1]?.startsOn;
          if (point === null && opensOn !== undefined && opensOn > businessDate()) {
            return yield* invalid(
              `The first open period starts on ${dateText(opensOn)}, after today, so nothing could be issued until then: begin the year on or before today`,
            );
          }
          // What saving it closes: in the first year the periods before the first open one, later on
          // all of a year put in before the current period.
          const closes = periods.filter((p) =>
            point === null
              ? p.periodNo < firstOpen
              : before({ yearNo: input.yearNo, periodNo: p.periodNo }, point),
          );
          if (closes.length !== (input.closes ?? 0)) {
            return yield* invalid(
              closes.length === 0
                ? "Saving this year closes no period: look at it again"
                : `Saving this year closes ${periodSpan(closes)}: nothing dated in ${closes.length === 1 ? "it" : "them"} can be issued, billed or changed afterwards. Agree to closing ${closes.length === 1 ? "it" : `all ${closes.length}`} first`,
            );
          }
          const endsOn = periods.at(-1)!.endsOn;
          yield* checkPlacement(input.yearNo, input.beginsOn, endsOn);
          yield* sql`
            INSERT INTO accounting_years (year_no, structure, begins_on, ends_on, week1_year,
                                          week1_no, created_by)
            VALUES (${input.yearNo}, ${input.structure}, ${input.beginsOn}::date,
                    ${endsOn}::date, ${input.week1Year ?? null}, ${input.week1No ?? null},
                    ${yield* actorId})
          `.pipe(Effect.orDie);
          yield* writePeriods(input.yearNo, periods);
          // The first year sets the current period.
          if (point === null) {
            yield* sql`
              INSERT INTO accounting_current_period (year_no, period_no)
              VALUES (${input.yearNo}, ${firstOpen})
            `.pipe(Effect.orDie);
          }
          yield* fileInvoices(input.yearNo);
        });

      /** A change to the calendar, saved whole, and the calendar after it. */
      const saved = <E, R>(change: Effect.Effect<void, E, R>) =>
        lockCalendar.pipe(Effect.andThen(change), atomic(sql), Effect.andThen(get));

      const create = Effect.fn("AccountingCalendarRepo.create")(function* (
        input: CreateAccountingYearPayload,
      ) {
        const periods = yield* plan(input);
        return yield* saved(
          Effect.gen(function* () {
            const taken = yield* sql`
              SELECT 1 FROM accounting_years WHERE year_no = ${input.yearNo}
            `;
            if (taken.length > 0) {
              return yield* invalid(`Account year ${input.yearNo} already exists`);
            }
            yield* insertYear(input, periods);
          }),
        );
      });

      const update = Effect.fn("AccountingCalendarRepo.update")(function* (
        input: SaveAccountingYearPayload,
      ) {
        const { yearNo } = input;
        const periods = yield* plan(input);
        return yield* saved(
          Effect.gen(function* () {
            yield* requireRecord(sql, "AccountYear", ["accounting_years", "year_no"], yearNo);
            const point = yield* currentPoint;
            if (point !== null && before({ yearNo, periodNo: 1 }, point)) {
              return yield* refuseYear(
                yearNo,
                `Year ${yearNo} has closed periods, so it can no longer be changed`,
              );
            }
            const [used] = yield* sql`
              SELECT count(*)::int AS count FROM invoices
              WHERE period_year_no = ${yearNo} AND period_no > ${periods.length}
            `.pipe(readCounts);
            if (used!.count > 0) {
              return yield* refuseYear(
                yearNo,
                `Invoices are already in periods after ${periods.length}, so year ${yearNo} needs at least as many periods`,
              );
            }
            const endsOn = periods.at(-1)!.endsOn;
            yield* checkPlacement(yearNo, input.beginsOn, endsOn);
            yield* sql`
              UPDATE accounting_years
              SET structure = ${input.structure}, begins_on = ${input.beginsOn}::date,
                  ends_on = ${endsOn}::date, week1_year = ${input.week1Year ?? null},
                  week1_no = ${input.week1No ?? null}, updated_by = ${yield* actorId},
                  updated_at = now()
              WHERE year_no = ${yearNo}
            `;
            yield* writePeriods(yearNo, periods);
            yield* fileInvoices(yearNo);
          }),
        );
      });

      const createNext = Effect.fn("AccountingCalendarRepo.createNext")(function* (
        yearNo: number | undefined,
      ) {
        const [last] = yield* sql`${selectYears} ORDER BY year_no DESC LIMIT 1`.pipe(readYears);
        if (!last) {
          return yield* refuseYear(
            "first",
            "There is no account year to follow yet: create the first one",
          );
        }
        const nextNo = yearNo ?? last.yearNo + 101;
        if (nextNo <= last.yearNo || nextNo > 9999) {
          return yield* invalid(`The next year's number must come after ${last.yearNo}`);
        }
        const weeks =
          last.structure === "weeks"
            ? yield* sql`
                SELECT weeks AS count FROM accounting_periods
                WHERE year_no = ${last.yearNo} ORDER BY period_no
              `.pipe(readCounts)
            : [];
        const input = yearAfter(
          last,
          nextNo,
          weeks.map((w) => w.count),
        );
        yield* insertYear(input, yield* plan(input));
      }, saved);

      const close = Effect.fn("AccountingCalendarRepo.close")(function* (
        yearNo: number,
        periodNo: number,
      ) {
        const refuse = (message: string) => refusePeriod(yearNo, periodNo, message);
        const name = `Period ${periodLabel(yearNo, periodNo)}`;
        const [point] = yield* sql`
          SELECT year_no AS "yearNo", period_no AS "periodNo"
          FROM accounting_current_period FOR UPDATE
        `.pipe(readPoints);
        if (!point) {
          return yield* refuse(
            "There is no accounting calendar yet: create the first account year",
          );
        }
        if (point.yearNo !== yearNo || point.periodNo !== periodNo) {
          return yield* refuse(
            `${name} is not the current period; the current period is ${periodLabel(point.yearNo, point.periodNo)}`,
          );
        }
        const [next] = yield* sql`
          SELECT year_no AS "yearNo", period_no AS "periodNo" FROM accounting_periods
          WHERE (year_no, period_no) > (${yearNo}, ${periodNo})
          ORDER BY year_no, period_no LIMIT 1
        `.pipe(readPoints);
        if (!next) {
          return yield* refuse(
            `${name} is the last one in the calendar: create next year's calendar first`,
          );
        }
        const left = yield* leftBehind(sql`(
          SELECT ends_on FROM accounting_periods
          WHERE year_no = ${yearNo} AND period_no = ${periodNo})`);
        yield* sql`
          INSERT INTO accounting_period_closes (year_no, period_no, closed_by, unposted_count,
                                                pending_count, supplier_unposted_count)
          VALUES (${yearNo}, ${periodNo}, ${yield* actorId}, ${left.unposted},
                  ${left.pending}, ${left.supplierUnposted})
        `;
        yield* sql`
          UPDATE accounting_current_period
          SET year_no = ${next.yearNo}, period_no = ${next.periodNo}
        `;
      }, saved);

      const reopen = Effect.fn("AccountingCalendarRepo.reopen")(function* (
        yearNo: number,
        periodNo: number,
        reason: string,
      ) {
        yield* sql`SELECT 1 FROM accounting_current_period FOR UPDATE`;
        const [last] = yield* sql`
          SELECT p.year_no AS "yearNo", p.period_no AS "periodNo",
                 p.starts_on::text AS "startsOn", p.ends_on::text AS "endsOn"
          FROM accounting_periods p, accounting_current_period c
          WHERE (p.year_no, p.period_no) < (c.year_no, c.period_no)
          ORDER BY p.year_no DESC, p.period_no DESC LIMIT 1
        `.pipe(readNamed);
        if (last?.yearNo !== yearNo || last.periodNo !== periodNo) {
          return yield* refusePeriod(
            yearNo,
            periodNo,
            last
              ? `Only the last closed period can be opened again, which is ${periodName(last)}: open that one first`
              : "No period is closed",
          );
        }
        yield* sql`
          INSERT INTO accounting_period_reopens (year_no, period_no, reason, reopened_by)
          VALUES (${yearNo}, ${periodNo}, ${reason}, ${yield* actorId})
        `;
        yield* sql`
          UPDATE accounting_current_period SET year_no = ${yearNo}, period_no = ${periodNo}
        `;
      }, saved);

      return { get, create, update, createNext, close, reopen };
    }),
  },
) {
  static readonly layer = Layer.effect(AccountingCalendarRepo, AccountingCalendarRepo.make);
}
