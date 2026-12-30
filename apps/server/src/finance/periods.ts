import { InvalidState, type IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Give invoices the accounting period they are issued in: the open period (current or later)
 * their date falls in, else the current period (a date in a closed period, or past the last
 * year made). No calendar yet leaves them without one. Joins the caller's transaction, and
 * holds the current period still until it commits, so a period end waits for it.
 */
export const assignPeriods = (sql: SqlClient.SqlClient, invoiceIds: ReadonlyArray<number>) =>
  invoiceIds.length === 0
    ? Effect.void
    : Effect.gen(function* () {
        yield* sql`SELECT 1 FROM accounting_current_period FOR SHARE`;
        yield* sql`
          UPDATE invoices i
          SET (period_year_no, period_no) = (
            SELECT x.year_no, x.period_no FROM (
              SELECT p.year_no, p.period_no, 0 AS pref
              FROM accounting_periods p, accounting_current_period c
              WHERE (p.year_no, p.period_no) >= (c.year_no, c.period_no)
                AND i.invoice_date BETWEEN p.starts_on AND p.ends_on
              UNION ALL
              SELECT year_no, period_no, 1 FROM accounting_current_period
            ) x
            ORDER BY x.pref LIMIT 1
          )
          WHERE i.id IN ${sql.in(invoiceIds)}
        `;
      }).pipe(Effect.orDie, Effect.withSpan("finance.assignPeriods"));

const decodeStarts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ startsOn: Schema.String })),
);
const longDate = new Intl.DateTimeFormat("en-CA", { dateStyle: "long", timeZone: "UTC" });

/**
 * Refuses a supplier's document dated before the open period starts. It keeps no period of its
 * own, as a sales invoice does: its date says which one it is in, so a date in a closed period
 * would change what was reported when the period closed. Any date will do with no calendar. Joins
 * the caller's transaction and, as `assignPeriods`, holds the current period until it commits.
 */
export const requireOpenPeriod = Effect.fn("finance.requireOpenPeriod")(function* (
  sql: SqlClient.SqlClient,
  on: IsoDate | string,
  record: { readonly entity: string; readonly key: string },
) {
  yield* sql`SELECT 1 FROM accounting_current_period FOR SHARE`.pipe(Effect.orDie);
  const [open] = yield* sql`
    SELECT p.starts_on::text AS "startsOn"
    FROM accounting_current_period c
    JOIN accounting_periods p ON p.year_no = c.year_no AND p.period_no = c.period_no
  `.pipe(Effect.flatMap(decodeStarts), Effect.orDie);
  if (open && on < open.startsOn) {
    const day = (iso: string) => longDate.format(new Date(`${iso}T00:00:00Z`));
    return yield* new InvalidState({
      ...record,
      message: `${day(on)} is in a closed accounting period: use ${day(open.startsOn)} or later`,
    });
  }
});

/** "04/2627", as OrderlineBOX writes a period. */
export const periodLabel = (yearNo: number, periodNo: number) =>
  `${String(periodNo).padStart(2, "0")}/${yearNo}`;
