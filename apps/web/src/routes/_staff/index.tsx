import { useAtomValue } from "@effect/atom-react";
import type {
  CustomerSummary,
  InvoiceSummary,
  MinimumStockLine,
  SalesOrderSummary,
  WorksOrderSummary,
} from "@rl-one/domain";
import { BUSINESS_TIME_ZONE } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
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
  ShoppingCartIcon,
} from "lucide-react";
import { type ReactNode, useMemo } from "react";
import {
  Code,
  Page,
  PageHeader,
  Panel,
  StatCard,
  StatusBadge,
  type Tone,
} from "@/components/app/page";
import { ColumnChart, RankChart, Sparkline, TrendChart } from "@/components/charts/charts";
import {
  DataTable,
  DataTableColumnHeader,
  DataTableSkeleton,
  useDataTable,
} from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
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
  monthKey,
  todayIso,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  dashboardCustomersAtom,
  dashboardInvoicesAtom,
  dashboardJobsAtom,
  dashboardMinimumStockAtom,
  dashboardOrdersAtom,
} from "@/rpc/dashboard";

export const Route = createFileRoute("/_staff/")({ component: DashboardPage });

function DashboardPage() {
  const { user } = Route.useRouteContext();
  const firstName = (user.name || user.email.split("@")[0] || "").split(/[\s.]/)[0] ?? "";
  return (
    <Page>
      <PageHeader
        eyebrow={<ClientOnly fallback={<span>&nbsp;</span>}>{longToday()}</ClientOnly>}
        title={
          <ClientOnly fallback="Dashboard">
            {greeting()}
            {firstName ? `, ${capitalise(firstName)}` : ""}
          </ClientOnly>
        }
        description="Here's how the plant and the order book look today."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/production">
                <FactoryIcon />
                Production
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link to="/orders">
                <ShoppingCartIcon />
                Order book
              </Link>
            </Button>
          </>
        }
      />
      {/* Every query runs in the browser: the server has no /rpc origin to call. */}
      <ClientOnly fallback={<DashboardSkeleton />}>
        <DashboardBody />
      </ClientOnly>
    </Page>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Data                                                                                       */
/* ------------------------------------------------------------------------------------------ */

const isCredit = (invoice: InvoiceSummary) => invoice.type === "credit_note";
/** Net goods value: credit notes count against sales; void documents don't count. */
const netGoods = (invoice: InvoiceSummary) =>
  invoice.status === "void" ? 0 : isCredit(invoice) ? -invoice.goodsTotal : invoice.goodsTotal;

interface DashboardData {
  readonly today: string;
  readonly orders: ReadonlyArray<SalesOrderSummary>;
  readonly invoices: ReadonlyArray<InvoiceSummary>;
  readonly jobs: ReadonlyArray<WorksOrderSummary>;
  readonly lowStock: ReadonlyArray<MinimumStockLine>;
  readonly customers: ReadonlyArray<CustomerSummary>;
}

function DashboardBody() {
  const today = todayIso();
  const yearAgo = `${monthKey(today, -11)}-01`;
  const orders = useAtomValue(dashboardOrdersAtom(yearAgo));
  const invoices = useAtomValue(dashboardInvoicesAtom(yearAgo));
  const jobs = useAtomValue(dashboardJobsAtom);
  const lowStock = useAtomValue(dashboardMinimumStockAtom);
  const customers = useAtomValue(dashboardCustomersAtom);

  const all = AsyncResult.all({ orders, invoices, jobs, lowStock, customers });
  return AsyncResult.builder(all)
    .onInitial(() => <DashboardSkeleton />)
    .onFailure(() => (
      <Panel>
        <p className="text-critical-ink text-sm">Couldn't load the dashboard. Try reloading.</p>
      </Panel>
    ))
    .onSuccess((data) => <Dashboard data={{ today, ...data }} />)
    .render();
}

function Dashboard({ data }: { readonly data: DashboardData }) {
  const { today } = data;
  const months = useMemo(
    () => Array.from({ length: 12 }, (_, i) => monthKey(today, i - 11)),
    [today],
  );

  const sales = useMemo(() => {
    const byMonth = new Map(months.map((m) => [m, 0]));
    for (const inv of data.invoices) {
      const key = inv.invoiceDate.slice(0, 7);
      if (byMonth.has(key)) byMonth.set(key, (byMonth.get(key) ?? 0) + netGoods(inv));
    }
    const series = months.map((m) => ({ label: formatMonth(m), value: byMonth.get(m) ?? 0 }));
    // Month to date vs the same days of last month.
    const dayOfMonth = Number(today.slice(8, 10));
    const thisMonth = monthKey(today);
    const lastMonth = monthKey(today, -1);
    let mtd = 0;
    let lastMtd = 0;
    for (const inv of data.invoices) {
      const day = Number(inv.invoiceDate.slice(8, 10));
      if (inv.invoiceDate.startsWith(thisMonth)) mtd += netGoods(inv);
      else if (inv.invoiceDate.startsWith(lastMonth) && day <= dayOfMonth) lastMtd += netGoods(inv);
    }
    const yearTotal = series.reduce((sum, p) => sum + p.value, 0);
    return { series, mtd, lastMtd, yearTotal };
  }, [data.invoices, months, today]);

  const intake = useMemo(() => {
    const byMonth = new Map(months.map((m) => [m, 0]));
    for (const order of data.orders) {
      const key = order.orderDate.slice(0, 7);
      if (byMonth.has(key) && order.status !== "cancelled") {
        byMonth.set(key, (byMonth.get(key) ?? 0) + order.orderValue);
      }
    }
    return months.map((m) => ({ label: formatMonth(m), value: byMonth.get(m) ?? 0 }));
  }, [data.orders, months]);

  const book = useMemo(() => {
    const open = data.orders.filter((o) => o.status === "open");
    const late = open
      .filter((o) => o.nextDueOn !== null && o.nextDueOn < today)
      .sort((a, b) => (a.nextDueOn ?? "").localeCompare(b.nextDueOn ?? ""));
    const dueThisWeek = open.filter(
      (o) => o.nextDueOn !== null && o.nextDueOn >= today && o.nextDueOn <= addDays(today, 7),
    );
    return {
      openCount: open.length,
      outstanding: open.reduce((sum, o) => sum + o.outstandingValue, 0),
      late,
      dueThisWeek,
    };
  }, [data.orders, today]);

  const production = useMemo(() => {
    const inProgress = data.jobs.filter((j) => j.status === "in_progress");
    const open = data.jobs.filter((j) => j.status === "open");
    const late = data.jobs.filter((j) => j.dueOn < today);
    const unprinted = data.jobs.filter((j) => j.jobSheetPrintedAt === null);
    // Upcoming load: jobs due per day over the next two weeks.
    const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
    const load = days.map((day) => ({
      label: shortWeekday(day),
      value: data.jobs.filter((j) => (j.plannedOn ?? j.dueOn) === day).length,
    }));
    return { inProgress, open, late, unprinted, load };
  }, [data.jobs, today]);

  const topCustomers = useMemo(() => {
    const totals = new Map<string, number>();
    for (const inv of data.invoices) {
      totals.set(inv.customerName, (totals.get(inv.customerName) ?? 0) + netGoods(inv));
    }
    return Array.from(totals, ([label, value]) => ({ label, value }))
      .filter((p) => p.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 7);
  }, [data.invoices]);

  const finance = useMemo(() => {
    const toIssue = data.invoices.filter((i) => i.status === "pending");
    const awaitingPost = data.invoices.filter((i) => i.status === "issued");
    return {
      toIssue,
      toIssueValue: toIssue.reduce((s, i) => s + i.total, 0),
      awaitingPost,
    };
  }, [data.invoices]);

  const onStop = data.customers.filter((c) => c.creditStatus === "on_stop" && !c.inactive);
  const salesDelta = delta(sales.mtd, sales.lastMtd);
  const sparkValues = sales.series.map((p) => p.value);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Sales this month"
          icon={BanknoteIcon}
          value={formatMoneyCompact(sales.mtd)}
          delta={salesDelta}
          deltaLabel="vs same days last month"
          chart={
            isFlat(sales.series) ? undefined : (
              <Sparkline values={sparkValues} ariaLabel="Net sales, last 12 months" />
            )
          }
        />
        <StatCard
          label="Open order book"
          icon={ShoppingCartIcon}
          value={formatMoneyCompact(book.outstanding)}
          footer={
            <span>
              {formatInteger(book.openCount)} open orders ·{" "}
              <span className={cn(book.late.length > 0 && "text-critical-ink font-medium")}>
                {book.late.length} late
              </span>
            </span>
          }
        />
        <StatCard
          label="Jobs in production"
          icon={FactoryIcon}
          value={formatInteger(production.inProgress.length)}
          footer={
            <span>
              {production.open.length} queued ·{" "}
              <span className={cn(production.late.length > 0 && "text-critical-ink font-medium")}>
                {production.late.length} past due
              </span>
            </span>
          }
        />
        <StatCard
          label="To issue"
          icon={SendIcon}
          value={formatInteger(finance.toIssue.length)}
          footer={
            <span>
              {formatMoneyCompact(finance.toIssueValue)} to invoice · {finance.awaitingPost.length}{" "}
              to post
            </span>
          }
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Panel
          className="xl:col-span-2"
          title="Net sales"
          description="Invoiced goods less credit notes, last 12 months"
          action={
            <div className="text-right">
              <div className="text-lg font-semibold tracking-tight tabular">
                {formatMoneyCompact(sales.yearTotal)}
              </div>
              <div className="text-muted-foreground text-xs">12-month total</div>
            </div>
          }
        >
          {isFlat(sales.series) ? (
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
        <Panel
          title="Top customers"
          description="Net sales, last 12 months"
          action={<ViewAll to="/customers" />}
        >
          {topCustomers.length === 0 ? (
            <EmptyChart>No invoices in the last year.</EmptyChart>
          ) : (
            <RankChart
              data={topCustomers}
              ariaLabel="Top customers by net sales"
              format={formatMoneyCompact}
              valueLabel="Net sales"
              rowHeight={36}
            />
          )}
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
        <Panel title="Order intake" description="Value of orders received by month">
          {isFlat(intake) ? (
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
        <Panel
          title="Production load"
          description="Jobs planned or due, next 14 days"
          action={<ViewAll to="/production" />}
        >
          {isFlat(production.load) ? (
            <EmptyChart className="h-75">Nothing planned or due in the next 14 days.</EmptyChart>
          ) : (
            <ColumnChart
              data={production.load}
              ariaLabel="Jobs planned per day, next 14 days"
              format={formatCompact}
              valueLabel="Jobs"
              color="var(--chart-3)"
              height={300}
            />
          )}
        </Panel>
        <Panel
          className="lg:col-span-2 xl:col-span-1"
          title="Needs attention"
          description="Things to chase today"
        >
          <AttentionList
            items={[
              ...book.late.slice(0, 3).map((o) => ({
                key: `late-${o.orderNo}`,
                icon: CalendarClockIcon,
                tone: "critical" as Tone,
                title: (
                  <>
                    Order <Code>{o.orderNo}</Code> is late
                  </>
                ),
                detail: `${o.customerName} · ${formatDue(o.nextDueOn ?? today, today)}`,
                value: formatMoneyCompact(o.outstandingValue),
                to: "/orders" as const,
                orderNo: o.orderNo,
              })),
              ...(production.late.length > 0
                ? [
                    {
                      key: "late-jobs",
                      icon: FactoryIcon,
                      tone: "serious" as Tone,
                      title: <>{production.late.length} jobs past their due date</>,
                      detail: "Check the machine schedule",
                      value: null,
                      to: "/production" as const,
                    },
                  ]
                : []),
              ...(data.lowStock.length > 0
                ? [
                    {
                      key: "low-stock",
                      icon: PackageXIcon,
                      tone: "warning" as Tone,
                      title: <>{data.lowStock.length} parts below minimum stock</>,
                      detail: data.lowStock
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
              ...(finance.awaitingPost.length > 0
                ? [
                    {
                      key: "posting",
                      icon: ReceiptTextIcon,
                      tone: "info" as Tone,
                      title: <>{finance.awaitingPost.length} invoices to post to Sage</>,
                      detail: "Issued, not yet posted",
                      value: null,
                      to: "/invoices" as const,
                    },
                  ]
                : []),
            ]}
          />
        </Panel>
      </div>

      <Panel
        title="Recent orders"
        description={`${book.dueThisWeek.length} open ${book.dueThisWeek.length === 1 ? "order" : "orders"} due in the next 7 days`}
        action={<ViewAll to="/orders" />}
        contentClassName="px-2 pb-2"
      >
        <RecentOrders orders={data.orders} today={today} />
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Pieces                                                                                     */
/* ------------------------------------------------------------------------------------------ */

function ViewAll({ to }: { readonly to: "/customers" | "/orders" | "/production" }) {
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

interface AttentionItem {
  readonly key: string;
  readonly icon: typeof AlertTriangleIcon;
  readonly tone: Tone;
  readonly title: ReactNode;
  readonly detail: string;
  readonly value: string | null;
  readonly to: "/orders" | "/production" | "/stock" | "/customers" | "/invoices";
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
            <Link to={item.to} className={attentionRow}>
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
    cell: (info) => <Code>{info.getValue()}</Code>,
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
  today,
}: {
  readonly orders: ReadonlyArray<SalesOrderSummary>;
  readonly today: string;
}) {
  const navigate = useNavigate();
  const recent = useMemo(
    () =>
      // Orders dated in the future (keyed ahead by mistake) are not "recent".
      orders
        .filter((o) => o.orderDate <= today)
        .sort((a, b) => b.orderDate.localeCompare(a.orderDate) || b.orderNo - a.orderNo)
        .slice(0, 8),
    [orders, today],
  );
  const table = useDataTable({
    data: recent,
    columns: recentOrderColumns,
    pageSize: 8,
    getRowId: (row) => String(row.orderNo),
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

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-card shadow-card space-y-4 rounded-xl p-5">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-40" />
          </div>
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="bg-card shadow-card rounded-xl p-5 xl:col-span-2">
          <Skeleton className="mb-6 h-4 w-32" />
          <Skeleton className="h-64 w-full" />
        </div>
        <div className="bg-card shadow-card rounded-xl p-5">
          <Skeleton className="mb-6 h-4 w-32" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className={cn(
              "bg-card shadow-card rounded-xl p-5",
              i === 2 && "lg:col-span-2 xl:col-span-1",
            )}
          >
            <Skeleton className="mb-6 h-4 w-32" />
            <Skeleton className="h-64 w-full" />
          </div>
        ))}
      </div>
      <Panel>
        <DataTableSkeleton rows={5} columns={6} />
      </Panel>
    </div>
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

const longToday = () =>
  new Intl.DateTimeFormat("en-CA", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: BUSINESS_TIME_ZONE,
  }).format(new Date());

const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
};

const capitalise = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
