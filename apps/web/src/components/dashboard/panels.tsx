import { useAtomValue } from "@effect/atom-react";
import type {
  CustomerSummary,
  DashboardSummary,
  InvoiceRegisterSummary,
  MinimumStockLine,
  OrderBookSummary,
  SalesOrderSummary,
} from "@rl-one/domain";
import { Link, type LinkProps, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  type AlertTriangleIcon,
  ArrowRightIcon,
  BanknoteIcon,
  CalendarClockIcon,
  ChartNoAxesColumnIcon,
  FactoryIcon,
  PackageXIcon,
  ReceiptTextIcon,
  SendIcon,
  ShieldAlertIcon,
} from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Code, Panel, StatCard, StatusBadge, type Tone } from "@/components/app/page";
import { ColumnChart, RankChart, Sparkline, TrendChart } from "@/components/charts/charts";
import {
  DataTable,
  DataTableColumnHeader,
  DataTableSkeleton,
  useDataTable,
} from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { ItemFlags } from "@/components/item-flags";
import { OrderRef } from "@/components/links";
import { isBelowMinimum } from "@/components/stock/below-minimum";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import {
  addDays,
  daysBetween,
  formatCompact,
  formatDate,
  formatDue,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
  formatMonth,
  formatPercent,
  IN_CAD_NOTE,
  todayIso,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { customerListAtom } from "@/rpc/customers";
import {
  dashboardMinimumStockAtom,
  dashboardSummaryQuery,
  recentOrdersAtom,
} from "@/rpc/dashboard";
import { accountingCalendarAtom } from "@/rpc/finance";
import { invoiceSummaryAtom } from "@/rpc/invoices";
import { orderBookSummaryQuery } from "@/rpc/orders";

/*
 * The dashboard's panels. Each fetches what it needs and renders as soon as that has
 * answered, instead of the whole page waiting for the slowest query; panels that share a
 * query share one call, since equal queries share an atom. The figures come from small
 * server-side summaries (`dashboardSummary`, `orderBookSummary`, `invoiceSummary`) rather
 * than lists of orders, jobs and invoices. Each query runs only when the user may call it,
 * a panel the user may not see renders nothing, and money shows only with `prices.view`.
 */

/* ------------------------------------------------------------------------------------------ */
/* Data                                                                                       */
/* ------------------------------------------------------------------------------------------ */

/**
 * The value of a loaded result (kept while it refreshes), or undefined while loading. Null
 * when the user may not call the query (`queryIf`): the panels built from it are left out.
 */
const loaded = <A, E>(result: AsyncResult.AsyncResult<A, E>): A | undefined =>
  AsyncResult.isSuccess(result) ? result.value : undefined;

/** The daily figures people check first (go-live questionnaire R3: "late job, total orders"). */
function useDaily(today: string) {
  const { canCall } = useAccess();
  return useAtomValue(queryIf(canCall("dashboardSummary"), () => dashboardSummaryQuery(today)));
}

function useInvoices(today: string) {
  const { canCall } = useAccess();
  return useAtomValue(queryIf(canCall("invoiceSummary"), () => invoiceSummaryAtom(today)));
}

function useOrderBook(today: string) {
  const { canCall } = useAccess();
  return useAtomValue(queryIf(canCall("orderBookSummary"), () => orderBookSummaryQuery(today, 12)));
}

function useLowStock() {
  const { canCall } = useAccess();
  return useAtomValue(queryIf(canCall("minimumStockList"), () => dashboardMinimumStockAtom));
}

/** Active customers on stop; null when the user may not list customers. */
function useOnStop(enabled = true) {
  const { canCall } = useAccess();
  const result = useAtomValue(queryIf(enabled && canCall("listCustomers"), () => customerListAtom));
  return AsyncResult.map(result, (customers) =>
    customers === null
      ? null
      : customers.filter((c) => c.creditStatus === "on_stop" && !c.inactive),
  );
}

/** Net sales by month, this month to date against the same days last month. */
function salesOf(invoices: InvoiceRegisterSummary) {
  const series = invoices.months.map((m) => ({
    label: formatMonth(m.month),
    value: m.invoiced - m.credited,
  }));
  const mtd = series.at(-1)?.value ?? 0;
  const yearTotal = series.reduce((sum, p) => sum + p.value, 0);
  return { series, mtd, lastMtd: invoices.lastMonthToDate, yearTotal };
}

/* ------------------------------------------------------------------------------------------ */
/* Daily figures                                                                              */
/* ------------------------------------------------------------------------------------------ */

/** Open jobs and order lines past their due date; `jobsOnly` for the shop floor. */
export function LatePanel({
  today,
  jobsOnly = false,
}: {
  readonly today: string;
  readonly jobsOnly?: boolean;
}) {
  const { can } = useAccess();
  const result = useDaily(today);
  const daily = loaded(result);
  if (daily === null) return null;
  return (
    <Panel
      title="Late"
      description={
        jobsOnly ? "Open jobs past their due date" : "Open jobs and order lines past their due date"
      }
    >
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : daily ? (
        <LateFigures
          summary={daily}
          today={today}
          showMoney={can("prices.view")}
          jobsOnly={jobsOnly}
        />
      ) : (
        <ChartSkeleton className="h-48" />
      )}
    </Panel>
  );
}

export function OrdersTakenPanel({ today }: { readonly today: string }) {
  const { can } = useAccess();
  const result = useDaily(today);
  const daily = loaded(result);
  if (daily === null) return null;
  return (
    <Panel
      title="Orders taken"
      description={`Orders received, cancelled ones left out, and the open order book · ${IN_CAD_NOTE}`}
    >
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : daily ? (
        <OrdersTakenFigures summary={daily} showMoney={can("prices.view")} />
      ) : (
        <ChartSkeleton className="h-48" />
      )}
    </Panel>
  );
}

export type HeadlineStat = "sales" | "production" | "toIssue";

/** A row of headline figures: sales this month, jobs in production, invoices to issue. */
export function HeadlineStats({
  today,
  stats,
}: {
  readonly today: string;
  readonly stats: ReadonlyArray<HeadlineStat>;
}) {
  const { can } = useAccess();
  const showMoney = can("prices.view");
  const daily = loaded(useDaily(today));
  const invoices = loaded(useInvoices(today));
  const sales = useMemo(() => (invoices ? salesOf(invoices) : undefined), [invoices]);
  const cards: Record<HeadlineStat, ReactNode> = {
    sales: showMoney && invoices !== null && (
      <StatCard
        key="sales"
        label="Sales this month"
        icon={BanknoteIcon}
        value={sales ? formatMoneyCompact(sales.mtd) : <ValueSkeleton />}
        {...(sales
          ? { delta: delta(sales.mtd, sales.lastMtd), deltaLabel: "vs same days last month" }
          : {})}
        chart={
          !sales || isFlat(sales.series) ? undefined : (
            <Sparkline
              values={sales.series.map((p) => p.value)}
              ariaLabel="Net sales, last 12 months"
            />
          )
        }
      />
    ),
    production: daily !== null && (
      <StatCard
        key="production"
        label="Jobs in production"
        icon={FactoryIcon}
        value={daily ? formatInteger(daily.jobs.inProgress) : <ValueSkeleton />}
        footer={
          daily && (
            <span>
              {formatInteger(daily.jobs.open)} queued ·{" "}
              <span className={cn(daily.lateJobs.count > 0 && "text-critical-ink font-medium")}>
                {formatInteger(daily.lateJobs.count)} past due
              </span>
            </span>
          )
        }
      />
    ),
    toIssue: invoices !== null && (
      <StatCard
        key="toIssue"
        label="To issue"
        icon={SendIcon}
        value={invoices ? formatInteger(invoices.toIssue.count) : <ValueSkeleton />}
        footer={
          invoices && (
            <span>
              {showMoney && <>{formatMoneyCompact(invoices.toIssue.total)} to invoice · </>}
              {invoices.awaitingPosting.count} to post
            </span>
          )
        }
      />
    ),
  };
  const shown = stats.map((s) => cards[s]).filter(Boolean);
  if (shown.length === 0) return null;
  return (
    <div className={cn("grid gap-4", shown.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
      {shown}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Charts                                                                                     */
/* ------------------------------------------------------------------------------------------ */

/** Invoiced goods less credit notes by month; needs `prices.view`. */
export function NetSalesPanel({
  today,
  className,
}: {
  readonly today: string;
  readonly className?: string | undefined;
}) {
  const { can } = useAccess();
  const result = useInvoices(today);
  const invoices = loaded(result);
  const sales = useMemo(() => (invoices ? salesOf(invoices) : undefined), [invoices]);
  if (!can("prices.view") || invoices === null) return null;
  return (
    <Panel
      {...(className ? { className } : {})}
      title="Net sales"
      description={`Invoiced goods less credit notes, last 12 months · ${IN_CAD_NOTE}`}
      action={
        sales && (
          <div className="text-right">
            <div className="text-lg font-semibold tracking-tight tabular">
              {formatMoneyCompact(sales.yearTotal)}
            </div>
            <div className="text-muted-foreground text-xs">12-month total</div>
          </div>
        )
      }
    >
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : !sales ? (
        <ChartSkeleton className="h-68" />
      ) : isFlat(sales.series) ? (
        <EmptyChart className="h-68">No invoices in the last 12 months.</EmptyChart>
      ) : (
        <TrendChart
          data={sales.series}
          ariaLabel="Net sales by month, last 12 months"
          format={formatMoneyCompact}
          valueLabel="Net sales"
          height={272}
        />
      )}
    </Panel>
  );
}

export function TopCustomersPanel({ today }: { readonly today: string }) {
  const { can } = useAccess();
  const result = useInvoices(today);
  const invoices = loaded(result);
  const top = useMemo(
    () => invoices?.topCustomers.map((c) => ({ label: c.customerName, value: c.netGoods })),
    [invoices],
  );
  if (!can("prices.view") || invoices === null) return null;
  return (
    <Panel
      title="Top customers"
      description={`Net sales, last 12 months · ${IN_CAD_NOTE}`}
      action={<ViewAll to="/customers" />}
    >
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : !top ? (
        <ChartSkeleton />
      ) : top.length === 0 ? (
        <EmptyChart>No invoices in the last year.</EmptyChart>
      ) : (
        <RankChart
          data={top}
          ariaLabel="Top customers by net sales"
          format={formatMoneyCompact}
          valueLabel="Net sales"
          rowHeight={36}
        />
      )}
    </Panel>
  );
}

/** Value of orders received by month; needs `prices.view`. */
export function OrderIntakePanel({ today }: { readonly today: string }) {
  const { can } = useAccess();
  const result = useOrderBook(today);
  const orders = loaded(result);
  const intake = useMemo(
    () => orders?.months.map((m) => ({ label: formatMonth(m.month), value: m.intakeValue })),
    [orders],
  );
  if (!can("prices.view") || orders === null) return null;
  return (
    <Panel title="Order intake" description={`Value of orders received by month · ${IN_CAD_NOTE}`}>
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : !intake ? (
        <ChartSkeleton className="h-75" />
      ) : isFlat(intake) ? (
        <EmptyChart className="h-75">No orders received in the last 12 months.</EmptyChart>
      ) : (
        <ColumnChart
          data={intake}
          ariaLabel="Order intake value by month"
          format={formatMoneyCompact}
          valueLabel="Orders received"
          height={300}
        />
      )}
    </Panel>
  );
}

/** Jobs planned (else due) per day over the next two weeks. */
export function ProductionLoadPanel({ today }: { readonly today: string }) {
  const result = useDaily(today);
  const daily = loaded(result);
  const load = useMemo(
    () => daily?.jobs.load.map((d) => ({ label: shortWeekday(d.day), value: d.jobs })),
    [daily],
  );
  if (daily === null) return null;
  return (
    <Panel
      title="Production load"
      description="Jobs planned or due, next 14 days"
      action={<ViewAll to="/production" />}
    >
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : !load ? (
        <ChartSkeleton className="h-75" />
      ) : isFlat(load) ? (
        <EmptyChart className="h-75">Nothing planned or due in the next 14 days.</EmptyChart>
      ) : (
        <ColumnChart
          data={load}
          ariaLabel="Jobs planned per day, next 14 days"
          format={formatCompact}
          valueLabel="Jobs"
          color="var(--chart-3)"
          height={300}
        />
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Lists                                                                                      */
/* ------------------------------------------------------------------------------------------ */

export type AttentionKind = "lateOrders" | "lateJobs" | "lowStock" | "onStop" | "posting";

/** Things to chase today, of the kinds a dashboard asks for (`include`). */
export function AttentionPanel({
  today,
  include,
  className,
}: {
  readonly today: string;
  readonly include: ReadonlyArray<AttentionKind>;
  readonly className?: string | undefined;
}) {
  const { can, canCall } = useAccess();
  const wants = (kind: AttentionKind) => include.includes(kind);
  const ordersResult = useAtomValue(
    queryIf(wants("lateOrders") && canCall("orderBookSummary"), () =>
      orderBookSummaryQuery(today, 12),
    ),
  );
  const dailyResult = useAtomValue(
    queryIf(wants("lateJobs") && canCall("dashboardSummary"), () => dashboardSummaryQuery(today)),
  );
  const lowStockResult = useAtomValue(
    queryIf(wants("lowStock") && canCall("minimumStockList"), () => dashboardMinimumStockAtom),
  );
  const onStopResult = useOnStop(wants("onStop"));
  const invoicesResult = useAtomValue(
    queryIf(wants("posting") && canCall("invoiceSummary"), () => invoiceSummaryAtom(today)),
  );
  const results: ReadonlyArray<AsyncResult.AsyncResult<unknown, unknown>> = [
    ordersResult,
    dailyResult,
    lowStockResult,
    onStopResult,
    invoicesResult,
  ];
  const failed = results.some((r) => AsyncResult.isFailure(r));
  const ready = results.every((r) => AsyncResult.isSuccess(r));
  const items = ready
    ? attentionItems({
        orders: loaded(ordersResult) ?? null,
        lateJobs: loaded(dailyResult)?.lateJobs.count ?? 0,
        lowStock: loaded(lowStockResult) ?? [],
        onStop: loaded(onStopResult) ?? [],
        invoices: loaded(invoicesResult) ?? null,
        today,
        showMoney: can("prices.view"),
      })
    : undefined;
  return (
    <Panel
      {...(className ? { className } : {})}
      title="Needs attention"
      description="Things to chase today"
    >
      {failed ? <PanelFailed /> : items ? <AttentionList items={items} /> : <ChartSkeleton />}
    </Panel>
  );
}

/** The newest orders, with how many open orders are due in the next week. */
export function RecentOrdersPanel({ today }: { readonly today: string }) {
  const { can, canCall } = useAccess();
  const result = useAtomValue(queryIf(canCall("listSalesOrders"), () => recentOrdersAtom(today)));
  const orders = loaded(useOrderBook(today));
  const recent = loaded(result);
  if (recent === null) return null;
  return (
    <Panel
      title="Recent orders"
      description={
        orders
          ? `${orders.dueThisWeek} open ${orders.dueThisWeek === 1 ? "order" : "orders"} due in the next 7 days`
          : " "
      }
      action={<ViewAll to="/orders" />}
      contentClassName="px-2 pb-2"
    >
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : recent ? (
        <RecentOrders orders={recent} showMoney={can("prices.view")} />
      ) : (
        <DataTableSkeleton rows={5} columns={6} />
      )}
    </Panel>
  );
}

/** Parts below their minimum stock, the shortest first. */
export function LowStockPanel() {
  const result = useLowStock();
  const toReorder = loaded(result);
  const lines = useMemo(() => toReorder?.filter(isBelowMinimum) ?? toReorder, [toReorder]);
  const shortest = useMemo(
    () => (lines ? [...lines].sort((a, b) => b.shortfall - a.shortfall).slice(0, 8) : undefined),
    [lines],
  );
  if (lines === null) return null;
  return (
    <Panel
      title="Below minimum stock"
      description={
        lines ? `${plural(lines.length, "part", "parts")} under their minimum` : "Parts to reorder"
      }
      action={<ViewAll to="/stock/valuation" />}
    >
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : !shortest ? (
        <ChartSkeleton />
      ) : shortest.length === 0 ? (
        <AllClear>Every part is at or above its minimum.</AllClear>
      ) : (
        <ul className="-mx-2" aria-label="Parts below minimum stock">
          {shortest.map((line) => (
            <li key={line.partId}>
              <Link
                to="/stock/$partId"
                params={{ partId: String(line.partId) }}
                className={oldestRow}
              >
                <Code>{line.partNo}</Code>
                <span className="text-muted-foreground min-w-0 flex-1 truncate">
                  {line.description}
                </span>
                <span className="text-warning-ink text-xs tabular">
                  {formatInteger(line.shortfall)} short
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Active customers on stop, who need a credit override before an order or despatch. */
export function OnStopPanel() {
  const result = useOnStop();
  const customers = loaded(result);
  if (customers === null) return null;
  return (
    <Panel
      title="On stop"
      description="Customers whose orders and shipments need a credit override"
      action={<ViewAll to="/customers" />}
    >
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : !customers ? (
        <ChartSkeleton />
      ) : customers.length === 0 ? (
        <AllClear>No customers on stop.</AllClear>
      ) : (
        <ul className="-mx-2" aria-label="Customers on stop">
          {customers.slice(0, 8).map((c) => (
            <li key={c.code}>
              <Link to="/customers/$code" params={{ code: c.code }} className={oldestRow}>
                <Code>{c.code}</Code>
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <StatusBadge tone="critical">On stop</StatusBadge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** The period invoices are issued into, and what stands between it and its period end. */
export function AccountingPeriodPanel({ today }: { readonly today: string }) {
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("getAccountingCalendar"), () => accountingCalendarAtom),
  );
  const calendar = loaded(result);
  if (calendar === null) return null;
  const current = calendar?.current;
  const daysLeft = current ? daysBetween(today, current.endsOn) : 0;
  return (
    <Panel
      title="Accounting period"
      description="The open period invoices are issued into"
      action={<ViewAll to="/finance/calendar" />}
    >
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : !calendar ? (
        <ChartSkeleton className="h-40" />
      ) : !current ? (
        <EmptyChart className="h-40">No accounting calendar yet.</EmptyChart>
      ) : (
        <div className="grid gap-6 sm:grid-cols-3">
          <FigureLink
            link={{ to: "/finance/calendar" }}
            label="Current period"
            value={`P${current.periodNo} ${current.yearNo}`}
            detail={`${formatDate(current.startsOn)} to ${formatDate(current.endsOn)}`}
          />
          <FigureLink
            link={{ to: "/finance/calendar" }}
            label="Period end"
            value={daysLeft < 0 ? "Overdue" : daysLeft === 0 ? "Today" : `${daysLeft} days`}
            detail={daysLeft < 0 ? `ended ${formatDue(current.endsOn, today)}` : "until it ends"}
            alert={daysLeft < 0}
          />
          <FigureLink
            link={{ to: "/invoices", search: { view: "issue" } }}
            label="Still to issue"
            value={formatInteger(calendar.pendingInCurrent)}
            detail={`pending, dated in the period · ${formatInteger(current.unposted)} unposted`}
            alert={daysLeft <= 0 && calendar.pendingInCurrent > 0}
          />
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Pieces                                                                                     */
/* ------------------------------------------------------------------------------------------ */

function attentionItems({
  orders,
  lateJobs,
  lowStock,
  onStop,
  invoices,
  today,
  showMoney,
}: {
  /** Null when the user may not see it; so are the invoices. */
  readonly orders: OrderBookSummary | null;
  readonly lateJobs: number;
  readonly lowStock: ReadonlyArray<MinimumStockLine>;
  readonly onStop: ReadonlyArray<CustomerSummary>;
  readonly invoices: InvoiceRegisterSummary | null;
  readonly today: string;
  readonly showMoney: boolean;
}): ReadonlyArray<AttentionItem> {
  return [
    ...(orders?.late.oldest ?? []).slice(0, 3).map((o) => ({
      key: `late-${o.orderNo}`,
      icon: CalendarClockIcon,
      tone: "critical" as Tone,
      title: (
        <>
          <OrderRef customerPo={o.customerPo} orderNo={o.orderNo} /> is late
        </>
      ),
      detail: `${o.customerName} · ${formatDue(o.nextDueOn, today)}`,
      value: showMoney ? formatMoneyCompact(o.outstandingValue) : null,
      to: "/orders" as const,
      orderNo: o.orderNo,
    })),
    ...(lateJobs > 0
      ? [
          {
            key: "late-jobs",
            icon: FactoryIcon,
            tone: "serious" as Tone,
            title: <>{lateJobs} jobs past their due date</>,
            detail: "Check the machine schedule",
            value: null,
            to: "/production" as const,
            search: { late: true as const },
          },
        ]
      : []),
    ...(lowStock.length > 0
      ? [
          {
            key: "low-stock",
            icon: PackageXIcon,
            tone: "warning" as Tone,
            title: <>{lowStock.length} parts below minimum stock</>,
            detail: lowStock
              .slice(0, 3)
              .map((p) => p.partNo)
              .join(", "),
            value: null,
            to: "/stock" as const,
          },
        ]
      : []),
    ...(onStop.length > 0
      ? [
          {
            key: "on-stop",
            icon: ShieldAlertIcon,
            tone: "critical" as Tone,
            title: <>{onStop.length} customers on stop</>,
            detail: onStop
              .slice(0, 3)
              .map((c) => c.name)
              .join(", "),
            value: null,
            to: "/customers" as const,
          },
        ]
      : []),
    ...(invoices && invoices.awaitingPosting.count > 0
      ? [
          {
            key: "posting",
            icon: ReceiptTextIcon,
            tone: "info" as Tone,
            title: <>{invoices.awaitingPosting.count} invoices to post to QuickBooks</>,
            detail: "Issued, not yet posted",
            value: null,
            to: "/invoices" as const,
          },
        ]
      : []),
  ];
}

/** A headline figure that opens the list behind it. */
export function FigureLink({
  link,
  label,
  value,
  detail,
  alert = false,
}: {
  readonly link: LinkProps;
  readonly label: string;
  readonly value: string;
  readonly detail: ReactNode;
  /** Show the value in the critical colour. */
  readonly alert?: boolean;
}) {
  return (
    <Link
      {...link}
      aria-label={`${label}: ${value}`}
      className="hover:bg-muted/60 group -m-2 block rounded-lg p-2 transition-colors"
    >
      <div className="text-muted-foreground flex items-center justify-between text-xs font-medium">
        {label}
        <ArrowRightIcon className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      <div
        className={cn(
          "mt-1 text-2xl font-semibold tracking-tight tabular",
          alert && "text-critical-ink",
        )}
      >
        {value}
      </div>
      <div className="text-muted-foreground mt-0.5 text-xs">{detail}</div>
    </Link>
  );
}

const oldestRow = "hover:bg-muted/60 flex items-baseline gap-2 rounded-md px-2 py-1.5 text-sm";

/** Late jobs and late order lines, each linking to the list behind it, and the oldest few. */
function LateFigures({
  summary,
  today,
  showMoney,
  jobsOnly,
}: {
  readonly summary: DashboardSummary;
  readonly today: string;
  /** Without, the value still to ship is left out. */
  readonly showMoney: boolean;
  /** Leave out the late order lines. */
  readonly jobsOnly: boolean;
}) {
  const { lateJobs, lateLines } = summary;
  return (
    <div className={cn("grid gap-6", !jobsOnly && "sm:grid-cols-2")}>
      <div className="space-y-3">
        <FigureLink
          link={{ to: "/production", search: { late: true } }}
          label="Late jobs"
          value={formatInteger(lateJobs.count)}
          detail="open jobs past their due date"
          alert={lateJobs.count > 0}
        />
        <ul className="-mx-2" aria-label="Most overdue jobs">
          {lateJobs.oldest.slice(0, jobsOnly ? 6 : 3).map((job) => (
            <li key={job.woNo}>
              <Link
                to="/production/$woNo"
                params={{ woNo: String(job.woNo) }}
                className={oldestRow}
              >
                <Code>{job.woNo}</Code>
                <ItemFlags ids={job.flagIds} />
                <span className="min-w-0 flex-1 break-words">{job.customerName ?? job.partNo}</span>
                <span className="text-critical-ink text-xs tabular">
                  {formatDue(job.dueOn, today)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
      {!jobsOnly && (
        <div className="space-y-3">
          <FigureLink
            link={{ to: "/order-lines", search: { dueTo: addDays(today, -1) } }}
            label="Late order lines"
            value={formatInteger(lateLines.count)}
            detail={
              showMoney
                ? `${formatMoneyCompact(lateLines.value)} still to ship`
                : "open lines past their due date"
            }
            alert={lateLines.count > 0}
          />
          <ul className="-mx-2" aria-label="Most overdue order lines">
            {lateLines.oldest.slice(0, 3).map((line) => (
              <li key={`${line.orderNo}/${line.lineNo}`}>
                <Link
                  to="/orders/$orderNo"
                  params={{ orderNo: String(line.orderNo) }}
                  className={cn(oldestRow, "flex-wrap justify-between gap-y-0")}
                >
                  <OrderRef
                    customerPo={line.customerPo}
                    orderNo={line.orderNo}
                    lineNo={line.lineNo}
                  />
                  <ItemFlags ids={line.flagIds} />
                  <span className="text-critical-ink text-xs tabular">
                    {formatDue(line.dueOn, today)}
                  </span>
                  {/* On a line of its own: the PO and order number leave a long name no room. */}
                  <span className="text-muted-foreground w-full break-words">
                    {line.customerName}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const plural = (count: number, one: string, many: string) =>
  `${formatInteger(count)} ${count === 1 ? one : many}`;

/** Orders taken today, this week and this month, and the open order book. */
function OrdersTakenFigures({
  summary,
  showMoney,
}: {
  readonly summary: DashboardSummary;
  /** Without, the figures are counts of orders instead of their value. */
  readonly showMoney: boolean;
}) {
  const { ordersTaken, openBook } = summary;
  const periods = [
    ["Today", "today", ordersTaken.today],
    ["This week", "week", ordersTaken.week],
    ["This month", "month", ordersTaken.month],
  ] as const;
  return (
    <div className="space-y-5">
      <div className="grid gap-6 sm:grid-cols-3">
        {periods.map(([label, range, taken]) => (
          <FigureLink
            key={range}
            link={{ to: "/orders", search: { view: "all", range } }}
            label={label}
            value={showMoney ? formatMoneyCompact(taken.value) : formatInteger(taken.count)}
            detail={showMoney ? plural(taken.count, "order", "orders") : "orders"}
          />
        ))}
      </div>
      <div className="border-t pt-4">
        <FigureLink
          link={{ to: "/orders" }}
          label={showMoney ? "Open order book" : "Open orders"}
          value={showMoney ? formatMoneyCompact(openBook.value) : formatInteger(openBook.orders)}
          detail={
            showMoney
              ? `${plural(openBook.orders, "open order", "open orders")} · ${plural(openBook.lines, "line", "lines")} to ship`
              : `${plural(openBook.lines, "line", "lines")} to ship`
          }
        />
      </div>
    </div>
  );
}

function ViewAll({
  to,
}: {
  readonly to: "/customers" | "/orders" | "/production" | "/stock/valuation" | "/finance/calendar";
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted-foreground -mr-2 h-7 gap-1 px-2"
      asChild
    >
      <Link to={to}>
        View all
        <ArrowRightIcon className="size-3.5" />
      </Link>
    </Button>
  );
}

/** True when a series has nothing to plot: every point is zero. */
function isFlat(points: ReadonlyArray<{ readonly value: number }>): boolean {
  return points.every((p) => p.value === 0);
}

function EmptyChart({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) {
  return (
    <div
      className={cn(
        "text-muted-foreground flex h-56 flex-col items-center justify-center gap-2 rounded-lg border border-dashed text-sm",
        className,
      )}
    >
      <ChartNoAxesColumnIcon className="text-muted-foreground/60 size-5" />
      {children}
    </div>
  );
}

function AllClear({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex h-40 flex-col items-center justify-center gap-2 text-center">
      <StatusBadge tone="success">All clear</StatusBadge>
      <p className="text-muted-foreground text-sm">{children}</p>
    </div>
  );
}

/** A panel whose query failed: the rest of the dashboard still shows. */
function PanelFailed() {
  return (
    <p className="text-critical-ink py-6 text-center text-sm">
      This couldn't load. Try reloading the page.
    </p>
  );
}

interface AttentionItem {
  readonly key: string;
  readonly icon: typeof AlertTriangleIcon;
  readonly tone: Tone;
  readonly title: ReactNode;
  readonly detail: string;
  readonly value: string | null;
  readonly to: "/orders" | "/production" | "/stock" | "/customers" | "/invoices";
  readonly search?: { readonly late: true } | undefined;
  /** Link to this order's page instead of `to`. */
  readonly orderNo?: number | undefined;
}

const attentionRow =
  "hover:bg-muted/60 flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors";

const toneIcon: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  info: "bg-info-soft text-info-ink",
  success: "bg-success-soft text-success-ink",
  warning: "bg-warning-soft text-warning-ink",
  serious: "bg-serious-soft text-serious-ink",
  critical: "bg-critical-soft text-critical-ink",
  brand: "bg-brand-soft text-foreground",
};

function AttentionList({ items }: { readonly items: ReadonlyArray<AttentionItem> }) {
  if (items.length === 0) {
    return (
      <div className="flex h-56 flex-col items-center justify-center gap-2 text-center">
        <StatusBadge tone="success">All clear</StatusBadge>
        <p className="text-muted-foreground text-sm">Nothing late, low or on stop.</p>
      </div>
    );
  }
  return (
    <ul className="-mx-2 flex flex-col">
      {items.slice(0, 6).map((item) => (
        <li key={item.key}>
          {item.orderNo === undefined ? (
            <Link to={item.to} search={item.search ?? {}} className={attentionRow}>
              <AttentionBody item={item} />
            </Link>
          ) : (
            <Link
              to="/orders/$orderNo"
              params={{ orderNo: String(item.orderNo) }}
              className={attentionRow}
            >
              <AttentionBody item={item} />
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}

function AttentionBody({ item }: { readonly item: AttentionItem }) {
  return (
    <>
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-lg",
          toneIcon[item.tone],
        )}
      >
        <item.icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{item.title}</span>
        <span className="text-muted-foreground block truncate text-xs">{item.detail}</span>
      </span>
      {item.value && <span className="text-muted-foreground text-sm tabular">{item.value}</span>}
    </>
  );
}

const orderStatusTone: Record<SalesOrderSummary["status"], Tone> = {
  open: "info",
  complete: "success",
  cancelled: "neutral",
};
const orderStatusLabel: Record<SalesOrderSummary["status"], string> = {
  open: "Open",
  complete: "Complete",
  cancelled: "Cancelled",
};

const recentColumns = createDataTableColumns<SalesOrderSummary>();
const recentOrderColumns = recentColumns.columns([
  recentColumns.accessor("orderNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Order" />,
    cell: ({ row }) => (
      <OrderRef customerPo={row.original.customerPo} orderNo={row.original.orderNo} />
    ),
    meta: { label: "Order" },
  }),
  recentColumns.accessor("customerName", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => (
      <div className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{info.getValue()}</span>
        <span className="text-muted-foreground font-mono text-xs">
          {info.row.original.customerCode}
        </span>
      </div>
    ),
    meta: { label: "Customer" },
  }),
  recentColumns.accessor("orderDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Ordered" />,
    cell: (info) => <span className="text-muted-foreground">{formatDate(info.getValue())}</span>,
    meta: { label: "Ordered" },
  }),
  recentColumns.accessor("nextDueOn", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Next due" />,
    cell: (info) => <DueCell due={info.getValue()} status={info.row.original.status} />,
    meta: { label: "Next due" },
  }),
  recentColumns.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (
      <StatusBadge tone={orderStatusTone[info.getValue()]}>
        {orderStatusLabel[info.getValue()]}
      </StatusBadge>
    ),
    meta: { label: "Status" },
  }),
  recentColumns.accessor("orderValue", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value" />,
    cell: (info) => <span className="font-medium">{formatMoney(info.getValue())}</span>,
    meta: { label: "Value", align: "right" },
  }),
]);

function DueCell({
  due,
  status,
}: {
  readonly due: string | null;
  readonly status: SalesOrderSummary["status"];
}) {
  if (!due || status !== "open") return <span className="text-muted-foreground">—</span>;
  const today = todayIso();
  const days = daysBetween(today, due);
  return (
    <span
      className={cn(
        "tabular",
        days < 0 && "text-critical-ink font-medium",
        days >= 0 && days <= 2 && "text-warning-ink font-medium",
      )}
    >
      {formatDate(due)}
      <span className="text-muted-foreground ml-1.5 text-xs font-normal">
        {formatDue(due, today)}
      </span>
    </span>
  );
}

function RecentOrders({
  orders,
  showMoney,
}: {
  readonly orders: ReadonlyArray<SalesOrderSummary>;
  readonly showMoney: boolean;
}) {
  const navigate = useNavigate();
  const table = useDataTable({
    data: orders,
    columns: recentOrderColumns,
    pageSize: 8,
    getRowId: (row) => String(row.orderNo),
    initialState: { columnVisibility: { orderValue: showMoney } },
  });
  return (
    <DataTable
      table={table}
      onRowClick={(row) =>
        navigate({ to: "/orders/$orderNo", params: { orderNo: String(row.original.orderNo) } })
      }
      emptyState={<span className="text-muted-foreground text-sm">No orders yet.</span>}
    />
  );
}

function ValueSkeleton() {
  return <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-7 w-24" />;
}

function ChartSkeleton({ className }: { readonly className?: string | undefined }) {
  return (
    <Skeleton
      role="status"
      aria-busy="true"
      aria-label="Loading"
      className={cn("h-56 w-full", className)}
    />
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Helpers                                                                                    */
/* ------------------------------------------------------------------------------------------ */

function delta(current: number, previous: number) {
  if (previous === 0) return current === 0 ? undefined : { value: "new", trend: "up" as const };
  const change = (current - previous) / Math.abs(previous);
  return {
    value: `${change > 0 ? "+" : ""}${formatPercent(change)}`,
    trend:
      Math.abs(change) < 0.005
        ? ("flat" as const)
        : change > 0
          ? ("up" as const)
          : ("down" as const),
  };
}

const weekday = new Intl.DateTimeFormat("en-CA", { weekday: "short", timeZone: "UTC" });
const shortWeekday = (iso: string) => {
  const date = new Date(`${iso}T00:00:00Z`);
  return `${weekday.format(date).slice(0, 2)} ${date.getUTCDate()}`;
};
