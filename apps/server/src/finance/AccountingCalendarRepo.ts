import {
  type AccountingCalendar,
  type AccountingPeriod,
  type AccountingYear,
  type AccountYearStructure,
  businessDate,
  type CurrentUser,
  dateText,
  InvalidState,
  type IsoDate,
  NotFound,
  type SaveAccountingYearPayload,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { actorId } from "../shared/Actor.ts";
import { periodLabel } from "./periods.ts";

const YearRow = Schema.Struct({
  yearNo: Schema.Int,
  structure: Schema.Literals(["weeks", "months"]),
  beginsOn: Schema.String,
  endsOn: Schema.String,
  week1Year: Schema.NullOr(Schema.Int),
  week1No: Schema.NullOr(Schema.Int),
});
const PeriodRow = Schema.Struct({
  yearNo: Schema.Int,
  periodNo: Schema.Int,
  startsOn: Schema.String,
  endsOn: Schema.String,
  weeks: Schema.NullOr(Schema.Int),
  closedAt: Schema.NullOr(Schema.Date),
  closedBy: Schema.NullOr(Schema.String),
  unposted: Schema.Int,
  supplierUnposted: Schema.Int,
});
const LeftRow = Schema.Struct({ pending: Schema.Int, supplierUnposted: Schema.Int });
const PointRow = Schema.Struct({ yearNo: Schema.Int, periodNo: Schema.Int });
const decodeYears = Schema.decodeUnknownEffect(Schema.Array(YearRow));
const decodePeriods = Schema.decodeUnknownEffect(Schema.Array(PeriodRow));
const decodePoints = Schema.decodeUnknownEffect(Schema.Array(PointRow));
const decodeLeft = Schema.decodeUnknownEffect(Schema.Array(LeftRow));
const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ count: Schema.Int })));

/** A period's first and last day, worked out from the year's shape. */
export interface PlannedPeriod {
  readonly periodNo: number;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly weeks: number | null;
}

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);
const plusDays = (iso: string, days: number) => {
  const date = toDate(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
};
const plusMonths = (iso: string, months: number) => {
  const date = toDate(iso);
  return toIso(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1)));
};

/**
 * The periods of an account year: whole weeks from `beginsOn` (each period's weeks in
 * turn), or twelve calendar months from the first of a month.
 */
export const planPeriods = (
  structure: AccountYearStructure,
  beginsOn: string,
  periodWeeks: ReadonlyArray<number> | undefined,
): ReadonlyArray<PlannedPeriod> | string => {
  if (structure === "months") {
    if (periodWeeks !== undefined) return "A year of calendar months has no weeks per period";
    if (!beginsOn.endsWith("-01")) return "A year of calendar months begins on the 1st of a month";
    return Array.from({ length: 12 }, (_, i) => ({
      periodNo: i + 1,
      startsOn: plusMonths(beginsOn, i),
      endsOn: plusDays(plusMonths(beginsOn, i + 1), -1),
      weeks: null,
    }));
  }
  if (periodWeeks === undefined || periodWeeks.length === 0) {
    return "Give the number of weeks in each period";
  }
  const total = periodWeeks.reduce((sum, w) => sum + w, 0);
  if (total > 53) return `The periods add up to ${total} weeks; a year has at most 53`;
  let start = beginsOn;
  return periodWeeks.map((weeks, i) => {
    const period = {
      periodNo: i + 1,
      startsOn: start,
      endsOn: plusDays(start, weeks * 7 - 1),
      weeks,
    };
    start = plusDays(start, weeks * 7);
    return period;
  });
};

const before = (a: { yearNo: number; periodNo: number }, b: { yearNo: number; periodNo: number }) =>
  a.yearNo < b.yearNo || (a.yearNo === b.yearNo && a.periodNo < b.periodNo);

/**
 * The accounting calendar (UTLm009, UTLm009a) and period end (SOPs010). Every write takes
 * one advisory lock, so two people changing the calendar wait for each other.
 */
export class AccountingCalendarRepo extends Context.Service<
  AccountingCalendarRepo,
  {
    readonly get: Effect.Effect<AccountingCalendar>;
    readonly create: (
      input: SaveAccountingYearPayload,
    ) => Effect.Effect<AccountingCalendar, ValidationFailed | InvalidState, CurrentUser>;
    readonly update: (
      input: SaveAccountingYearPayload,
    ) => Effect.Effect<AccountingCalendar, NotFound | ValidationFailed | InvalidState, CurrentUser>;
    readonly createNext: (
      yearNo: number | undefined,
    ) => Effect.Effect<AccountingCalendar, ValidationFailed | InvalidState, CurrentUser>;
    readonly close: (
      yearNo: number,
      periodNo: number,
    ) => Effect.Effect<AccountingCalendar, InvalidState, CurrentUser>;
  }
>()("rl-one/finance/AccountingCalendarRepo") {
  static readonly layer = Layer.effect(
    AccountingCalendarRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const lockCalendar = sql`SELECT pg_advisory_xact_lock(hashtext('accounting_calendar'))`.pipe(
        Effect.asVoid,
        Effect.orDie,
      );

      const currentPoint = sql`
        SELECT year_no AS "yearNo", period_no AS "periodNo" FROM accounting_current_period
      `.pipe(
        Effect.flatMap(decodePoints),
        Effect.map((rows) => rows[0] ?? null),
        Effect.orDie,
      );

      /**
       * What a period ending on `endsOn` still leaves to do: sales invoices not issued, which
       * would go into the next one, and supplier invoices accounting has not keyed.
       */
      const leftBehind = (endsOn: Statement.Fragment) =>
        sql`
          SELECT (SELECT count(*)::int FROM invoices
                  WHERE status = 'pending' AND invoice_date <= ${endsOn}) AS pending,
                 (SELECT count(*)::int FROM purchase_invoices
                  WHERE status = 'entered' AND invoice_date <= ${endsOn}) AS "supplierUnposted"
        `.pipe(
          Effect.flatMap(decodeLeft),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      const get: Effect.Effect<AccountingCalendar> = Effect.gen(function* () {
        const years = yield* sql`
          SELECT year_no AS "yearNo", structure, begins_on::text AS "beginsOn",
                 ends_on::text AS "endsOn", week1_year AS "week1Year", week1_no AS "week1No"
          FROM accounting_years ORDER BY year_no
        `.pipe(Effect.flatMap(decodeYears), Effect.orDie);
        const periods = yield* sql`
          SELECT p.year_no AS "yearNo", p.period_no AS "periodNo",
                 p.starts_on::text AS "startsOn", p.ends_on::text AS "endsOn", p.weeks,
                 pc.closed_at AS "closedAt", u.name AS "closedBy",
                 (SELECT count(*)::int FROM invoices i
                  WHERE i.period_year_no = p.year_no AND i.period_no = p.period_no
                    AND i.status = 'issued') AS unposted,
                 (SELECT count(*)::int FROM purchase_invoices pi
                  WHERE pi.status = 'entered'
                    AND pi.invoice_date BETWEEN p.starts_on AND p.ends_on) AS "supplierUnposted"
          FROM accounting_periods p
          LEFT JOIN accounting_period_closes pc
            ON pc.year_no = p.year_no AND pc.period_no = p.period_no
          LEFT JOIN auth_user u ON u.id = pc.closed_by
          ORDER BY p.year_no, p.period_no
        `.pipe(Effect.flatMap(decodePeriods), Effect.orDie);
        const point = yield* currentPoint;
        const toPeriod = (row: typeof PeriodRow.Type): AccountingPeriod => ({
          ...row,
          startsOn: row.startsOn as IsoDate,
          endsOn: row.endsOn as IsoDate,
          status:
            point === null
              ? "future"
              : before(row, point)
                ? "closed"
                : row.yearNo === point.yearNo && row.periodNo === point.periodNo
                  ? "current"
                  : "future",
        });
        const all = periods.map(toPeriod);
        const accountYears: Array<AccountingYear> = years.map((year) => {
          const own = all.filter((p) => p.yearNo === year.yearNo);
          return {
            ...year,
            beginsOn: year.beginsOn as IsoDate,
            endsOn: year.endsOn as IsoDate,
            editable: own.every((p) => p.status !== "closed"),
            periods: own,
          };
        });
        const currentIndex = all.findIndex((p) => p.status === "current");
        const current = currentIndex < 0 ? null : all[currentIndex]!;
        const next = currentIndex < 0 ? null : (all[currentIndex + 1] ?? null);
        const last = years.at(-1);
        const proposed = last === undefined ? null : last.yearNo + 101;
        const left =
          current === null
            ? { pending: 0, supplierUnposted: 0 }
            : yield* leftBehind(sql`${current.endsOn}::date`);
        return {
          years: accountYears,
          current,
          next,
          nextYearNo: proposed !== null && proposed <= 9999 ? proposed : null,
          pendingInCurrent: left.pending,
          supplierUnpostedInCurrent: left.supplierUnposted,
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
        `.pipe(Effect.flatMap(decodePoints), Effect.orDie);
        if (overlap) {
          return yield* new ValidationFailed({
            message: `Year ${yearNo} (${dateText(beginsOn)} to ${dateText(endsOn)}) overlaps year ${overlap.yearNo}`,
          });
        }
        const [outOfOrder] = yield* sql`
          SELECT year_no AS "yearNo", 1 AS "periodNo" FROM accounting_years
          WHERE (year_no < ${yearNo} AND begins_on > ${beginsOn}::date)
             OR (year_no > ${yearNo} AND begins_on < ${beginsOn}::date)
          ORDER BY year_no LIMIT 1
        `.pipe(Effect.flatMap(decodePoints), Effect.orDie);
        if (outOfOrder) {
          return yield* new ValidationFailed({
            message: `Year numbers follow the dates: year ${yearNo} cannot begin on ${dateText(beginsOn)} beside year ${outOfOrder.yearNo}`,
          });
        }
      });

      const plan = (input: SaveAccountingYearPayload) =>
        Effect.gen(function* () {
          if (
            input.structure === "months" &&
            (input.week1Year !== undefined || input.week1No !== undefined)
          ) {
            return yield* new ValidationFailed({
              message: "A year of calendar months has no week numbers",
            });
          }
          const periods = planPeriods(input.structure, input.beginsOn, input.periodWeeks);
          if (typeof periods === "string") return yield* new ValidationFailed({ message: periods });
          return periods;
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

      const insertYear = (
        input: SaveAccountingYearPayload,
        periods: ReadonlyArray<PlannedPeriod>,
      ) =>
        Effect.gen(function* () {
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
          // The first year sets the current period: the one today falls in.
          if ((yield* currentPoint) === null) {
            const today = businessDate();
            const period =
              periods.find((p) => p.startsOn <= today && today <= p.endsOn) ??
              (today < periods[0]!.startsOn ? periods[0]! : periods.at(-1)!);
            yield* sql`
              INSERT INTO accounting_current_period (year_no, period_no)
              VALUES (${input.yearNo}, ${period.periodNo})
            `.pipe(Effect.orDie);
          }
        });

      const exists = (yearNo: number) =>
        sql`SELECT year_no AS "yearNo", 1 AS "periodNo" FROM accounting_years WHERE year_no = ${yearNo}`.pipe(
          Effect.flatMap(decodePoints),
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      const create = Effect.fn("AccountingCalendarRepo.create")(
        function* (input: SaveAccountingYearPayload) {
          const periods = yield* plan(input);
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* lockCalendar;
              if (yield* exists(input.yearNo)) {
                return yield* new ValidationFailed({
                  message: `Account year ${input.yearNo} already exists`,
                });
              }
              yield* insertYear(input, periods);
            }),
          );
          return yield* get;
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const update = Effect.fn("AccountingCalendarRepo.update")(
        function* (input: SaveAccountingYearPayload) {
          const periods = yield* plan(input);
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* lockCalendar;
              if (!(yield* exists(input.yearNo))) {
                return yield* new NotFound({ entity: "AccountYear", key: String(input.yearNo) });
              }
              const point = yield* currentPoint;
              if (point !== null && before({ yearNo: input.yearNo, periodNo: 1 }, point)) {
                return yield* new InvalidState({
                  entity: "AccountYear",
                  key: String(input.yearNo),
                  message: `Year ${input.yearNo} has closed periods, so it can no longer be changed`,
                });
              }
              const [used] = yield* sql`
                SELECT count(*)::int AS count FROM invoices
                WHERE period_year_no = ${input.yearNo} AND period_no > ${periods.length}
              `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
              if (used && used.count > 0) {
                return yield* new InvalidState({
                  entity: "AccountYear",
                  key: String(input.yearNo),
                  message: `Invoices are already in periods after ${periods.length}, so year ${input.yearNo} needs at least as many periods`,
                });
              }
              const endsOn = periods.at(-1)!.endsOn;
              yield* checkPlacement(input.yearNo, input.beginsOn, endsOn);
              yield* sql`
                UPDATE accounting_years
                SET structure = ${input.structure}, begins_on = ${input.beginsOn}::date,
                    ends_on = ${endsOn}::date, week1_year = ${input.week1Year ?? null},
                    week1_no = ${input.week1No ?? null}, updated_by = ${yield* actorId},
                    updated_at = now()
                WHERE year_no = ${input.yearNo}
              `.pipe(Effect.orDie);
              yield* writePeriods(input.yearNo, periods);
            }),
          );
          return yield* get;
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const createNext = Effect.fn("AccountingCalendarRepo.createNext")(
        function* (yearNo: number | undefined) {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* lockCalendar;
              const [last] = yield* sql`
                SELECT year_no AS "yearNo", structure, begins_on::text AS "beginsOn",
                       ends_on::text AS "endsOn", week1_year AS "week1Year",
                       week1_no AS "week1No"
                FROM accounting_years ORDER BY year_no DESC LIMIT 1
              `.pipe(Effect.flatMap(decodeYears), Effect.orDie);
              if (!last) {
                return yield* new InvalidState({
                  entity: "AccountYear",
                  key: "first",
                  message: "There is no account year to follow yet: create the first one",
                });
              }
              const nextNo = yearNo ?? last.yearNo + 101;
              if (nextNo <= last.yearNo || nextNo > 9999) {
                return yield* new ValidationFailed({
                  message: `The next year's number must come after ${last.yearNo}`,
                });
              }
              const weeks =
                last.structure === "weeks"
                  ? yield* sql`
                      SELECT year_no AS "yearNo", weeks AS "periodNo" FROM accounting_periods
                      WHERE year_no = ${last.yearNo} ORDER BY period_no
                    `.pipe(Effect.flatMap(decodePoints), Effect.orDie)
                  : [];
              const input: SaveAccountingYearPayload = {
                yearNo: nextNo,
                structure: last.structure,
                beginsOn: plusDays(last.endsOn, 1) as IsoDate,
                ...(last.structure === "weeks"
                  ? {
                      periodWeeks: weeks.map((w) => w.periodNo),
                      ...(last.week1Year === null ? {} : { week1Year: last.week1Year + 1 }),
                      ...(last.week1No === null ? {} : { week1No: last.week1No }),
                    }
                  : {}),
              };
              const periods = yield* plan(input);
              yield* insertYear(input, periods);
            }),
          );
          return yield* get;
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const close = Effect.fn("AccountingCalendarRepo.close")(
        function* (yearNo: number, periodNo: number) {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* lockCalendar;
              const [point] = yield* sql`
                SELECT year_no AS "yearNo", period_no AS "periodNo"
                FROM accounting_current_period FOR UPDATE
              `.pipe(Effect.flatMap(decodePoints), Effect.orDie);
              if (!point) {
                return yield* new InvalidState({
                  entity: "AccountingPeriod",
                  key: periodLabel(yearNo, periodNo),
                  message: "There is no accounting calendar yet: create the first account year",
                });
              }
              if (point.yearNo !== yearNo || point.periodNo !== periodNo) {
                return yield* new InvalidState({
                  entity: "AccountingPeriod",
                  key: periodLabel(yearNo, periodNo),
                  message: `Period ${periodLabel(yearNo, periodNo)} is not the current period; the current period is ${periodLabel(point.yearNo, point.periodNo)}`,
                });
              }
              const [next] = yield* sql`
                SELECT year_no AS "yearNo", period_no AS "periodNo" FROM accounting_periods
                WHERE (year_no, period_no) > (${yearNo}, ${periodNo})
                ORDER BY year_no, period_no LIMIT 1
              `.pipe(Effect.flatMap(decodePoints), Effect.orDie);
              if (!next) {
                return yield* new InvalidState({
                  entity: "AccountingPeriod",
                  key: periodLabel(yearNo, periodNo),
                  message: `Period ${periodLabel(yearNo, periodNo)} is the last one in the calendar: create next year's calendar first`,
                });
              }
              const [unposted] = yield* sql`
                SELECT count(*)::int AS count FROM invoices
                WHERE period_year_no = ${yearNo} AND period_no = ${periodNo}
                  AND status = 'issued'
              `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
              const left = yield* leftBehind(sql`(
                SELECT ends_on FROM accounting_periods
                WHERE year_no = ${yearNo} AND period_no = ${periodNo})`);
              yield* sql`
                INSERT INTO accounting_period_closes (year_no, period_no, closed_by, unposted_count,
                                                      pending_count, supplier_unposted_count)
                VALUES (${yearNo}, ${periodNo}, ${yield* actorId}, ${unposted?.count ?? 0},
                        ${left.pending}, ${left.supplierUnposted})
              `.pipe(Effect.orDie);
              yield* sql`
                UPDATE accounting_current_period
                SET year_no = ${next.yearNo}, period_no = ${next.periodNo}
              `.pipe(Effect.orDie);
            }),
          );
          return yield* get;
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      return AccountingCalendarRepo.of({ get, create, update, createNext, close });
    }),
  );
}
