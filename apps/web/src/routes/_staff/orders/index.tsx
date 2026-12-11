import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, ListSalesOrdersInput, SalesOrderSummary } from "@rl-one/domain";
import { ClientOnly, createFileRoute, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  AlarmClockIcon,
  CalendarPlusIcon,
  CircleDollarSignIcon,
  ShoppingCartIcon,
} from "lucide-react";
import { useMemo } from "react";
import { Code, EmptyMessage, Page, PageHeader, Panel, StatCard } from "@/components/app/page";
import { Sparkline } from "@/components/charts/charts";
import {
  DataTable,
  DataTableColumnHeader,
  DataTablePagination,
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { OrderStatusBadge, orderStatusOptions } from "@/components/orders/order-status";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  addDays,
  daysBetween,
  formatDate,
  formatDayMonth,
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
import { ORDER_PAGE_LIMIT, overdueLinesQuery, salesOrdersQuery } from "@/rpc/orders";

const views = ["open", "all"] as const;
type View = (typeof views)[number];
// Not bare numbers: the router would parse `?range=90` into a number.
const ranges = ["30d", "90d", "12m", "all"] as const;
type Range = (typeof ranges)[number];

const rangeDays: Record<Exclude<Range, "all">, number> = { "30d": 30, "90d": 90, "12m": 365 };

const rangeLabel: Record<Range, string> = {
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  "12m": "Last 12 months",
  all: "Any time",
};

interface OrdersSearch {
  readonly view?: View;
  readonly range?: Range;
}

export const Route = createFileRoute("/_staff/orders/")({
  validateSearch: (search: Record<string, unknown>): OrdersSearch => ({
    ...(views.includes(search.view as View) && search.view !== "open"
      ? { view: search.view as View }
      : {}),
    ...(ranges.includes(search.range as Range) && search.range !== "all"
      ? { range: search.range as Range }
      : {}),
  }),
  component: OrdersPage,
});

function OrdersPage() {
  return (
    <Page>
      <PageHeader
        title="Sales orders"
        description="The order book: every customer order, what it is worth and what is left to ship."
      />
      <ClientOnly fallback={<StatsSkeleton />}>
        <OrderStats />
      </ClientOnly>
      <ClientOnly
        fallback={
          <Panel>
            <DataTableSkeleton columns={7} />
          </Panel>
        }
      >
        <OrderBook />
      </ClientOnly>
    </Page>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Stat tiles                                                                                 */
/* ------------------------------------------------------------------------------------------ */

const iso = (value: string) => value as IsoDate;

/** Six monthly order lists (oldest first), each capped by the server's page size. */
const monthlyOrdersAtom = Atom.family((today: string) => {
  const months = Array.from({ length: 6 }, (_, i) => monthKey(today, i - 5));
  const atoms = months.map((month, i) =>
    salesOrdersQuery({
      fromDate: iso(`${month}-01`),
      ...(i === months.length - 1 ? { toDate: iso(today) } : { toDate: iso(lastDay(month)) }),
    }),
  );
  return Atom.make((get) =>
    AsyncResult.map(AsyncResult.all(atoms.map((a) => get(a))), (lists) =>
      lists.map((rows, i) => ({ month: months[i] ?? "", count: rows.length })),
    ),
  );
});

const lastDay = (month: string) => addDays(`${monthKey(`${month}-01`, 1)}-01`, -1);

function OrderStats() {
  const today = todayIso();
  const open = useAtomValue(salesOrdersQuery({ status: "open" }));
  const monthly = useAtomValue(monthlyOrdersAtom(today));
  const overdue = useAtomValue(overdueLinesQuery(iso(addDays(today, -1))));

  const openRows = AsyncResult.isSuccess(open) ? open.value : undefined;
  const months = AsyncResult.isSuccess(monthly) ? monthly.value : undefined;
  const overdueRows = AsyncResult.isSuccess(overdue) ? overdue.value : undefined;

  const outstanding = openRows?.reduce((sum, o) => sum + o.outstandingValue, 0);
  const customers = openRows ? new Set(openRows.map((o) => o.customerCode)).size : 0;
  const thisMonth = months?.at(-1)?.count;
  const lastMonth = months?.at(-2)?.count;
  const overdueValue = overdueRows?.reduce(
    (sum, l) => sum + (l.quantity > 0 ? (l.lineValue * l.outstandingQty) / l.quantity : 0),
    0,
  );
  const capped = (n: number) => (n >= ORDER_PAGE_LIMIT ? `${formatInteger(n)}+` : formatInteger(n));

  const monthDelta =
    thisMonth !== undefined && lastMonth !== undefined && lastMonth > 0
      ? (() => {
          const change = (thisMonth - lastMonth) / lastMonth;
          return {
            value: `${change > 0 ? "+" : ""}${formatPercent(change)}`,
            trend:
              change > 0 ? ("up" as const) : change < 0 ? ("down" as const) : ("flat" as const),
          };
        })()
      : undefined;

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label="Open orders"
        icon={ShoppingCartIcon}
        value={openRows ? capped(openRows.length) : <ValueSkeleton />}
        footer={
          openRows && (
            <span>
              for {formatInteger(customers)} customer{customers === 1 ? "" : "s"}
            </span>
          )
        }
      />
      <StatCard
        label="Outstanding value"
        icon={CircleDollarSignIcon}
        value={outstanding !== undefined ? formatMoneyCompact(outstanding) : <ValueSkeleton />}
        footer={openRows && <span>still to despatch on open lines</span>}
      />
      <StatCard
        label="Orders this month"
        icon={CalendarPlusIcon}
        value={thisMonth !== undefined ? capped(thisMonth) : <ValueSkeleton />}
        delta={monthDelta}
        {...(monthDelta && lastMonth !== undefined
          ? { deltaLabel: `vs ${formatInteger(lastMonth)} in ${formatMonth(monthKey(today, -1))}` }
          : {})}
        footer={months && !monthDelta && <span>none last month to compare</span>}
        chart={
          months && (
            <Sparkline
              values={months.map((m) => m.count)}
              ariaLabel="Orders per month, last six months"
            />
          )
        }
      />
      <StatCard
        label="Overdue lines"
        icon={AlarmClockIcon}
        value={
          overdueRows ? (
            <span className={cn(overdueRows.length > 0 && "text-warning-ink")}>
              {capped(overdueRows.length)}
            </span>
          ) : (
            <ValueSkeleton />
          )
        }
        footer={
          overdueValue !== undefined && (
            <span>
              {overdueRows?.length
                ? `${formatMoneyCompact(overdueValue)} past due`
                : "nothing past due"}
            </span>
          )
        }
      />
    </div>
  );
}

function ValueSkeleton() {
  return <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-7 w-20" />;
}

function StatsSkeleton() {
  return (
    <div
      className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      role="status"
      aria-busy="true"
      aria-label="Loading"
    >
      {["a", "b", "c", "d"].map((k) => (
        <div key={k} className="bg-card shadow-card h-[118px] rounded-xl p-5">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="mt-4 h-7 w-20" />
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Order book table                                                                           */
/* ------------------------------------------------------------------------------------------ */

const columnHelper = createDataTableColumns<SalesOrderSummary>();

const columns = columnHelper.columns([
  columnHelper.accessor("orderNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Order" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Order" },
  }),
  columnHelper.accessor("customerName", {
    id: "customer",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => (
      <div className="flex max-w-[220px] items-baseline gap-2">
        <span className="truncate font-medium">{info.getValue()}</span>
        <span className="text-muted-foreground font-mono text-[11.5px]">
          {info.row.original.customerCode}
        </span>
      </div>
    ),
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {} },
  }),
  columnHelper.accessor("customerPo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer PO" />,
    cell: (info) =>
      info.getValue() ? (
        <span className="text-muted-foreground block max-w-[130px] truncate">
          {info.getValue()}
        </span>
      ) : (
        <span className="text-muted-foreground/50">—</span>
      ),
    meta: { label: "Customer PO" },
  }),
  columnHelper.accessor("orderDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Ordered" />,
    cell: (info) => (
      <span className="text-muted-foreground tabular">{formatDate(info.getValue())}</span>
    ),
    meta: { label: "Ordered" },
  }),
  columnHelper.accessor("nextDueOn", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Next due" />,
    cell: (info) => <DueCell due={info.getValue()} />,
    meta: { label: "Next due" },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (
      <OrderStatusBadge status={info.getValue()} late={isLate(info.row.original.nextDueOn)} />
    ),
    filterFn: "oneOf",
    meta: { label: "Status", facet: { options: orderStatusOptions } },
  }),
  columnHelper.accessor("lineCount", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Lines" />,
    cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
    meta: { label: "Lines", align: "right" },
  }),
  columnHelper.accessor("orderValue", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value" />,
    cell: (info) => formatMoney(info.getValue()),
    meta: { label: "Value", align: "right" },
  }),
  columnHelper.accessor("outstandingValue", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Outstanding" />,
    cell: (info) =>
      info.getValue() > 0 ? (
        <span className="font-medium">{formatMoney(info.getValue())}</span>
      ) : (
        <span className="text-muted-foreground/50">—</span>
      ),
    meta: { label: "Outstanding", align: "right" },
  }),
]);

const isLate = (due: string | null) => due !== null && daysBetween(todayIso(), due) < 0;

function DueCell({ due }: { readonly due: string | null }) {
  if (due === null) return <span className="text-muted-foreground/50">—</span>;
  const late = isLate(due);
  return (
    <span className="inline-flex items-baseline gap-1.5 tabular">
      <span className={cn(late ? "text-warning-ink font-medium" : "text-foreground")}>
        {formatDayMonth(due)}
      </span>
      <span className={cn("text-xs", late ? "text-warning-ink" : "text-muted-foreground")}>
        {formatDue(due)}
      </span>
    </span>
  );
}

function OrderBook() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const view: View = search.view ?? "open";
  const range: Range = search.range ?? "all";

  const payload = useMemo((): ListSalesOrdersInput => {
    const today = todayIso();
    return {
      ...(view === "open" ? { status: "open" as const } : {}),
      ...(range === "all" ? {} : { fromDate: iso(addDays(today, -rangeDays[range])) }),
    };
  }, [view, range]);

  const result = useAtomValue(salesOrdersQuery(payload));
  const rows = AsyncResult.isSuccess(result) ? result.value : undefined;
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (r) => String(r.orderNo),
  });

  const setView = (next: string) =>
    navigate({
      search: ({ view: _, ...s }) => (next === "all" ? { ...s, view: "all" as const } : s),
      replace: true,
    });
  const setRange = (next: string) =>
    navigate({
      search: ({ range: _, ...s }) => (next === "all" ? s : { ...s, range: next as Range }),
      replace: true,
    });

  return (
    <Panel contentClassName="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={view} onValueChange={setView}>
          <TabsList className="h-8">
            <TabsTrigger value="open" className="px-3 text-[13px]">
              Open
            </TabsTrigger>
            <TabsTrigger value="all" className="px-3 text-[13px]">
              All orders
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Select value={range} onValueChange={setRange}>
          <SelectTrigger size="sm" className="h-8 w-[9.5rem]" aria-label="Order date range">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {ranges.map((r) => (
              <SelectItem key={r} value={r}>
                {rangeLabel[r]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <DataTableToolbar table={table} searchPlaceholder="Search orders, customers, POs…" />
      {AsyncResult.builder(result)
        .onInitial(() => <DataTableSkeleton columns={7} />)
        .onFailure(() => (
          <EmptyMessage
            icon={ShoppingCartIcon}
            title="Couldn't load the order book"
            description="The server did not answer. Check your connection and reload the page."
          />
        ))
        .onSuccess(() => (
          <>
            <DataTable
              table={table}
              onRowClick={(row) =>
                navigate({
                  to: "/orders/$orderNo",
                  params: { orderNo: String(row.original.orderNo) },
                })
              }
              emptyState={
                <EmptyMessage
                  icon={ShoppingCartIcon}
                  title={rows?.length ? "No orders match" : "No orders here"}
                  description={
                    rows?.length
                      ? "Try another search or clear the filters."
                      : view === "open"
                        ? `No open orders ${range === "all" ? "" : `placed in the ${rangeLabel[range].toLowerCase()}`}.`
                        : `No orders placed in the ${rangeLabel[range].toLowerCase()}.`
                  }
                />
              }
            />
            <div className="space-y-2">
              <DataTablePagination table={table} />
              {rows && rows.length >= ORDER_PAGE_LIMIT && (
                <p className="text-muted-foreground text-xs">
                  Showing the newest {formatInteger(ORDER_PAGE_LIMIT)} orders. Narrow the date range
                  to see older ones.
                </p>
              )}
            </div>
          </>
        ))
        .render()}
    </Panel>
  );
}
