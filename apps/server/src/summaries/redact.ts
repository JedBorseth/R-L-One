import type {
  DashboardSummary,
  InvoiceRegisterSummary,
  MorningNumbers,
  OrderBookSummary,
  StaffUser,
} from "@rl-one/domain";

/**
 * The summaries as `user` may see them. Their money figures are selling values, so staff
 * without `prices.view` get them as zero; the counts stay. The screens hide every money
 * figure from those staff, so a zero never shows as a real value.
 */
export const redactOrderBook = (user: StaffUser, s: OrderBookSummary): OrderBookSummary =>
  user.can("prices.view")
    ? s
    : {
        ...s,
        months: s.months.map((m) => ({ ...m, intakeValue: 0 })),
        open: { ...s.open, outstandingValue: 0 },
        late: { ...s.late, oldest: s.late.oldest.map((o) => ({ ...o, outstandingValue: 0 })) },
        overdueLines: { ...s.overdueLines, value: 0 },
      };

export const redactInvoiceRegister = (
  user: StaffUser,
  s: InvoiceRegisterSummary,
): InvoiceRegisterSummary =>
  user.can("prices.view")
    ? s
    : {
        ...s,
        months: s.months.map((m) => ({ ...m, invoiced: 0, credited: 0 })),
        lastMonthToDate: 0,
        toIssue: { ...s.toIssue, total: 0 },
        awaitingPosting: { ...s.awaitingPosting, total: 0 },
        thisMonthByType: s.thisMonthByType.map((t) => ({ ...t, goods: 0, tax: 0 })),
        // Who buys the most is sales information too.
        topCustomers: [],
      };

/**
 * The dashboard's daily figures: jobs need `production.view` and orders `orders.view` (left
 * empty without), and their values `prices.view` (zero without).
 */
export const redactDashboard = (user: StaffUser, s: DashboardSummary): DashboardSummary => {
  const money = user.can("prices.view");
  const orders = user.can("orders.view");
  const jobs = user.can("production.view");
  const taken = (t: DashboardSummary["ordersTaken"]["today"]) =>
    orders ? (money ? t : { ...t, value: 0 }) : { ...t, count: 0, value: 0 };
  return {
    lateJobs: jobs ? s.lateJobs : { count: 0, oldest: [] },
    jobs: jobs ? s.jobs : { inProgress: 0, open: 0, load: [] },
    lateLines: !orders
      ? { count: 0, value: 0, oldest: [] }
      : money
        ? s.lateLines
        : {
            ...s.lateLines,
            value: 0,
            oldest: s.lateLines.oldest.map((l) => ({ ...l, outstandingValue: 0 })),
          },
    ordersTaken: {
      today: taken(s.ordersTaken.today),
      week: taken(s.ordersTaken.week),
      month: taken(s.ordersTaken.month),
    },
    openBook: !orders
      ? { orders: 0, lines: 0, value: 0 }
      : money
        ? s.openBook
        : { ...s.openBook, value: 0 },
  };
};

/**
 * The morning numbers as `user` may see them: on-time shipping needs `despatch.view`; quotes
 * won and revenue per labour hour are sales figures and need `prices.view`. Downtime and
 * efficiency are hours, for anyone who sees production (the RPC needs `production.view`).
 */
export const redactMorningNumbers = (user: StaffUser, m: MorningNumbers): MorningNumbers => ({
  ...m,
  onTime: user.can("despatch.view") ? m.onTime : null,
  quotesWon: user.can("prices.view") ? m.quotesWon : null,
  revenuePerLabourHour: user.can("prices.view") ? m.revenuePerLabourHour : null,
  redos: user.can("costs.view") ? m.redos : null,
});
