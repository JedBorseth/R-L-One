import type { InvoiceRegisterSummary } from "@rl-one/domain";
import { formatMonth } from "@/lib/format";

/**
 * Headline figures for the invoice register, from the server's `invoiceSummary`. Values
 * are goods (before tax) unless named otherwise; void documents never count.
 */

export interface MonthBucket {
  readonly key: string;
  readonly label: string;
  /** Goods value of invoices and manual invoices. */
  readonly invoiced: number;
  /** Goods value of credit notes, as a positive number. */
  readonly credited: number;
  readonly net: number;
}

export interface InvoiceStats {
  readonly months: ReadonlyArray<MonthBucket>;
  readonly thisMonth: MonthBucket;
  /** Net goods this month to date vs the same days of last month; null when last month had none. */
  readonly monthToDateChange: number | null;
  readonly lastMonthToDate: number;
  readonly toIssue: {
    readonly count: number;
    readonly total: number;
    readonly oldestDays: number | null;
  };
  readonly awaitingPosting: {
    readonly count: number;
    readonly total: number;
    readonly oldestDays: number | null;
  };
  readonly creditsThisMonth: { readonly count: number; readonly goods: number };
  readonly yearNet: number;
}

export function computeInvoiceStats(summary: InvoiceRegisterSummary): InvoiceStats {
  const months = summary.months.map(
    (m): MonthBucket => ({
      key: m.month,
      label: formatMonth(m.month),
      invoiced: round(m.invoiced),
      credited: round(m.credited),
      net: round(m.invoiced - m.credited),
    }),
  );
  const thisMonth = months[months.length - 1] as MonthBucket;
  const lastMonthToDate = round(summary.lastMonthToDate);
  const credits = summary.thisMonthByType.find((t) => t.type === "credit_note");
  const queue = (q: InvoiceRegisterSummary["toIssue"]) => ({ ...q, total: round(q.total) });
  return {
    months,
    thisMonth,
    lastMonthToDate,
    monthToDateChange:
      lastMonthToDate > 0 ? (thisMonth.net - lastMonthToDate) / lastMonthToDate : null,
    toIssue: queue(summary.toIssue),
    awaitingPosting: queue(summary.awaitingPosting),
    creditsThisMonth: { count: credits?.count ?? 0, goods: round(credits?.goods ?? 0) },
    yearNet: round(months.reduce((sum, m) => sum + m.net, 0)),
  };
}

const round = (value: number) => Math.round(value * 100) / 100;
