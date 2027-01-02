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
  ArrowRightIcon,
  BanknoteIcon,
  CalendarClockIcon,
  ChartNoAxesColumnIcon,
  FactoryIcon,
  type LucideIcon,
  PackageXIcon,
  ReceiptTextIcon,
  SendIcon,
  ShieldAlertIcon,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useMemo } from "react";
import { Code, Panel, StatCard, StatusBadge, type Tone } from "@/components/app/page";
import {
  type CategoryPoint,
  ColumnChart,
  RankChart,
  Sparkline,
  TrendChart,
} from "@/components/charts/charts";
import {
  AllClear,
  ChartSkeleton,
  headed,
  loaded,
  PanelFailed,
  PanelList,
  plural,
  QueryPanel,
  type QueryPanelProps,
  usePanelQuery,
  ViewAll,
} from "@/components/dashboard/panel";
import { DataTable, DataTableSkeleton, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { ItemFlags } from "@/components/item-flags";
import { OrderRef } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { OrderStatusBadge } from "@/components/orders/order-status";
import { isBelowMinimum } from "@/components/stock/below-minimum";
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
import {
  dashboardMinimumStockAtom,
  dashboardSummaryQuery,
  onStopCustomersAtom,
  recentOrdersAtom,
} from "@/rpc/dashboard";
import { accountingCalendarAtom } from "@/rpc/finance";
import { invoiceSummaryAtom } from "@/rpc/invoices";
import { orderBookSummaryQuery } from "@/rpc/orders";

/*
 * The dashboard's panels. Each asks for what it needs and shows as soon as that has answered;
 * panels that share a query share one call, since equal queries share an atom. The figures come
 * from small server-side summaries, not lists of orders, jobs and invoices. Money shows only with
 * `prices.view`.
 */

interface Today {
  readonly today: string;
}

/** The daily figures people check first (go-live questionnaire R3: "late job, total orders"). */
const useDaily = (today: string, wanted?: boolean) =>
  usePanelQuery("dashboardSummary", () => dashboardSummaryQuery(today), wanted);
const useInvoices = (today: string, wanted?: boolean) =>
  usePanelQuery("invoiceSummary", () => invoiceSummaryAtom(today), wanted);
const useOrderBook = (today: string, wanted?: boolean) =>
  usePanelQuery("orderBookSummary", () => orderBookSummaryQuery(today, 12), wanted);
const useLowStock = (wanted?: boolean) =>
  usePanelQuery("minimumStockList", () => dashboardMinimumStockAtom, wanted);
const useOnStop = (wanted?: boolean) =>
  usePanelQuery("listCustomers", () => onStopCustomersAtom, wanted);

/** Net sales by month. */
const salesOf = (invoices: InvoiceRegisterSummary) =>
  invoices.months.map((m) => ({ label: formatMonth(m.month), value: m.invoiced - m.credited }));

/** Open jobs and order lines past their due date; `jobsOnly` for the shop floor. */
export function LatePanel({ today, jobsOnly = false }: Today & { readonly jobsOnly?: boolean }) {
  const { can } = useAccess();
  return (
    <QueryPanel
      result={useDaily(today)}
      title="Late"
      description={
        jobsOnly ? "Open jobs past their due date" : "Open jobs and order lines past their due date"
      }
      loading={<ChartSkeleton className="h-48" />}
    >
      {({ lateJobs, lateLines }) => (
        <div className={cn("grid gap-6", !jobsOnly && "sm:grid-cols-2")}>
          <div className="space-y-3">
            <FigureLink
              link={{ to: "/production", search: { late: true } }}
              label="Late jobs"
              value={formatInteger(lateJobs.count)}
              detail="open jobs past their due date"
              alert={lateJobs.count > 0}
            />
            <PanelList
              label="Most overdue jobs"
              rows={lateJobs.oldest.slice(0, jobsOnly ? 6 : 3)}
              rowKey={(job) => job.woNo}
              link={(job) => ({ to: "/production/$woNo", params: { woNo: String(job.woNo) } })}
            >
              {(job) => (
                <>
                  <Code>{job.woNo}</Code>
                  <ItemFlags ids={job.flagIds} />
                  <span className="min-w-0 flex-1 break-words">
                    {job.customerName ?? job.partNo}
                  </span>
                  <span className="text-critical-ink text-xs tabular">
                    {formatDue(job.dueOn, today)}
                  </span>
                </>
              )}
            </PanelList>
          </div>
          {!jobsOnly && (
            <div className="space-y-3">
              <FigureLink
                link={{ to: "/order-lines", search: { dueTo: addDays(today, -1) } }}
                label="Late order lines"
                value={formatInteger(lateLines.count)}
                detail={
                  can("prices.view")
                    ? `${formatMoneyCompact(lateLines.value)} still to ship`
                    : "open lines past their due date"
                }
                alert={lateLines.count > 0}
              />
              <PanelList
                label="Most overdue order lines"
                rows={lateLines.oldest.slice(0, 3)}
                rowKey={(line) => `${line.orderNo}/${line.lineNo}`}
                link={(line) => orderLink(line.orderNo)}
                className="flex-wrap justify-between gap-y-0"
              >
                {(line) => (
                  <>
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
                  </>
                )}
              </PanelList>
            </div>
          )}
        </div>
      )}
    </QueryPanel>
  );
}

const orderLink = (orderNo: number) =>
  ({ to: "/orders/$orderNo", params: { orderNo: String(orderNo) } }) as const;

/** Orders taken today, this week and this month, and the open order book. */
export function OrdersTakenPanel({ today }: Today) {
  const { can } = useAccess();
  // Without prices, the figures are counts of orders instead of their value.
  const showMoney = can("prices.view");
  return (
    <QueryPanel
      result={useDaily(today)}
      title="Orders taken"
      description={`Orders received, cancelled ones left out, and the open order book · ${IN_CAD_NOTE}`}
      loading={<ChartSkeleton className="h-48" />}
    >
      {({ ordersTaken, openBook }) => (
        <div className="space-y-5">
          <div className="grid gap-6 sm:grid-cols-3">
            {(
              [
                ["Today", "today"],
                ["This week", "week"],
                ["This month", "month"],
              ] as const
            ).map(([label, range]) => {
              const taken = ordersTaken[range];
              return (
                <FigureLink
                  key={range}
                  link={{ to: "/orders", search: { view: "taken", range, rep: "all" } }}
                  label={label}
                  value={showMoney ? formatMoneyCompact(taken.value) : formatInteger(taken.count)}
                  detail={showMoney ? plural(taken.count, "order") : "orders"}
                />
              );
            })}
          </div>
          <div className="border-t pt-4">
            <FigureLink
              link={{ to: "/orders", search: { rep: "all" } }}
              label={showMoney ? "Open order book" : "Open orders"}
              value={
                showMoney ? formatMoneyCompact(openBook.value) : formatInteger(openBook.orders)
              }
              detail={`${showMoney ? `${plural(openBook.orders, "open order")} · ` : ""}${plural(openBook.lines, "line")} to ship`}
            />
          </div>
        </div>
      )}
    </QueryPanel>
  );
}

export type HeadlineStat = "sales" | "production" | "toIssue";

/** A row of headline figures: sales this month, jobs in production, invoices to issue. */
export function HeadlineStats({
  today,
  stats,
}: Today & { readonly stats: ReadonlyArray<HeadlineStat> }) {
  const { can } = useAccess();
  const showMoney = can("prices.view");
  const daily = loaded(useDaily(today));
  const invoices = loaded(useInvoices(today));
  const sales = useMemo(() => (invoices ? salesOf(invoices) : undefined), [invoices]);
  const toDate = sales?.at(-1)?.value ?? 0;
  const cards: Record<HeadlineStat, ReactNode> = {
    sales: showMoney && invoices !== null && (
      <StatCard
        key="sales"
        label="Sales this month"
        icon={BanknoteIcon}
        value={sales ? formatMoneyCompact(toDate) : <ValueSkeleton />}
        {...(sales
          ? invoices?.lastMonthToDate
            ? {
                delta: delta(toDate, invoices.lastMonthToDate),
                deltaLabel: "vs same days last month",
              }
            : { deltaLabel: "No sales in the same days last month" }
          : {})}
        chart={
          sales &&
          !isFlat(sales) && (
            <Sparkline values={sales.map((p) => p.value)} ariaLabel="Net sales, last 12 months" />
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

const delta = (
  current: number,
  previous: number,
): NonNullable<ComponentProps<typeof StatCard>["delta"]> => {
  const change = (current - previous) / Math.abs(previous);
  return {
    value: `${change > 0 ? "+" : ""}${formatPercent(change)}`,
    trend: Math.abs(change) < 0.005 ? "flat" : change > 0 ? "up" : "down",
  };
};

interface ChartPanelProps<A, E> extends Omit<QueryPanelProps<A, E>, "loading" | "children"> {
  /** What it plots: a function that stays the same, so the chart is redrawn only for new data. */
  readonly points: (data: A) => ReadonlyArray<CategoryPoint>;
  /** The chart's height as a class, for what stands in for it. */
  readonly height?: string;
  readonly empty: string;
  readonly isEmpty?: (points: ReadonlyArray<CategoryPoint>) => boolean;
  readonly children: (points: ReadonlyArray<CategoryPoint>) => ReactNode;
}

/** A panel that is one chart. */
function ChartPanel<A, E>({
  points,
  height,
  empty,
  isEmpty = isFlat,
  children,
  ...panel
}: ChartPanelProps<A, E>) {
  const data = loaded(panel.result);
  const plotted = useMemo(() => (data ? points(data) : []), [data, points]);
  return (
    <QueryPanel {...panel} loading={<ChartSkeleton className={height} />}>
      {() =>
        isEmpty(plotted) ? <EmptyChart className={height}>{empty}</EmptyChart> : children(plotted)
      }
    </QueryPanel>
  );
}

function EmptyChart({
  className,
  children,
}: {
  readonly className: string | undefined;
  readonly children: string;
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

/** True when a series has nothing to plot: every point is zero. */
const isFlat = (points: ReadonlyArray<CategoryPoint>) => points.every((p) => p.value === 0);

/** Invoiced goods less credit notes by month; needs `prices.view`. */
export function NetSalesPanel({ today }: Today) {
  const { can } = useAccess();
  const result = useInvoices(today);
  const invoices = loaded(result);
  if (!can("prices.view")) return null;
  return (
    <ChartPanel
      result={result}
      title="Net sales"
      description={`Invoiced goods less credit notes, last 12 months · ${IN_CAD_NOTE}`}
      action={
        invoices && (
          <div className="text-right">
            <div className="text-lg font-semibold tracking-tight tabular">
              {formatMoneyCompact(salesOf(invoices).reduce((sum, p) => sum + p.value, 0))}
            </div>
            <div className="text-muted-foreground text-xs">12-month total</div>
          </div>
        )
      }
      points={salesOf}
      height="h-68"
      empty="No invoices in the last 12 months."
    >
      {(data) => (
        <TrendChart
          data={data}
          ariaLabel="Net sales by month, last 12 months"
          format={formatMoneyCompact}
          valueLabel="Net sales"
          height={272}
        />
      )}
    </ChartPanel>
  );
}

const topCustomers = (invoices: InvoiceRegisterSummary) =>
  invoices.topCustomers.map((c) => ({ label: c.customerName, value: c.netGoods }));

export function TopCustomersPanel({ today }: Today) {
  const { can } = useAccess();
  const result = useInvoices(today);
  if (!can("prices.view")) return null;
  return (
    <ChartPanel
      result={result}
      title="Top customers"
      description={`Net sales, last 12 months · ${IN_CAD_NOTE}`}
      action={<ViewAll to="/customers" />}
      points={topCustomers}
      empty="No invoices in the last year."
      isEmpty={(top) => top.length === 0}
    >
      {(data) => (
        <RankChart
          data={data}
          ariaLabel="Top customers by net sales"
          format={formatMoneyCompact}
          valueLabel="Net sales"
          rowHeight={36}
        />
      )}
    </ChartPanel>
  );
}

const intakeOf = (orders: OrderBookSummary) =>
  orders.months.map((m) => ({ label: formatMonth(m.month), value: m.intakeValue }));

/** Value of orders received by month; needs `prices.view`. */
export function OrderIntakePanel({ today }: Today) {
  const { can } = useAccess();
  const result = useOrderBook(today);
  if (!can("prices.view")) return null;
  return (
    <ChartPanel
      result={result}
      title="Order intake"
      description={`Value of orders received by month · ${IN_CAD_NOTE}`}
      points={intakeOf}
      height="h-75"
      empty="No orders received in the last 12 months."
    >
      {(data) => (
        <ColumnChart
          data={data}
          ariaLabel="Order intake value by month"
          format={formatMoneyCompact}
          valueLabel="Orders received"
          height={300}
        />
      )}
    </ChartPanel>
  );
}

const weekday = new Intl.DateTimeFormat("en-CA", { weekday: "short", timeZone: "UTC" });
const loadOf = ({ jobs }: DashboardSummary) =>
  jobs.load.map(({ day, jobs: value }) => {
    const date = new Date(`${day}T00:00:00Z`);
    return { label: `${weekday.format(date).slice(0, 2)} ${date.getUTCDate()}`, value };
  });

/** Jobs planned (else due) per day over the next two weeks. */
export function ProductionLoadPanel({ today }: Today) {
  return (
    <ChartPanel
      result={useDaily(today)}
      title="Production load"
      description="Jobs planned or due, next 14 days"
      action={<ViewAll to="/production" />}
      points={loadOf}
      height="h-75"
      empty="Nothing planned or due in the next 14 days."
    >
      {(data) => (
        <ColumnChart
          data={data}
          ariaLabel="Jobs planned per day, next 14 days"
          format={formatCompact}
          valueLabel="Jobs"
          color="var(--chart-3)"
          height={300}
        />
      )}
    </ChartPanel>
  );
}

export type AttentionKind = "lateOrders" | "lateJobs" | "lowStock" | "onStop" | "posting";

/** Things to chase today, of the kinds a dashboard asks for (`include`). */
export function AttentionPanel({
  today,
  include,
}: Today & { readonly include: ReadonlyArray<AttentionKind> }) {
  const { can } = useAccess();
  const orders = useOrderBook(today, include.includes("lateOrders"));
  const daily = useDaily(today, include.includes("lateJobs"));
  const lowStock = useLowStock(include.includes("lowStock"));
  const onStop = useOnStop(include.includes("onStop"));
  const invoices = useInvoices(today, include.includes("posting"));
  const results: ReadonlyArray<AsyncResult.AsyncResult<unknown, unknown>> = [
    orders,
    daily,
    lowStock,
    onStop,
    invoices,
  ];
  return (
    <Panel title="Needs attention" description="Things to chase today">
      {results.some(AsyncResult.isFailure) ? (
        <PanelFailed />
      ) : results.every(AsyncResult.isSuccess) ? (
        <AttentionList
          items={attentionItems({
            orders: loaded(orders)?.late.oldest ?? [],
            lateJobs: loaded(daily)?.lateJobs.count ?? 0,
            lowStock: (loaded(lowStock) ?? []).filter(isBelowMinimum),
            onStop: loaded(onStop) ?? [],
            toPost: loaded(invoices)?.awaitingPosting.count ?? 0,
            today,
            showMoney: can("prices.view"),
          })}
        />
      ) : (
        <ChartSkeleton />
      )}
    </Panel>
  );
}

interface AttentionItem {
  readonly key: string;
  readonly icon: LucideIcon;
  readonly tone: Tone;
  readonly title: ReactNode;
  readonly detail: string;
  readonly value?: string | false;
  /** Exactly what the title counts, or the order it names. */
  readonly link: LinkProps;
}

function attentionItems({
  orders,
  lateJobs,
  lowStock,
  onStop,
  toPost,
  today,
  showMoney,
}: Today & {
  readonly orders: OrderBookSummary["late"]["oldest"];
  readonly lateJobs: number;
  readonly lowStock: ReadonlyArray<MinimumStockLine>;
  readonly onStop: ReadonlyArray<CustomerSummary>;
  readonly toPost: number;
  readonly showMoney: boolean;
}) {
  const firstThree = (names: ReadonlyArray<string>) => names.slice(0, 3).join(", ");
  const items: ReadonlyArray<AttentionItem | false> = [
    ...orders.slice(0, 3).map(
      (o): AttentionItem => ({
        key: `late-${o.orderNo}`,
        icon: CalendarClockIcon,
        tone: "critical",
        title: (
          <>
            <OrderRef customerPo={o.customerPo} orderNo={o.orderNo} /> is late
          </>
        ),
        detail: `${o.customerName} · ${formatDue(o.nextDueOn, today)}`,
        value: showMoney && formatMoneyCompact(o.outstandingValue),
        link: orderLink(o.orderNo),
      }),
    ),
    lateJobs > 0 && {
      key: "late-jobs",
      icon: FactoryIcon,
      tone: "serious",
      title: <>{lateJobs} jobs past their due date</>,
      detail: "Check the machine schedule",
      link: { to: "/production", search: { late: true } },
    },
    lowStock.length > 0 && {
      key: "low-stock",
      icon: PackageXIcon,
      tone: "warning",
      title: <>{lowStock.length} parts below minimum stock</>,
      detail: firstThree(lowStock.map((p) => p.partNo)),
      link: { to: "/stock", search: { f: "level:below" } },
    },
    onStop.length > 0 && {
      key: "on-stop",
      icon: ShieldAlertIcon,
      tone: "critical",
      title: <>{onStop.length} customers on stop</>,
      detail: firstThree(onStop.map((c) => c.name)),
      link: { to: "/customers", search: { f: "creditStatus:on_stop;status:active" } },
    },
    toPost > 0 && {
      key: "posting",
      icon: ReceiptTextIcon,
      tone: "info",
      title: <>{toPost} invoices to post to QuickBooks</>,
      detail: "Issued, not yet posted",
      link: { to: "/invoices", search: { view: "post" } },
    },
  ];
  return items.filter((item) => item !== false);
}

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
  if (items.length === 0) return <AllClear height="h-56">Nothing late, low or on stop.</AllClear>;
  return (
    <ul className="-mx-2 flex flex-col">
      {items.slice(0, 6).map((item) => (
        <li key={item.key}>
          <Link
            {...item.link}
            className="hover:bg-muted/60 flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors"
          >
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
            {item.value && (
              <span className="text-muted-foreground text-sm tabular">{item.value}</span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The newest orders, with how many open orders are due in the next week. */
export function RecentOrdersPanel({ today }: Today) {
  const { can } = useAccess();
  const result = usePanelQuery("listSalesOrders", () => recentOrdersAtom(today));
  const due = loaded(useOrderBook(today))?.dueThisWeek;
  return (
    <QueryPanel
      result={result}
      title="Recent orders"
      description={
        due === undefined
          ? " "
          : `${due} open ${due === 1 ? "order" : "orders"} due in the next 7 days`
      }
      action={<ViewAll to="/orders" />}
      contentClassName="px-2 pb-2"
      loading={<DataTableSkeleton rows={5} columns={6} />}
    >
      {(recent) => <RecentOrders orders={recent} showMoney={can("prices.view")} />}
    </QueryPanel>
  );
}

const recentColumns = createDataTableColumns<SalesOrderSummary>();
const recentOrderColumns = recentColumns.columns([
  recentColumns.accessor("orderNo", {
    ...headed("Order"),
    cell: ({ row }) => (
      <OrderRef customerPo={row.original.customerPo} orderNo={row.original.orderNo} />
    ),
  }),
  recentColumns.accessor("customerName", {
    ...headed("Customer"),
    cell: (info) => <OneLine className="max-w-64 font-medium">{info.getValue()}</OneLine>,
  }),
  recentColumns.accessor("customerCode", {
    ...headed("Code", { priority: "phone" }),
    cell: (info) => <Code className="text-muted-foreground">{info.getValue()}</Code>,
  }),
  recentColumns.accessor("orderDate", {
    ...headed("Ordered", { priority: "phone" }),
    cell: (info) => <span className="text-muted-foreground">{formatDate(info.getValue())}</span>,
  }),
  recentColumns.accessor("nextDueOn", {
    ...headed("Next due"),
    cell: (info) => <DueCell due={info.getValue()} status={info.row.original.status} />,
  }),
  recentColumns.accessor("status", {
    ...headed("Status"),
    cell: (info) => (
      <OrderStatusBadge
        status={info.getValue()}
        undelivered={info.row.original.undelivered}
        closedShort={info.row.original.closedShort}
      />
    ),
  }),
  recentColumns.accessor("orderValue", {
    ...headed("Value", { align: "right" }),
    cell: (info) => <span className="font-medium">{formatMoney(info.getValue())}</span>,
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
      <span data-aside="note" className="text-muted-foreground ml-1.5 text-xs font-normal">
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
      onRowClick={(row) => navigate(orderLink(row.original.orderNo))}
      emptyState={<span className="text-muted-foreground text-sm">No orders yet.</span>}
    />
  );
}

/** Parts below their minimum stock, the shortest first. */
export function LowStockPanel() {
  const result = useLowStock();
  const count = loaded(result)?.filter(isBelowMinimum).length;
  return (
    <QueryPanel
      result={result}
      title="Below minimum stock"
      description={
        count === undefined ? "Parts to reorder" : `${plural(count, "part")} under their minimum`
      }
      action={<ViewAll to="/stock/valuation" />}
    >
      {(parts) =>
        count === 0 ? (
          <AllClear>Every part is at or above its minimum.</AllClear>
        ) : (
          <PanelList
            label="Parts below minimum stock"
            rows={parts
              .filter(isBelowMinimum)
              .sort((a, b) => b.shortfall - a.shortfall)
              .slice(0, 8)}
            rowKey={(line) => line.partId}
            link={(line) => ({ to: "/stock/$partId", params: { partId: String(line.partId) } })}
          >
            {(line) => (
              <>
                <Code>{line.partNo}</Code>
                <span className="text-muted-foreground min-w-0 flex-1 truncate">
                  {line.description}
                </span>
                <span className="text-warning-ink text-xs tabular">
                  {formatInteger(line.shortfall)} short
                </span>
              </>
            )}
          </PanelList>
        )
      }
    </QueryPanel>
  );
}

/** Active customers on stop, who need a credit override before an order or despatch. */
export function OnStopPanel() {
  return (
    <QueryPanel
      result={useOnStop()}
      title="On stop"
      description="Customers whose orders and shipments need a credit override"
      action={<ViewAll to="/customers" />}
    >
      {(customers) =>
        customers.length === 0 ? (
          <AllClear>No customers on stop.</AllClear>
        ) : (
          <PanelList
            label="Customers on stop"
            rows={customers.slice(0, 8)}
            rowKey={(c) => c.code}
            link={(c) => ({ to: "/customers/$code", params: { code: c.code } })}
          >
            {(c) => (
              <>
                <Code>{c.code}</Code>
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <StatusBadge tone="critical">On stop</StatusBadge>
              </>
            )}
          </PanelList>
        )
      }
    </QueryPanel>
  );
}

/** The period invoices are issued into, and what stands between it and its period end. */
export function AccountingPeriodPanel({ today }: Today) {
  const result = usePanelQuery("getAccountingCalendar", () => accountingCalendarAtom);
  return (
    <QueryPanel
      result={result}
      title="Accounting period"
      description="The open period invoices are issued into"
      action={<ViewAll to="/finance/calendar" />}
      loading={<ChartSkeleton className="h-40" />}
    >
      {({ current, pendingInCurrent, unpostedInCurrent }) => {
        if (!current) return <EmptyChart className="h-40">No accounting calendar yet.</EmptyChart>;
        const daysLeft = daysBetween(today, current.endsOn);
        return (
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
              detail={daysLeft < 0 ? `ended ${formatDate(current.endsOn)}` : "until it ends"}
              alert={daysLeft < 0}
            />
            <FigureLink
              link={{ to: "/invoices", search: { view: "issue", to: current.endsOn } }}
              label="Still to issue"
              value={formatInteger(pendingInCurrent)}
              detail={`pending, dated up to its last day · ${formatInteger(unpostedInCurrent)} unposted`}
              alert={daysLeft <= 0 && pendingInCurrent > 0}
            />
          </div>
        );
      }}
    </QueryPanel>
  );
}

/** A headline figure that opens the list behind it. */
function FigureLink({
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

const ValueSkeleton = () => (
  <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-7 w-24" />
);
