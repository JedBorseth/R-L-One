import type { IsoDate } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

/** Pure date arithmetic on ISO dates (UTC, so no daylight-saving surprises). */
export const isoDate = (date: Date): IsoDate => date.toISOString().slice(0, 10) as IsoDate;

export const addDays = (day: string, days: number): IsoDate => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDate(date);
};

/** 0 = Sunday ... 6 = Saturday. */
export const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string): number =>
  Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000,
  );

const CalendarRow = Schema.Struct({
  machineCode: Schema.NullOr(Schema.String),
  day: Schema.String,
  hours: Schema.Number,
});
const decodeCalendarRows = Schema.decodeUnknownEffect(Schema.Array(CalendarRow));
const decodeHoursPerDay = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ hoursPerDay: Schema.Number })),
);

/** How far ahead `nextWorkingDay` looks before giving up and keeping the date. */
const SEARCH_DAYS = 366;

/**
 * The working calendar of a machine. A day's hours come from the machine's own
 * `calendar_days` row, else the plant row (machine_code NULL); a day with such a row works
 * when its hours are above 0. A day with no row works Monday to Friday, with the machine's
 * `hours_per_day` as capacity, and is closed at weekends.
 */
export class ProductionCalendar extends Context.Service<
  ProductionCalendar,
  {
    /** Capacity hours of a machine for each day from `from` to `to` inclusive. */
    readonly hours: (
      machineCode: string,
      from: IsoDate,
      to: IsoDate,
    ) => Effect.Effect<ReadonlyMap<string, number>>;
    /**
     * The first working day of the machine on or after `day` (strictly after with
     * `after: true`). If none is found within a year, `day` itself.
     */
    readonly nextWorkingDay: (
      machineCode: string,
      day: IsoDate,
      options?: { readonly after?: boolean },
    ) => Effect.Effect<IsoDate>;
  }
>()("rl-one/production/ProductionCalendar") {
  static readonly layer = Layer.effect(
    ProductionCalendar,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const days = Effect.fn("ProductionCalendar.days")(function* (
        machineCode: string,
        from: IsoDate,
        to: IsoDate,
      ) {
        const machine = yield* sql`
          SELECT hours_per_day::float8 AS "hoursPerDay" FROM machines WHERE code = ${machineCode}
        `.pipe(Effect.flatMap(decodeHoursPerDay), Effect.orDie);
        const defaultHours = machine[0]?.hoursPerDay ?? 0;
        const rows = yield* sql`
          SELECT machine_code AS "machineCode", day::text AS day, hours::float8 AS hours
          FROM calendar_days
          WHERE (machine_code = ${machineCode} OR machine_code IS NULL)
            AND day BETWEEN ${from}::date AND ${to}::date
        `.pipe(Effect.flatMap(decodeCalendarRows), Effect.orDie);
        const machineDays = new Map<string, number>();
        const plantDays = new Map<string, number>();
        for (const row of rows) {
          (row.machineCode === null ? plantDays : machineDays).set(row.day, row.hours);
        }
        const result: Array<{ day: IsoDate; hours: number; working: boolean }> = [];
        const count = daysBetween(from, to);
        for (let i = 0; i <= count; i++) {
          const day = addDays(from, i);
          const set = machineDays.get(day) ?? plantDays.get(day);
          if (set !== undefined) {
            result.push({ day, hours: set, working: set > 0 });
          } else {
            const dow = weekday(day);
            const weekend = dow === 0 || dow === 6;
            result.push({ day, hours: weekend ? 0 : defaultHours, working: !weekend });
          }
        }
        return result;
      });

      const hours = Effect.fn("ProductionCalendar.hours")(function* (
        machineCode: string,
        from: IsoDate,
        to: IsoDate,
      ) {
        const list = yield* days(machineCode, from, to);
        return new Map(list.map((d) => [d.day as string, d.hours])) as ReadonlyMap<string, number>;
      });

      const nextWorkingDay = Effect.fn("ProductionCalendar.nextWorkingDay")(function* (
        machineCode: string,
        day: IsoDate,
        options?: { readonly after?: boolean },
      ) {
        const start = options?.after ? addDays(day, 1) : day;
        const list = yield* days(machineCode, start, addDays(start, SEARCH_DAYS));
        return list.find((d) => d.working)?.day ?? start;
      });

      return ProductionCalendar.of({ hours, nextWorkingDay });
    }),
  );
}
