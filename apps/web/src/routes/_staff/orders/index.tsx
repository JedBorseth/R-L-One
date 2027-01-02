import { useAtomValue } from "@effect/atom-react";
import {
  type AcknowledgementState,
  type IsoDate,
  type OrderPriceFlag,
  type OrderStage,
  type SalesOrderStatus,
  type SalesOrderSummary,
  salesOrderSorts,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlarmClockIcon,
  CalendarPlusIcon,
  CircleDollarSignIcon,
  PlusIcon,
  PrinterIcon,
  ShoppingCartIcon,
} from "lucide-react";
import { useMemo } from "react";
import {
  Code,
  EmptyMessage,
  Page,
  PageHeader,
  Panel,
  StatCard,
  StatusBadge,
} from "@/components/app/page";
import { PageFigures } from "@/components/app/page-figures";
import { Sparkline } from "@/components/charts/sparkline";
import { RepLabel, useMyRepCode, useRepNames } from "@/components/customers/rep-label";
import {
  DataTable,
  DataTableColumnHeader,
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { createDataTableColumns } from "@/components/data-table/features";
import { ListHead } from "@/components/data-table/frozen";
import { DataTableLoadMore, useServerListQuery } from "@/components/data-table/infinite";
import { type TableSearch, tableSearch } from "@/components/data-table/url-state";
import { useMayEmail } from "@/components/email/email-access";
import { PickAllBox, PickBox, usePicked } from "@/components/email/picked";
import { moneyIn } from "@/components/money-in";
import { oneLineRoom } from "@/components/one-line";
import { CrossBorderBadge } from "@/components/orders/cross-border";
import { OrderBatchBar } from "@/components/orders/email-acknowledgement";
import { OrderStageBadge, orderStageOptions } from "@/components/orders/order-stage";
import { OrderStatusBadge, orderStatusOptions } from "@/components/orders/order-status";
import { NameAndCode } from "@/components/purchasing/cells";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StarredOnly } from "@/components/watching/follow-filters";
import { StarButton, starHeader, starredRowProps, useStarred } from "@/components/watching/stars";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import {
  addDays,
  daysBetween,
  formatDate,
  formatDue,
  formatInteger,
  formatMoneyCompact,
  formatMonth,
  formatPercent,
  monthKey,
  todayIso,
  weekAhead,
} from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { useRememberRecordList } from "@/lib/record-list";
import { code, onlyParams } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";
import { orderBookPaging, orderBookSummaryQuery } from "@/rpc/orders";

/**
 * `week`: open orders with a line due in the next 7 days, late ones included. `acknowledge`: open
 * orders whose acknowledgement was never sent, or changed since. `taken`: every order but the
 * cancelled ones, as the figures of orders taken count them; `all` has those too.
 */
const views = ["open", "week", "acknowledge", "taken", "all"] as const;
type View = (typeof views)[number];
// Not bare numbers: the router would parse `?range=90` into a number. Today, this week
// and this month are what the dashboard's "Orders taken" figures link to.
const ranges = ["today", "week", "month", "30d", "90d", "12m", "all"] as const;
type Range = (typeof ranges)[number];

const rangeLabel: Record<Range, string> = {
  today: "Today",
  week: "This week",
  month: "This month",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  "12m": "Last 12 months",
  all: "Any time",
};

/** How an empty list names the range: "placed today", "placed in the last 30 days". */
const rangePhrase: Record<Exclude<Range, "all">, string> = {
  today: "today",
  week: "this week",
  month: "this month",
  "30d": "in the last 30 days",
  "90d": "in the last 90 days",
  "12m": "in the last 12 months",
};

/** The orders dates a range covers. Weeks start on Monday; the calendar ones end today. */
const rangeDates = (
  range: Exclude<Range, "all">,
  today: string,
): { readonly fromDate: IsoDate; readonly toDate?: IsoDate } => {
  switch (range) {
    case "today":
      return { fromDate: iso(today), toDate: iso(today) };
    case "week": {
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
      return { fromDate: iso(addDays(today, -((weekday + 6) % 7))), toDate: iso(today) };
    }
    case "month":
      return { fromDate: iso(`${today.slice(0, 8)}01`), toDate: iso(today) };
    case "30d":
      return { fromDate: iso(addDays(today, -30)) };
    case "90d":
      return { fromDate: iso(addDays(today, -90)) };
    case "12m":
      return { fromDate: iso(addDays(today, -365)) };
  }
};

/**
 * Whose orders: `mine` (the signed-in user's rep, Setup › Users), `all`, `none` (customers
 * with no rep) or a rep code. Left out: their own when they are a rep, else everyone's.
 */
type RepChoice = "mine" | "all" | "none" | (string & {});
const REP_PARAM = /^(mine|all|none|[A-Z0-9][A-Z0-9_.-]{0,19})$/;

interface OrdersSearch extends TableSearch {
  /** Only the orders the signed-in user starred. */
  readonly starred?: boolean;
  readonly view?: View;
  readonly range?: Range;
  readonly rep?: RepChoice;
}

export const Route = createFileRoute("/_staff/orders/")({
  validateSearch: onlyParams((search: Record<string, unknown>): OrdersSearch => {
    const rep = code(search.rep);
    return {
      ...tableSearch(search),
      ...(search.starred === true ? { starred: true } : {}),
      ...(views.includes(search.view as View) && search.view !== "open"
        ? { view: search.view as View }
        : {}),
      ...(ranges.includes(search.range as Range) && search.range !== "all"
        ? { range: search.range as Range }
        : {}),
      ...(rep !== undefined && REP_PARAM.test(rep) ? { rep } : {}),
    };
  }),
  component: OrdersPage,
});

function OrdersPage() {
  const { can, canCall } = useAccess();
  return (
    <Page>
      <PageHeader
        title="Sales orders"
        description="The order book: every customer order, what it is worth and what is left to ship."
        actions={
          <>
            {can("prices.view") && canCall("listOrderAcknowledgements") && (
              <Button size="sm" variant="outline" asChild>
                <Link to="/orders/acknowledgements">
                  <PrinterIcon />
                  Print acknowledgements
                </Link>
              </Button>
            )}
            {canCall("enterSalesOrder") && (
              <Button size="sm" asChild>
                <Link to="/orders/new">
                  <PlusIcon />
                  New order
                </Link>
              </Button>
            )}
          </>
        }
      />
      <PageFigures page="/orders">
        <ClientOnly fallback={<StatsSkeleton />}>
          <OrderStats />
        </ClientOnly>
      </PageFigures>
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

function OrderStats() {
  const prices = useAccess().can("prices.view");
  const today = useToday();
  // One small summary instead of the open orders, six months of orders and every overdue
  // line. It covers twelve months, like the dashboard's, so the two share one result.
  const result = useAtomValue(orderBookSummaryQuery(today, 12));
  const summary = AsyncResult.isSuccess(result) ? result.value : undefined;

  const open = summary?.open;
  const months = summary?.months.slice(-6);
  const overdue = summary?.overdueLines;
  const thisMonth = months?.at(-1)?.orders;
  // As many days of last month as this one has had: part of a month against all of one says nothing.
  const lastMonth = summary?.lastMonthToDate;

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
        value={open ? formatInteger(open.count) : <ValueSkeleton />}
        footer={
          open && (
            <span>
              for {formatInteger(open.customers)} customer{open.customers === 1 ? "" : "s"}
            </span>
          )
        }
      />
      {prices && (
        <StatCard
          label="Outstanding value"
          icon={CircleDollarSignIcon}
          value={open ? formatMoneyCompact(open.outstandingValue) : <ValueSkeleton />}
          footer={open && <span>still to ship on open lines</span>}
        />
      )}
      <StatCard
        label="Orders this month"
        link={{ to: "/orders", search: { view: "taken", range: "month", rep: "all" } }}
        icon={CalendarPlusIcon}
        value={thisMonth !== undefined ? formatInteger(thisMonth) : <ValueSkeleton />}
        delta={monthDelta}
        {...(monthDelta && lastMonth !== undefined
          ? {
              deltaLabel: `vs ${formatInteger(lastMonth)} in the same days of ${formatMonth(monthKey(today, -1))}`,
            }
          : {})}
        footer={
          months &&
          !monthDelta && <span>none in the same days of {formatMonth(monthKey(today, -1))}</span>
        }
        chart={
          months && (
            <Sparkline
              values={months.map((m) => m.orders)}
              ariaLabel="Orders per month, last six months"
            />
          )
        }
      />
      <StatCard
        label="Overdue lines"
        icon={AlarmClockIcon}
        value={
          overdue ? (
            <span className={cn(overdue.count > 0 && "text-warning-ink")}>
              {formatInteger(overdue.count)}
            </span>
          ) : (
            <ValueSkeleton />
          )
        }
        footer={
          overdue && (
            <span>
              {overdue.count === 0
                ? "nothing past due"
                : prices
                  ? `${formatMoneyCompact(overdue.value)} past due`
                  : "past their due date"}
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

const acknowledgementLabel: Record<AcknowledgementState, string> = {
  not_sent: "Not sent",
  sent: "Sent",
  changed: "Changed since sent",
};
const acknowledgementOptions = (["not_sent", "sent", "changed"] as const).map((value) => ({
  value,
  label: acknowledgementLabel[value],
}));

function AcknowledgementBadge({ state }: { readonly state: AcknowledgementState }) {
  if (state === "sent") return <span className="text-muted-foreground">Sent</span>;
  return (
    <StatusBadge tone={state === "changed" ? "warning" : "neutral"}>
      {acknowledgementLabel[state]}
    </StatusBadge>
  );
}

const priceFlagOptions: ReadonlyArray<{ readonly value: OrderPriceFlag; readonly label: string }> =
  [
    { value: "typed", label: "Price typed" },
    { value: "held", label: "On price hold" },
    { value: "unpaid", label: "Waiting for payment" },
  ];

const priceFlagsOf = (order: SalesOrderSummary): ReadonlyArray<OrderPriceFlag> => [
  ...(order.priceHeld ? (["held"] as const) : []),
  ...(order.prepaymentDue ? (["unpaid"] as const) : []),
  ...(order.typedPriceLines > 0 ? (["typed"] as const) : []),
];

/** Prices to look at: a dispute holding the order's invoices, or lines typed by hand. */
function PriceFlagBadges({ order }: { readonly order: SalesOrderSummary }) {
  if (!order.priceHeld && !order.prepaymentDue && order.typedPriceLines === 0) {
    return <span className="text-muted-foreground/50">—</span>;
  }
  return (
    <span className="inline-flex gap-1.5">
      {order.priceHeld && <StatusBadge tone="warning">Price hold</StatusBadge>}
      {order.prepaymentDue && (
        <StatusBadge tone="warning">{order.partPaid ? "Part paid" : "To be paid"}</StatusBadge>
      )}
      {order.typedPriceLines > 0 && (
        <StatusBadge tone="neutral">
          {order.lineCount > 1 ? `${order.typedPriceLines} typed` : "Price typed"}
        </StatusBadge>
      )}
    </span>
  );
}

const columnHelper = createDataTableColumns<SalesOrderSummary>();

const columns = columnHelper.columns([
  columnHelper.display({
    id: "star",
    header: () => starHeader,
    cell: ({ row }) => (
      <StarButton row={{ orderNo: row.original.orderNo }} name={`order ${row.original.orderNo}`} />
    ),
    enableHiding: false,
    meta: { cellClassName: "w-9 pr-0" },
  }),
  columnHelper.accessor("customerPo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer PO" />,
    cell: (info) =>
      info.getValue() ? (
        <span className={cn(oneLineRoom, "max-w-36 font-medium")}>{info.getValue()}</span>
      ) : (
        <span className="text-muted-foreground/50">—</span>
      ),
    meta: { label: "Customer PO" },
  }),
  columnHelper.accessor("orderNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Order" />,
    cell: (info) => <Code className="text-muted-foreground">{info.getValue()}</Code>,
    meta: { label: "Order" },
  }),
  columnHelper.accessor("customerName", {
    id: "customer",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => <NameAndCode name={info.getValue()} code={info.row.original.customerCode} />,
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {} },
  }),
  columnHelper.accessor((row) => row.repCode ?? "", {
    id: "rep",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Rep" />,
    cell: (info) => <RepLabel code={info.row.original.repCode} />,
    meta: { priority: 2, label: "Rep" },
  }),
  columnHelper.accessor("orderDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Ordered" />,
    cell: (info) => (
      <span className="text-muted-foreground tabular">{formatDate(info.getValue())}</span>
    ),
    meta: { priority: 2, label: "Ordered" },
  }),
  columnHelper.accessor("nextDueOn", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Next due" />,
    cell: (info) => <DueCell due={info.getValue()} />,
    meta: { label: "Next due" },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (
      <span className="inline-flex gap-1.5">
        <OrderStatusBadge
          status={info.getValue()}
          late={isLate(info.row.original.nextDueOn)}
          undelivered={info.row.original.undelivered}
          closedShort={info.row.original.closedShort}
        />
        {info.row.original.crossBorder && <CrossBorderBadge />}
      </span>
    ),
    filterFn: "oneOf",
    meta: { priority: "phone", label: "Status", facet: { options: orderStatusOptions } },
  }),
  columnHelper.accessor("stage", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Production" />,
    cell: (info) => <OrderStageBadge stage={info.getValue()} />,
    filterFn: "oneOf",
    meta: { priority: 1, label: "Production", facet: { options: orderStageOptions } },
  }),
  columnHelper.accessor("acknowledgement", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Acknowledgement" />,
    cell: (info) =>
      // A cancelled order shows it only when the customer had one: they are told of that too.
      info.row.original.status === "complete" ||
      (info.row.original.status === "cancelled" && info.getValue() === "not_sent") ? (
        <span className="text-muted-foreground/50">—</span>
      ) : (
        <AcknowledgementBadge state={info.getValue()} />
      ),
    filterFn: "oneOf",
    meta: { priority: 2, label: "Acknowledgement", facet: { options: acknowledgementOptions } },
  }),
  columnHelper.accessor((row) => priceFlagsOf(row).join(" "), {
    id: "priceFlags",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Price check" />,
    cell: (info) => <PriceFlagBadges order={info.row.original} />,
    filterFn: "oneOf",
    meta: { priority: 2, label: "Price check", facet: { options: priceFlagOptions } },
  }),
  columnHelper.accessor("lineCount", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Lines" />,
    cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
    meta: { priority: 2, label: "Lines", align: "right" },
  }),
  columnHelper.accessor("orderValue", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value" />,
    cell: (info) => moneyIn(info.getValue(), info.row.original),
    meta: { priority: 2, label: "Value", align: "right" },
  }),
  columnHelper.accessor("outstandingValue", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Outstanding" />,
    cell: (info) =>
      (info.getValue() ?? 0) > 0 ? (
        <span className="font-medium">{moneyIn(info.getValue(), info.row.original)}</span>
      ) : (
        <span className="text-muted-foreground/50">—</span>
      ),
    meta: { priority: "phone", label: "Outstanding", align: "right" },
  }),
]);

/** The ticks of the order book, for emailing the acknowledgements of those picked. */
const pickColumn = (
  picked: ReadonlySet<number>,
  pick: (orderNos: ReadonlyArray<number>, on: boolean) => void,
) =>
  columnHelper.display({
    id: "select",
    header: ({ table }) => (
      <PickAllBox
        label="Select all orders listed"
        nos={table.getRowModel().rows.map((r) => r.original.orderNo)}
        picked={picked}
        pick={pick}
      />
    ),
    cell: ({ row: { original } }) => (
      <PickBox
        label={`Select order ${original.orderNo}`}
        no={original.orderNo}
        picked={picked}
        pick={pick}
      />
    ),
    enableSorting: false,
    enableHiding: false,
    meta: { cellClassName: "w-10 pr-0" },
  });

const isLate = (due: string | null) => due !== null && daysBetween(todayIso(), due) < 0;

function DueCell({ due }: { readonly due: string | null }) {
  if (due === null) return <span className="text-muted-foreground/50">—</span>;
  const late = isLate(due);
  return (
    <span className="inline-flex items-baseline gap-1.5 tabular">
      <span data-whole="" className={cn(late ? "text-warning-ink font-medium" : "text-foreground")}>
        {formatDate(due)}
      </span>
      <span
        data-aside="note"
        className={cn("text-xs", late ? "text-warning-ink" : "text-muted-foreground")}
      >
        {formatDue(due)}
      </span>
    </span>
  );
}

/** The order book's columns the server can sort by. */
const serverSorts: ReadonlyArray<string> = salesOrderSorts;

/** Waits for the user's own rep before the first page, so a rep's list opens on theirs. */
function OrderBook() {
  const myRep = useMyRepCode();
  if (myRep === undefined) {
    return (
      <Panel>
        <DataTableSkeleton columns={7} />
      </Panel>
    );
  }
  return <OrderBookOf myRep={myRep} />;
}

function OrderBookOf({ myRep }: { readonly myRep: string | null }) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const view: View = search.view ?? "open";
  const range: Range = search.range ?? "all";
  const repNames = useRepNames();
  const defaultRep: RepChoice = myRep ? "mine" : "all";
  // Someone not (or no longer) a rep sees everyone's for "mine".
  const rep: RepChoice = search.rep === "mine" && !myRep ? "all" : (search.rep ?? defaultRep);
  const repCodes = useMemo(
    () =>
      rep === "all" ? undefined : rep === "mine" ? [myRep ?? ""] : rep === "none" ? [""] : [rep],
    [rep, myRep],
  );
  const repName = (code: string) => repNames.get(code) ?? code;
  const whose =
    rep === "all"
      ? ""
      : rep === "mine"
        ? " of yours"
        : rep === "none"
          ? " for customers with no rep"
          : ` for ${repName(rep)}`;
  const query = useServerListQuery();

  const today = useToday();

  const payload = useMemo((): PagedPayload<"pageSalesOrders"> => {
    const { status, acknowledgement, stage, priceFlags } = query.filters;
    return {
      ...(view === "open" ? { status: "open" as const } : {}),
      ...(view === "week" ? { status: "open" as const, dueBy: iso(weekAhead(today)) } : {}),
      ...(view === "acknowledge" ? { awaitingAcknowledgement: true } : {}),
      ...(view === "taken" ? { taken: true } : {}),
      ...(repCodes ? { repCodes } : {}),
      ...(stage ? { stages: stage as ReadonlyArray<OrderStage> } : {}),
      ...(priceFlags ? { priceFlags: priceFlags as ReadonlyArray<OrderPriceFlag> } : {}),
      ...(range === "all" ? {} : rangeDates(range, today)),
      ...(search.starred ? { starredOnly: true } : {}),
      ...(query.search ? { search: query.search } : {}),
      ...(status ? { statuses: status as ReadonlyArray<SalesOrderStatus> } : {}),
      ...(acknowledgement
        ? { acknowledgements: acknowledgement as ReadonlyArray<AcknowledgementState> }
        : {}),
      ...(query.sort && serverSorts.includes(query.sort.by)
        ? { sort: query.sort as { by: (typeof salesOrderSorts)[number]; desc: boolean } }
        : {}),
    };
  }, [view, range, query, repCodes, search.starred, today]);

  const prices = useAccess().can("prices.view");
  const mayEmail = useMayEmail("acknowledgement");
  const { picked, pick, clear } = usePicked();
  useRememberRecordList("pageSalesOrders", payload);
  const list = useInfiniteList("pageSalesOrders", payload, orderBookPaging);
  const { result, rows } = list;
  const table = useDataTable({
    urlState: true,
    server: { sorts: serverSorts, list },
    data: rows,
    columns: useMemo(
      () => (mayEmail ? [pickColumn(picked, pick), ...columns] : columns),
      [mayEmail, picked, pick],
    ),
    getRowId: (r) => String(r.orderNo),
    initialState: { columnVisibility: { orderValue: prices, outstandingValue: prices } },
  });
  const starred = useStarred();
  const filtered =
    query.search !== undefined || Object.keys(query.filters).length > 0 || search.starred === true;

  const setView = (next: string) =>
    navigate({
      search: ({ view: _, ...s }) => (next === "open" ? s : { ...s, view: next as View }),
      replace: true,
    });
  const setRep = (next: string) =>
    navigate({
      search: ({ rep: _, ...s }) => (next === defaultRep ? s : { ...s, rep: next as RepChoice }),
      replace: true,
    });
  const setRange = (next: string) =>
    navigate({
      search: ({ range: _, ...s }) => (next === "all" ? s : { ...s, range: next as Range }),
      replace: true,
    });

  return (
    <Panel contentClassName="space-y-4">
      <ListHead className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs value={view} onValueChange={setView} className="max-w-full min-w-0">
            <TabsList className="h-8 max-w-full justify-start overflow-x-auto [scrollbar-width:none]">
              <TabsTrigger value="open" className="px-3 text-[13px]">
                Open
              </TabsTrigger>
              <TabsTrigger value="week" className="px-3 text-[13px]">
                Due this week
              </TabsTrigger>
              <TabsTrigger value="acknowledge" className="px-3 text-[13px]">
                To acknowledge
              </TabsTrigger>
              <TabsTrigger value="taken" className="px-3 text-[13px]">
                Orders taken
              </TabsTrigger>
              <TabsTrigger value="all" className="px-3 text-[13px]">
                All orders
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={rep} onValueChange={setRep}>
              <SelectTrigger size="sm" className="h-8 w-[12rem]" aria-label="Whose orders">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {myRep && <SelectItem value="mine">My orders</SelectItem>}
                <SelectItem value="all">All reps</SelectItem>
                <SelectSeparator />
                {[...repNames].map(([code, name]) => (
                  <SelectItem key={code} value={code}>
                    {name}
                  </SelectItem>
                ))}
                {rep !== "all" && rep !== "mine" && rep !== "none" && !repNames.has(rep) && (
                  <SelectItem value={rep}>{rep}</SelectItem>
                )}
                <SelectItem value="none">No rep</SelectItem>
              </SelectContent>
            </Select>
            <StarredOnly
              starred={search.starred === true}
              onChange={(starred) =>
                navigate({
                  search: ({ starred: _, ...s }) => (starred ? { ...s, starred } : s),
                  replace: true,
                })
              }
            />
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
        </div>
        <DataTableToolbar table={table} searchPlaceholder="Search orders, customers, POs…">
          <ExportCsvButton
            table={table}
            columns={async () => {
              const m = await import("@/components/exports/list-columns");
              return m.withRepNames(m.salesOrderCsvColumns, repNames);
            }}
            filename="sales-orders"
            fetchAll={list.fetchAll}
          />
        </DataTableToolbar>
      </ListHead>
      {AsyncResult.builder(result)
        .onInitial(() => <DataTableSkeleton columns={7} />)
        .onFailure((cause) => (
          <EmptyMessage
            icon={ShoppingCartIcon}
            title="Couldn't load the order book"
            description={describeCause(cause)}
          />
        ))
        .onSuccess(() => (
          <>
            <DataTable
              table={table}
              linkColumn="orderNo"
              rowProps={(row) => starredRowProps(starred({ orderNo: row.orderNo }))}
              getRowLink={(row) => ({
                to: "/orders/$orderNo",
                params: { orderNo: String(row.orderNo) },
              })}
              emptyState={
                <EmptyMessage
                  icon={ShoppingCartIcon}
                  title={filtered ? "No orders match" : "No orders here"}
                  description={
                    filtered
                      ? "Try another search or clear the filters."
                      : view === "acknowledge"
                        ? `Every open order's acknowledgement${whose} has been sent, and none has changed since.`
                        : view === "week"
                          ? `No open orders${whose} due by ${formatDate(weekAhead(todayIso()))}${range === "all" ? "" : ` placed ${rangePhrase[range]}`}.`
                          : view === "open"
                            ? `No open orders${whose}${range === "all" ? "" : ` placed ${rangePhrase[range]}`}.`
                            : `No orders${whose} placed ${range === "all" ? "yet" : rangePhrase[range]}.${view === "taken" ? " Cancelled ones are under All orders." : ""}`
                  }
                />
              }
            />
            <DataTableLoadMore list={list} noun="orders" />
          </>
        ))
        .render()}
      <OrderBatchBar orderNos={[...picked]} onClear={clear} />
    </Panel>
  );
}
