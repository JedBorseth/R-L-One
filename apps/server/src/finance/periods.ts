import * as Effect from "effect/Effect";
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

/** "04/2627", as OrderlineBOX writes a period. */
export const periodLabel = (yearNo: number, periodNo: number) =>
  `${String(periodNo).padStart(2, "0")}/${yearNo}`;
