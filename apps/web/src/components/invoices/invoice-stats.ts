import type { InvoiceRegisterSummary } from "@rl-one/domain";
import { formatMonth } from "@/lib/format";

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Headline figures for the invoice register, from the server's `invoiceSummary`. Values
 * are goods (before tax) unless named otherwise; void documents never count.
 */
export function computeInvoiceStats(summary: InvoiceRegisterSummary) {
  const months = summary.months.map((m) => ({
    label: formatMonth(m.month),
    invoiced: round(m.invoiced),
    /** Credit notes, as a positive number. */
    credited: round(m.credited),
    net: round(m.invoiced - m.credited),
  }));
  const thisMonth = months[months.length - 1]!;
  const lastMonthToDate = round(summary.lastMonthToDate);
  const credits = summary.thisMonthByType.find((t) => t.type === "credit_note");
  const queue = (q: InvoiceRegisterSummary["toIssue"]) => ({ ...q, total: round(q.total) });
  return {
    months,
    thisMonth,
    /** Net goods this month against the same days of last month; null when those had none. */
    monthToDateChange:
      lastMonthToDate > 0 ? (thisMonth.net - lastMonthToDate) / lastMonthToDate : null,
    toIssue: queue(summary.toIssue),
    awaitingPosting: queue(summary.awaitingPosting),
    creditsThisMonth: { count: credits?.count ?? 0, goods: round(credits?.goods ?? 0) },
    yearNet: round(months.reduce((sum, m) => sum + m.net, 0)),
  };
}

export type InvoiceStats = ReturnType<typeof computeInvoiceStats>;
