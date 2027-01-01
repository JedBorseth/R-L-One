import {
  type AccountingCalendar,
  type AccountingPeriod,
  AccountingPeriodEvent,
  type AccountingYear,
  businessDate,
  type CreateAccountingYearPayload,
  type CurrentUser,
  dateText,
  InvalidState,
  type IsoDate,
  NotFound,
  type PlannedPeriod,
  periodName,
  periodSpan,
  planPeriods,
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
const LeftRow = Schema.Struct({
  pending: Schema.Int,
  unposted: Schema.Int,
  supplierUnposted: Schema.Int,
});
const PointRow = Schema.Struct({ yearNo: Schema.Int, periodNo: Schema.Int });
const decodeYears = Schema.decodeUnknownEffect(Schema.Array(YearRow));
const decodePeriods = Schema.decodeUnknownEffect(Schema.Array(PeriodRow));
const decodePoints = Schema.decodeUnknownEffect(Schema.Array(PointRow));
const decodeNamed = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ ...PointRow.fields, startsOn: Schema.String, endsOn: Schema.String }),
  ),
);
const decodeLeft = Schema.decodeUnknownEffect(Schema.Array(LeftRow));
const decodeEvents = Schema.decodeUnknownEffect(Schema.Array(AccountingPeriodEvent));
const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ count: Schema.Int })));

const plusDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const before = (a: { yearNo: number; periodNo: number }, b: { yearNo: number; periodNo: number }) =>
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

/**
 * The accounting calendar (UTLm009, UTLm009a) and period end (SOPs010). Every write takes
 * one advisory lock, so two people changing the calendar wait for each other.
 */
export class AccountingCalendarRepo extends Context.Service<
  AccountingCalendarRepo,
  {
    readonly get: Effect.Effect<AccountingCalendar>;
    readonly create: (
      input: CreateAccountingYearPayload,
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
    readonly reopen: (
      yearNo: number,
      periodNo: number,
      reason: string,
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
        const events: ReadonlyArray<AccountingPeriodEvent> = yield* sql`
          SELECT e.*, u.name AS by FROM (
            SELECT year_no AS "yearNo", period_no AS "periodNo", 'closed' AS kind,
                   closed_at AS at, closed_by AS by_id, '' AS reason
            FROM accounting_period_closes
            UNION ALL
            SELECT year_no, period_no, 'reopened', reopened_at, reopened_by, reason
            FROM accounting_period_reopens
          ) e LEFT JOIN auth_user u ON u.id = e.by_id
          ORDER BY e.at DESC, e.kind DESC
        `.pipe(Effect.flatMap(decodeEvents), Effect.orDie);
        return {
          years: accountYears,
          current,
          next,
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

      /**
       * The periods of a new year that are closed once it is saved: in the first year those before
       * the first open one, later on all of a year put in before the current period.
       */
      const closedByMaking = (
        input: CreateAccountingYearPayload,
        periods: ReadonlyArray<PlannedPeriod>,
        point: typeof PointRow.Type | null,
      ) =>
        point === null
          ? periods.filter((p) => p.periodNo < (input.firstOpenPeriodNo ?? 1))
          : periods.filter((p) => before({ yearNo: input.yearNo, periodNo: p.periodNo }, point));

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
            return yield* new ValidationFailed({
              message: `Year ${input.yearNo} has ${periods.length} periods: open it from one of them`,
            });
          }
          const opensOn = periods[firstOpen - 1]?.startsOn;
          if (point === null && opensOn !== undefined && opensOn > businessDate()) {
            return yield* new ValidationFailed({
              message: `The first open period starts on ${dateText(opensOn)}, after today, so nothing could be issued until then: begin the year on or before today`,
            });
          }
          const closes = closedByMaking(input, periods, point);
          if (closes.length !== (input.closes ?? 0)) {
            return yield* new ValidationFailed({
              message:
                closes.length === 0
                  ? "Saving this year closes no period: look at it again"
                  : `Saving this year closes ${periodSpan(closes)}: nothing dated in ${closes.length === 1 ? "it" : "them"} can be issued, billed or changed afterwards. Agree to closing ${closes.length === 1 ? "it" : `all ${closes.length}`} first`,
            });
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

      const exists = (yearNo: number) =>
        sql`SELECT year_no AS "yearNo", 1 AS "periodNo" FROM accounting_years WHERE year_no = ${yearNo}`.pipe(
          Effect.flatMap(decodePoints),
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      const create = Effect.fn("AccountingCalendarRepo.create")(
        function* (input: CreateAccountingYearPayload) {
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
              yield* fileInvoices(input.yearNo);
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
              const input = yearAfter(
                last,
                nextNo,
                weeks.map((w) => w.periodNo),
              );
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
              const left = yield* leftBehind(sql`(
                SELECT ends_on FROM accounting_periods
                WHERE year_no = ${yearNo} AND period_no = ${periodNo})`);
              yield* sql`
                INSERT INTO accounting_period_closes (year_no, period_no, closed_by, unposted_count,
                                                      pending_count, supplier_unposted_count)
                VALUES (${yearNo}, ${periodNo}, ${yield* actorId}, ${left.unposted},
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

      const reopen = Effect.fn("AccountingCalendarRepo.reopen")(
        function* (yearNo: number, periodNo: number, reason: string) {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* lockCalendar;
              yield* sql`SELECT 1 FROM accounting_current_period FOR UPDATE`.pipe(Effect.orDie);
              const [last] = yield* sql`
                SELECT p.year_no AS "yearNo", p.period_no AS "periodNo",
                       p.starts_on::text AS "startsOn", p.ends_on::text AS "endsOn"
                FROM accounting_periods p, accounting_current_period c
                WHERE (p.year_no, p.period_no) < (c.year_no, c.period_no)
                ORDER BY p.year_no DESC, p.period_no DESC LIMIT 1
              `.pipe(Effect.flatMap(decodeNamed), Effect.orDie);
              if (!last || last.yearNo !== yearNo || last.periodNo !== periodNo) {
                return yield* new InvalidState({
                  entity: "AccountingPeriod",
                  key: periodLabel(yearNo, periodNo),
                  message: last
                    ? `Only the last closed period can be opened again, which is ${periodName(last)}: open that one first`
                    : "No period is closed",
                });
              }
              yield* sql`
                INSERT INTO accounting_period_reopens (year_no, period_no, reason, reopened_by)
                VALUES (${yearNo}, ${periodNo}, ${reason}, ${yield* actorId})
              `.pipe(Effect.orDie);
              yield* sql`
                UPDATE accounting_current_period SET year_no = ${yearNo}, period_no = ${periodNo}
              `.pipe(Effect.orDie);
            }),
          );
          return yield* get;
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      return AccountingCalendarRepo.of({ get, create, update, createNext, close, reopen });
    }),
  );
}
