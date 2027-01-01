import {
  type CurrentUser,
  type IsoDate,
  NotFound,
  PlanningSettings,
  type SetWorkingWeekDayInput,
  type UpdatePlanningSettingsInput,
  ValidationFailed,
  WorkingWeek,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";

/** Pure date arithmetic on ISO dates (UTC, so no daylight-saving surprises). */
export const isoDate = (date: Date): IsoDate => date.toISOString().slice(0, 10) as IsoDate;

export const addDays = (day: string, days: number): IsoDate => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDate(date);
};

/** 0 = Sunday ... 6 = Saturday. */
export const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export const isoWeekday = (day: string): number => weekday(day) || 7;

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string): number =>
  Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000,
  );

/** One day of a machine's calendar. */
export interface DayInfo {
  /** Working hours; 0 = closed. */
  readonly hours: number;
  /** A catch-up or overtime day: plannable by hand, skipped by suggestions and pushes. */
  readonly catchUp: boolean;
  /** The day is closed because it is marked a holiday, rather than outside the working week. */
  readonly holiday?: boolean;
}

/** Work can be planned on the day by hand: it has hours, a catch-up day's included. */
export const isOpenDay = (info: DayInfo) => info.hours > 0;

/** A normal working day: hours, and not a catch-up day. */
export const isNormalDay = (info: DayInfo) => isOpenDay(info) && !info.catchUp;

/** The machine code `CalendarView.day` takes for the plant's own calendar, no machine's. */
export const PLANT = "";

const CLOSED: DayInfo = { hours: 0, catchUp: false };

/**
 * The resolved calendars of some machines. Dated rows are loaded for a range; outside it a
 * day follows the working week alone.
 */
export interface CalendarView {
  readonly day: (machineCode: string, day: string) => DayInfo;
}

/** How far `nextNormalDay` and `previousNormalDay` look before giving up. */
const SEARCH_DAYS = 366;

/** The first normal working day on or after `day` (strictly after with `after`). */
export const nextNormalDay = (
  view: CalendarView,
  machineCode: string,
  day: string,
  after = false,
): IsoDate => {
  const start = after ? addDays(day, 1) : (day as IsoDate);
  for (let i = 0; i <= SEARCH_DAYS; i++) {
    const candidate = addDays(start, i);
    if (isNormalDay(view.day(machineCode, candidate))) return candidate;
  }
  return start;
};

/** The last normal working day on or before `day` (strictly before with `before`). */
export const previousNormalDay = (
  view: CalendarView,
  machineCode: string,
  day: string,
  before = false,
): IsoDate => {
  const start = before ? addDays(day, -1) : (day as IsoDate);
  for (let i = 0; i <= SEARCH_DAYS; i++) {
    const candidate = addDays(start, -i);
    if (isNormalDay(view.day(machineCode, candidate))) return candidate;
  }
  return start;
};

/**
 * The day an operation planned by hand on `day` lands on: `day` itself when the machine works
 * then (a catch-up day included), else the next normal working day.
 */
export const plannableDay = (view: CalendarView, machineCode: string, day: IsoDate): IsoDate =>
  isOpenDay(view.day(machineCode, day)) ? day : nextNormalDay(view, machineCode, day);

const WeekRow = Schema.Struct({
  machineCode: Schema.NullOr(Schema.String),
  weekday: Schema.Int,
  hours: Schema.Number,
  catchUp: Schema.Boolean,
});
const decodeWeekRows = Schema.decodeUnknownEffect(Schema.Array(WeekRow));
const CalendarRow = Schema.Struct({
  machineCode: Schema.NullOr(Schema.String),
  day: Schema.String,
  hours: Schema.Number,
  catchUp: Schema.Boolean,
  holiday: Schema.Boolean,
});
const decodeCalendarRows = Schema.decodeUnknownEffect(Schema.Array(CalendarRow));
const decodeWorkingWeek = Schema.decodeUnknownEffect(WorkingWeek);
const decodeSettings = Schema.decodeUnknownEffect(Schema.Array(PlanningSettings));
const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);

/**
 * The working calendar of a machine, and the working week it follows. A day's hours come
 * from, in order: the machine's own `calendar_days` row, the plant row (machine_code NULL),
 * the machine's `working_week_days` row for that weekday, the company's row for that weekday.
 * Each can mark the day as a catch-up day: it has hours and planners can plan onto it by
 * hand, but suggestions and automatic pushes go to normal working days only.
 */
export class ProductionCalendar extends Context.Service<
  ProductionCalendar,
  {
    /** The resolved calendars of `machineCodes`, with dated rows from `from` to `to`. */
    readonly view: (
      machineCodes: ReadonlyArray<string>,
      from: IsoDate,
      to: IsoDate,
    ) => Effect.Effect<CalendarView>;
    /** Each day from `from` to `to` inclusive for several machines, in two queries. */
    readonly daysByMachine: (
      machineCodes: ReadonlyArray<string>,
      from: IsoDate,
      to: IsoDate,
    ) => Effect.Effect<ReadonlyMap<string, ReadonlyArray<DayInfo & { readonly day: IsoDate }>>>;
    /**
     * The first normal working day of the machine on or after `day` (strictly after with
     * `after: true`). If none is found within a year, `day` itself.
     */
    readonly nextWorkingDay: (
      machineCode: string,
      day: IsoDate,
      options?: { readonly after?: boolean },
    ) => Effect.Effect<IsoDate>;
    /**
     * The day an operation planned by hand on `day` lands on: `day` itself when the machine
     * works then (a catch-up day included), else the next normal working day.
     */
    readonly planDay: (machineCode: string, day: IsoDate) => Effect.Effect<IsoDate>;
    readonly workingWeek: (machineCode?: string) => Effect.Effect<WorkingWeek, NotFound>;
    readonly setWorkingWeekDay: (
      input: SetWorkingWeekDayInput,
    ) => Effect.Effect<WorkingWeek, NotFound | ValidationFailed>;
    readonly clearWorkingWeekDay: (
      machineCode: string,
      weekday: number,
    ) => Effect.Effect<WorkingWeek, NotFound>;
    readonly settings: () => Effect.Effect<PlanningSettings>;
    readonly updateSettings: (
      input: UpdatePlanningSettingsInput,
    ) => Effect.Effect<PlanningSettings, never, CurrentUser>;
  }
>()("rl-one/production/ProductionCalendar") {
  static readonly layer = Layer.effect(
    ProductionCalendar,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const view = Effect.fn("ProductionCalendar.view")(function* (
        machineCodes: ReadonlyArray<string>,
        from: IsoDate,
        to: IsoDate,
      ) {
        const owner =
          machineCodes.length === 0
            ? sql`machine_code IS NULL`
            : sql`(machine_code IN ${sql.in(machineCodes)} OR machine_code IS NULL)`;
        const [week, rows] = yield* Effect.all(
          [
            sql`
              SELECT machine_code AS "machineCode", weekday, hours::float8 AS hours,
                     catch_up AS "catchUp"
              FROM working_week_days WHERE ${owner}
            `.pipe(Effect.flatMap(decodeWeekRows), Effect.orDie),
            sql`
              SELECT machine_code AS "machineCode", day::text AS day, hours::float8 AS hours,
                     catch_up AS "catchUp",
                     coalesce(day_class = 'holiday', false) AND hours = 0 AS holiday
              FROM calendar_days
              WHERE ${owner} AND day BETWEEN ${from}::date AND ${to}::date
            `.pipe(Effect.flatMap(decodeCalendarRows), Effect.orDie),
          ],
          { concurrency: "unbounded" },
        );
        const weekly = new Map<string, DayInfo>();
        for (const r of week) {
          weekly.set(`${r.machineCode ?? ""}|${r.weekday}`, { hours: r.hours, catchUp: r.catchUp });
        }
        const dated = new Map<string, DayInfo>();
        for (const r of rows) {
          dated.set(`${r.machineCode ?? PLANT}|${r.day}`, {
            hours: r.hours,
            catchUp: r.catchUp,
            ...(r.holiday ? { holiday: true } : {}),
          });
        }
        const day = (machineCode: string, iso: string): DayInfo => {
          const dow = isoWeekday(iso);
          return (
            dated.get(`${machineCode}|${iso}`) ??
            dated.get(`|${iso}`) ??
            weekly.get(`${machineCode}|${dow}`) ??
            weekly.get(`|${dow}`) ??
            CLOSED
          );
        };
        return { day } satisfies CalendarView as CalendarView;
      });

      const daysByMachine = Effect.fn("ProductionCalendar.daysByMachine")(function* (
        machineCodes: ReadonlyArray<string>,
        from: IsoDate,
        to: IsoDate,
      ) {
        const result = new Map<string, ReadonlyArray<DayInfo & { readonly day: IsoDate }>>();
        if (machineCodes.length === 0) return result;
        const calendar = yield* view(machineCodes, from, to);
        const count = daysBetween(from, to);
        for (const code of machineCodes) {
          const list = [];
          for (let i = 0; i <= count; i++) {
            const day = addDays(from, i);
            list.push({ day, ...calendar.day(code, day) });
          }
          result.set(code, list);
        }
        return result as ReadonlyMap<string, ReadonlyArray<DayInfo & { readonly day: IsoDate }>>;
      });

      const nextWorkingDay = Effect.fn("ProductionCalendar.nextWorkingDay")(function* (
        machineCode: string,
        day: IsoDate,
        options?: { readonly after?: boolean },
      ) {
        const calendar = yield* view([machineCode], day, addDays(day, SEARCH_DAYS + 1));
        return nextNormalDay(calendar, machineCode, day, options?.after ?? false);
      });

      const planDay = Effect.fn("ProductionCalendar.planDay")(function* (
        machineCode: string,
        day: IsoDate,
      ) {
        const calendar = yield* view([machineCode], day, addDays(day, SEARCH_DAYS + 1));
        return plannableDay(calendar, machineCode, day);
      });

      // -- The working week ---------------------------------------------------------

      const requireMachine = (code: string) =>
        sql`SELECT code FROM machines WHERE code = ${code}`.pipe(
          Effect.flatMap(decodeCodes),
          Effect.orDie,
          Effect.flatMap((rows) =>
            rows.length === 0
              ? Effect.fail(new NotFound({ entity: "Machine", key: code }))
              : Effect.void,
          ),
        );

      const workingWeek = Effect.fn("ProductionCalendar.workingWeek")(function* (
        machineCode?: string,
      ) {
        if (machineCode !== undefined) yield* requireMachine(machineCode);
        const rows = yield* sql`
          SELECT machine_code AS "machineCode", weekday, hours::float8 AS hours,
                 catch_up AS "catchUp"
          FROM working_week_days
          WHERE ${machineCode === undefined ? sql`true` : sql`(machine_code IS NULL OR machine_code = ${machineCode})`}
          ORDER BY machine_code NULLS FIRST, weekday
        `.pipe(Effect.orDie);
        const week = yield* decodeWeekRows(rows).pipe(Effect.orDie);
        // A company weekday without a row is closed.
        const company = [1, 2, 3, 4, 5, 6, 7].map(
          (weekday) =>
            week.find((r) => r.machineCode === null && r.weekday === weekday) ?? {
              machineCode: null,
              weekday,
              hours: 0,
              catchUp: false,
            },
        );
        return yield* decodeWorkingWeek({
          company,
          overrides: week.filter((r) => r.machineCode !== null),
        }).pipe(Effect.orDie);
      });

      const setWorkingWeekDay = Effect.fn("ProductionCalendar.setWorkingWeekDay")(function* (
        input: SetWorkingWeekDayInput,
      ) {
        if (input.machineCode !== undefined) yield* requireMachine(input.machineCode);
        const catchUp = input.catchUp ?? false;
        if (catchUp && input.hours <= 0) {
          return yield* new ValidationFailed({ message: "A catch-up day needs hours" });
        }
        yield* sql`
          INSERT INTO working_week_days (machine_code, weekday, hours, catch_up)
          VALUES (${input.machineCode ?? null}, ${input.weekday}, ${input.hours}, ${catchUp})
          ON CONFLICT ((coalesce(machine_code, '')), weekday) DO UPDATE
            SET hours = EXCLUDED.hours, catch_up = EXCLUDED.catch_up
        `.pipe(Effect.orDie);
        return yield* workingWeek(input.machineCode);
      });

      const clearWorkingWeekDay = Effect.fn("ProductionCalendar.clearWorkingWeekDay")(function* (
        machineCode: string,
        weekday: number,
      ) {
        yield* requireMachine(machineCode);
        yield* sql`
          DELETE FROM working_week_days WHERE machine_code = ${machineCode} AND weekday = ${weekday}
        `.pipe(Effect.orDie);
        return yield* workingWeek(machineCode);
      });

      const settings = Effect.fn("ProductionCalendar.settings")(function* () {
        const rows = yield* sql`
          SELECT buffer_days AS "bufferDays", board_lead_days AS "boardLeadDays"
          FROM planning_settings WHERE id = 1
        `.pipe(Effect.flatMap(decodeSettings), Effect.orDie);
        return rows[0] ?? new PlanningSettings({ bufferDays: 1, boardLeadDays: 3 });
      });

      const updateSettings = Effect.fn("ProductionCalendar.updateSettings")(function* (
        input: UpdatePlanningSettingsInput,
      ) {
        const updatedBy = yield* actorId;
        yield* sql`
          INSERT INTO planning_settings (id, buffer_days, board_lead_days, updated_at, updated_by)
          VALUES (1, ${input.bufferDays ?? 1}, ${input.boardLeadDays ?? 3}, now(), ${updatedBy})
          ON CONFLICT (id) DO UPDATE
            SET buffer_days = ${
              input.bufferDays === undefined
                ? sql`planning_settings.buffer_days`
                : sql`EXCLUDED.buffer_days`
            },
                board_lead_days = ${
                  input.boardLeadDays === undefined
                    ? sql`planning_settings.board_lead_days`
                    : sql`EXCLUDED.board_lead_days`
                },
                updated_at = now(), updated_by = EXCLUDED.updated_by
        `.pipe(Effect.orDie);
        return yield* settings();
      });

      return ProductionCalendar.of({
        view,
        daysByMachine,
        nextWorkingDay,
        planDay,
        workingWeek,
        setWorkingWeekDay,
        clearWorkingWeekDay,
        settings,
        updateSettings,
      });
    }),
  );
}
