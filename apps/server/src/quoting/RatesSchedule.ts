import { InvalidState, NotFound, ScheduledQuotingRates, ValidationFailed } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";

type RateTable = Readonly<Record<string, unknown>>;

const scheduledSelect = `
  s.id, s.rates_key AS "ratesKey", s.effective_date::text AS "effectiveDate", s.changes,
  s.created_at AS "createdAt",
  (SELECT u.name FROM auth_user u WHERE u.id = s.created_by) AS "createdByName"
`;

/** `value` as text that doesn't depend on the order its keys were written in. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) =>
    typeof v === "object" && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  ) ?? "null";

/** What `table` has that `current` has not: the figures a change saved ahead puts in. */
export const rateChanges = (current: unknown, table: RateTable): RateTable => {
  const now = (current ?? {}) as RateTable;
  return Object.fromEntries(
    Object.entries(table).filter(([key, v]) => canonical(v) !== canonical(now[key])),
  );
};

/**
 * Rate tables with a start date (docs/quoting.md, "Prices with a date to come"). A change saved
 * ahead waits in `quoting_rates_scheduled` as only the figures it changes, so nothing prices
 * from it before its day and a table saved meanwhile keeps its other figures; `applyDue` then
 * puts it in (`DuePrices`).
 */
export class RatesSchedule extends Context.Service<
  RatesSchedule,
  {
    /** Changes waiting for their day, soonest first. */
    readonly list: () => Effect.Effect<ReadonlyArray<ScheduledQuotingRates>>;
    readonly get: (id: number) => Effect.Effect<ScheduledQuotingRates, NotFound>;
    readonly cancel: (id: number) => Effect.Effect<void, NotFound>;
    /** Keeps `changes` for `effectiveDate`, in place of the waiting ones they were edited from. */
    readonly keep: (input: {
      readonly ratesKey: string;
      readonly effectiveDate: string;
      readonly changes: RateTable;
      readonly scheduledId?: number | undefined;
      readonly actor: string | null;
    }) => Effect.Effect<void, InvalidState | NotFound | ValidationFailed>;
    /** Puts in the changes whose day is `day` or earlier; how many went in. */
    readonly applyDue: (day: string) => Effect.Effect<number>;
  }
>()("rl-one/quoting/RatesSchedule") {
  static readonly layer = Layer.effect(
    RatesSchedule,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decode = decodeRows(ScheduledQuotingRates);
      const select = sql.literal(scheduledSelect);
      const missing = (id: number) =>
        new NotFound({ entity: "ScheduledQuotingRates", key: String(id) });

      const list = Effect.fn("RatesSchedule.list")(function* () {
        return yield* decode(sql`
          SELECT ${select} FROM quoting_rates_scheduled s ORDER BY s.effective_date, s.rates_key
        `);
      });

      const get = Effect.fn("RatesSchedule.get")(function* (id: number) {
        const [found] = yield* decode(sql`
          SELECT ${select} FROM quoting_rates_scheduled s WHERE s.id = ${id}
        `);
        return found ?? (yield* missing(id));
      });

      const cancel = Effect.fn("RatesSchedule.cancel")(function* (id: number) {
        const gone = yield* sql`
          DELETE FROM quoting_rates_scheduled WHERE id = ${id} RETURNING id
        `.pipe(Effect.orDie);
        if (gone.length === 0) return yield* missing(id);
      });

      const keep = Effect.fn("RatesSchedule.keep")(function* (input: {
        readonly ratesKey: string;
        readonly effectiveDate: string;
        readonly changes: RateTable;
        readonly scheduledId?: number | undefined;
        readonly actor: string | null;
      }) {
        const { ratesKey, effectiveDate, changes, scheduledId, actor } = input;
        if (Object.keys(changes).length === 0) {
          return yield* new ValidationFailed({
            message: "These are today's rates: change a figure to save it for a later date",
          });
        }
        const waiting = yield* decode(sql`
          SELECT ${select} FROM quoting_rates_scheduled s WHERE s.rates_key = ${ratesKey} FOR UPDATE
        `);
        const other = waiting.find(
          (w) => w.effectiveDate === effectiveDate && w.id !== scheduledId,
        );
        if (other !== undefined) {
          // The same save sent again after a lost connection.
          if (scheduledId === undefined && canonical(other.changes) === canonical(changes)) return;
          return yield* new InvalidState({
            entity: "QuotingRates",
            key: ratesKey,
            message: `Rates already wait for ${effectiveDate}: open those to change them, or pick another date`,
          });
        }
        if (scheduledId === undefined) {
          yield* sql`
            INSERT INTO quoting_rates_scheduled (rates_key, effective_date, changes, created_by)
            VALUES (${ratesKey}, ${effectiveDate}, ${JSON.stringify(changes)}::jsonb, ${actor})
          `.pipe(Effect.orDie);
          return;
        }
        if (!waiting.some((w) => w.id === scheduledId)) return yield* missing(scheduledId);
        yield* sql`
          UPDATE quoting_rates_scheduled
          SET effective_date = ${effectiveDate}, changes = ${JSON.stringify(changes)}::jsonb,
              created_by = ${actor}, updated_at = now()
          WHERE id = ${scheduledId}
        `.pipe(Effect.orDie);
      });

      const applyDue = Effect.fn("RatesSchedule.applyDue")(
        function* (day: string) {
          // Taken off the waiting list first, so two runs at once never put one in twice.
          const due = yield* sql<{
            readonly ratesKey: string;
            readonly effectiveDate: string;
            readonly changes: string;
            readonly createdBy: string | null;
          }>`
            WITH due AS (
              DELETE FROM quoting_rates_scheduled WHERE effective_date <= ${day}::date
              RETURNING rates_key, effective_date, changes, created_by
            )
            SELECT rates_key AS "ratesKey", effective_date::text AS "effectiveDate",
                   changes::text AS changes, created_by AS "createdBy"
            FROM due ORDER BY effective_date, rates_key
          `.pipe(Effect.orDie);
          for (const next of due) {
            yield* sql`
              INSERT INTO quoting_rates (rates_key, value, previous, effective_date, updated_by)
              VALUES (${next.ratesKey}, ${next.changes}::jsonb, '{}'::jsonb,
                      ${next.effectiveDate}, ${next.createdBy})
              ON CONFLICT (rates_key) DO UPDATE
              SET value = quoting_rates.value || excluded.value, previous = quoting_rates.value,
                  effective_date = excluded.effective_date, updated_at = now(),
                  updated_by = excluded.updated_by
            `.pipe(Effect.orDie);
          }
          return due.length;
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      return RatesSchedule.of({ list, get, cancel, keep, applyDue });
    }),
  );
}
