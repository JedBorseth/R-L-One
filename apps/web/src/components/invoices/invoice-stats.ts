import type { InvoiceSummary } from "@rl-one/domain";
import { daysBetween, formatMonth, monthKey, todayIso } from "@/lib/format";
import { HISTORY_MONTHS } from "@/rpc/invoices";

/**
 * Headline figures for the invoice register, computed in the browser over the rows the
 * register atom loaded. Values are goods (before tax) unless named otherwise; void
 * documents never count.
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

export function computeInvoiceStats(
  rows: ReadonlyArray<InvoiceSummary>,
  today = todayIso(),
): InvoiceStats {
  const keys = Array.from({ length: HISTORY_MONTHS }, (_, i) =>
    monthKey(today, i - (HISTORY_MONTHS - 1)),
  );
  const buckets = new Map(keys.map((key) => [key, { invoiced: 0, credited: 0 }]));
  const currentKey = monthKey(today);
  const lastKey = monthKey(today, -1);
  const dayOfMonth = Number(today.slice(8, 10));

  let lastMonthToDate = 0;
  const toIssue = { count: 0, total: 0, oldestDays: null as number | null };
  const awaitingPosting = { count: 0, total: 0, oldestDays: null as number | null };
  const creditsThisMonth = { count: 0, goods: 0 };
  const oldest = (current: number | null, days: number) =>
    current === null ? days : Math.max(current, days);

  for (const row of rows) {
    if (row.status === "void") continue;
    const credit = row.type === "credit_note";
    const key = row.invoiceDate.slice(0, 7);
    const bucket = buckets.get(key);
    if (bucket) {
      if (credit) bucket.credited += row.goodsTotal;
      else bucket.invoiced += row.goodsTotal;
    }
    if (key === lastKey && Number(row.invoiceDate.slice(8, 10)) <= dayOfMonth) {
      lastMonthToDate += credit ? -row.goodsTotal : row.goodsTotal;
    }
    if (credit && key === currentKey) {
      creditsThisMonth.count += 1;
      creditsThisMonth.goods += row.goodsTotal;
    }
    const age = daysBetween(row.invoiceDate, today);
    const signed = credit ? -row.total : row.total;
    if (row.status === "pending") {
      toIssue.count += 1;
      toIssue.total += signed;
      toIssue.oldestDays = oldest(toIssue.oldestDays, age);
    } else if (row.status === "issued") {
      awaitingPosting.count += 1;
      awaitingPosting.total += signed;
      awaitingPosting.oldestDays = oldest(awaitingPosting.oldestDays, age);
    }
  }

  const months = keys.map((key): MonthBucket => {
    const b = buckets.get(key) ?? { invoiced: 0, credited: 0 };
    return {
      key,
      label: formatMonth(key),
      invoiced: round(b.invoiced),
      credited: round(b.credited),
      net: round(b.invoiced - b.credited),
    };
  });
  const thisMonth = months[months.length - 1] as MonthBucket;
  return {
    months,
    thisMonth,
    lastMonthToDate: round(lastMonthToDate),
    monthToDateChange:
      lastMonthToDate > 0 ? (thisMonth.net - lastMonthToDate) / lastMonthToDate : null,
    toIssue: { ...toIssue, total: round(toIssue.total) },
    awaitingPosting: { ...awaitingPosting, total: round(awaitingPosting.total) },
    creditsThisMonth: { ...creditsThisMonth, goods: round(creditsThisMonth.goods) },
    yearNet: round(months.reduce((sum, m) => sum + m.net, 0)),
  };
}

const round = (value: number) => Math.round(value * 100) / 100;
