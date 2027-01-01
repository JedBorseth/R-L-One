import { businessDate, dateText, InvalidState, IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Give invoices the accounting period they are issued in: the open period (current or later)
 * their date falls in, else the current period (one dated in a closed period is moved first,
 * `InvoiceService.issue`). A date past the last year made has no period, and neither has any
 * before the first calendar: the invoice stays without one, in nobody's month, until that year is
 * made, which files it (`AccountingCalendarRepo`). Joins the caller's transaction, and holds the
 * current period still until it commits, so a period end or a new year waits for it.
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
              WHERE i.invoice_date <= (SELECT max(ends_on) FROM accounting_years)
            ) x
            ORDER BY x.pref LIMIT 1
          )
          WHERE i.id IN ${sql.in(invoiceIds)}
        `;
      }).pipe(Effect.orDie, Effect.withSpan("finance.assignPeriods"));

const decodeStarts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ startsOn: Schema.NullOr(IsoDate) })),
);

/**
 * The first day of the open period, every day before it being closed; null with no calendar.
 * Joins the caller's transaction and, as `assignPeriods`, holds the current period still until it
 * commits.
 */
export const openPeriodStart = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    yield* sql`SELECT 1 FROM accounting_current_period FOR SHARE`;
    const [row] = yield* sql`SELECT open_period_start()::text AS "startsOn"`.pipe(
      Effect.flatMap(decodeStarts),
    );
    return row?.startsOn ?? null;
  }).pipe(Effect.orDie, Effect.withSpan("finance.openPeriodStart"));

/** The date of issued invoice `id` when that is in a closed period, else null. */
export const closedDay = (sql: SqlClient.SqlClient, id: number) =>
  Effect.gen(function* () {
    const start = yield* openPeriodStart(sql);
    if (start === null) return null;
    const [row] = yield* sql`
      SELECT invoice_date::text AS "startsOn" FROM invoices
      WHERE id = ${id} AND invoice_date < ${start}::date
    `.pipe(Effect.flatMap(decodeStarts));
    return row?.startsOn ?? null;
  }).pipe(Effect.orDie);

/** The message of a refusal for `what` dated `on`, with `instead` the way round it. */
export const closedMessage = (what: string, on: string, instead: string) =>
  `${what} is dated ${dateText(on)}, in a closed accounting period: ${instead}`;

/**
 * Refuses to date a record (`what`) in a closed period, whose figures it would change: use the
 * first open day or later. Today will always do, so closing a period before it ends stops
 * nobody's work. Any day will do with no calendar.
 */
export const requireOpenDay = Effect.fn("finance.requireOpenDay")(function* (
  sql: SqlClient.SqlClient,
  on: IsoDate | string | undefined,
  what: string,
  record: { readonly entity: string; readonly key: string },
) {
  if (on === undefined || on >= businessDate()) return;
  const start = yield* openPeriodStart(sql);
  if (start === null || on >= start) return;
  const today = businessDate();
  const first = start < today ? start : today;
  return yield* new InvalidState({
    ...record,
    message: closedMessage(what, on, `use ${dateText(first)} or later`),
  });
});

/** "04/2627", as OrderlineBOX writes a period. */
export const periodLabel = (yearNo: number, periodNo: number) =>
  `${String(periodNo).padStart(2, "0")}/${yearNo}`;
