import { ScheduledQuotingRates } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { canonical } from "../shared/canonical.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";

type RateTable = Readonly<Record<string, unknown>>;

const readScheduled = rowsAs(ScheduledQuotingRates);
const readDue = rowsOf({
  ratesKey: Schema.String,
  effectiveDate: Schema.String,
  changes: Schema.String,
  createdBy: Schema.NullOr(Schema.String),
});

/** What `table` has that `current` has not: the figures a change saved ahead puts in. */
export const rateChanges = (current: unknown, table: RateTable): RateTable => {
  const now = (current ?? {}) as RateTable;
  return Object.fromEntries(
    Object.entries(table).filter(
      ([key, v]) => canonical(v ?? null) !== canonical(now[key] ?? null),
    ),
  );
};

/**
 * Rate tables with a start date (docs/quoting.md, "Prices with a date to come"). A change saved
 * ahead waits in `quoting_rates_scheduled` as only the figures it changes, so nothing prices
 * from it before its day and a table saved meanwhile keeps its other figures; `applyDue` then
 * puts it in (`DuePrices`).
 */
export class RatesSchedule extends Context.Service<RatesSchedule>()(
  "rl-one/quoting/RatesSchedule",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const waiting = sql`
        SELECT s.id, s.rates_key AS "ratesKey", s.effective_date::text AS "effectiveDate", s.changes,
               s.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = s.created_by) AS "createdByName"
        FROM quoting_rates_scheduled s`;
      const missing = (id: number) => notFound("ScheduledQuotingRates", id);

      /** Changes waiting for their day, soonest first. */
      const list = Effect.fn("RatesSchedule.list")(() =>
        sql`${waiting} ORDER BY s.effective_date, s.rates_key`.pipe(readScheduled),
      );

      const get = Effect.fn("RatesSchedule.get")((id: number) =>
        sql`${waiting} WHERE s.id = ${id}`.pipe(readScheduled, oneOr(missing(id))),
      );

      const cancel = Effect.fn("RatesSchedule.cancel")(function* (id: number) {
        yield* sql`DELETE FROM quoting_rates_scheduled WHERE id = ${id} RETURNING id`.pipe(
          Effect.orDie,
          oneOr(missing(id)),
        );
      });

      /** Keeps `changes` for `effectiveDate`, in place of the waiting ones they were edited from. */
      const keep = Effect.fn("RatesSchedule.keep")(function* (input: {
        readonly ratesKey: string;
        readonly effectiveDate: string;
        readonly changes: RateTable;
        readonly scheduledId?: number | undefined;
        readonly actor: string | null;
      }) {
        const { ratesKey, effectiveDate, changes, scheduledId, actor } = input;
        if (Object.keys(changes).length === 0) {
          return yield* invalid(
            "These are today's rates: change a figure to save it for a later date",
          );
        }
        const others = yield* sql`
          ${waiting} WHERE s.rates_key = ${ratesKey} FOR UPDATE
        `.pipe(readScheduled);
        const other = others.find((w) => w.effectiveDate === effectiveDate && w.id !== scheduledId);
        if (other !== undefined) {
          // The same save sent again after a lost connection.
          if (scheduledId === undefined && canonical(other.changes) === canonical(changes)) return;
          return yield* invalidState(
            "QuotingRates",
            ratesKey,
            `Rates already wait for ${effectiveDate}: open those to change them, or pick another date`,
          );
        }
        if (scheduledId === undefined) {
          yield* sql`
            INSERT INTO quoting_rates_scheduled (rates_key, effective_date, changes, created_by)
            VALUES (${ratesKey}, ${effectiveDate}, ${JSON.stringify(changes)}::jsonb, ${actor})
          `.pipe(Effect.orDie);
          return;
        }
        if (!others.some((w) => w.id === scheduledId)) return yield* missing(scheduledId);
        yield* sql`
          UPDATE quoting_rates_scheduled
          SET effective_date = ${effectiveDate}, changes = ${JSON.stringify(changes)}::jsonb,
              created_by = ${actor}, updated_at = now()
          WHERE id = ${scheduledId}
        `.pipe(Effect.orDie);
      });

      /** Puts in the changes whose day is `day` or earlier; how many went in. */
      const applyDue = Effect.fn("RatesSchedule.applyDue")(function* (day: string) {
        // Taken off the waiting list first, so two runs at once never put one in twice.
        const due = yield* sql`
            WITH due AS (
              DELETE FROM quoting_rates_scheduled WHERE effective_date <= ${day}::date
              RETURNING rates_key, effective_date, changes, created_by
            )
            SELECT rates_key AS "ratesKey", effective_date::text AS "effectiveDate",
                   changes::text AS changes, created_by AS "createdBy"
            FROM due ORDER BY effective_date, rates_key
          `.pipe(readDue);
        for (const next of due) {
          yield* sql`
              INSERT INTO quoting_rates (rates_key, value, previous, effective_date, updated_by)
              VALUES (${next.ratesKey}, ${next.changes}::jsonb, '{}'::jsonb,
                      ${next.effectiveDate}, ${next.createdBy})
              ON CONFLICT (rates_key) DO UPDATE
              SET value = quoting_rates.value || excluded.value, previous = quoting_rates.value,
                  effective_date = excluded.effective_date, updated_at = now(),
                  updated_by = excluded.updated_by
            `;
        }
        return due.length;
      }, atomic(sql));

      return { list, get, cancel, keep, applyDue };
    }),
  },
) {
  static readonly layer = Layer.effect(RatesSchedule, RatesSchedule.make);
}
