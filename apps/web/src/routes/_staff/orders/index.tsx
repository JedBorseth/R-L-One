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
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { createDataTableColumns } from "@/components/data-table/features";
import { ListHead } from "@/components/data-table/frozen";
import { DataTableLoadMore, useServerListQuery } from "@/components/data-table/infinite";
import { titled } from "@/components/data-table/titled";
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
import { given } from "@/lib/given";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { useRememberRecordList } from "@/lib/record-list";
import { code, literal, onlyParams } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";
import { orderBookPaging, orderBookSummaryQuery } from "@/rpc/orders";

/**
 * `week`: open orders with a line due in the next 7 days, late ones included. `acknowledge`: open
 * orders whose acknowledgement was never sent, or changed since. `taken`: every order but the
 * cancelled ones, as the figures of orders taken count them; `all` has those too.
 */
const viewLabel = {
  open: "Open",
  week: "Due this week",
  acknowledge: "To acknowledge",
  taken: "Orders taken",
  all: "All orders",
};
type View = keyof typeof viewLabel;

const iso = (value: string) => value as IsoDate;

/**
 * Each range as the filter shows it, and as an empty list says it. Not bare numbers: the router
 * would parse `?range=90` into a number. Today, this week and this month are what the dashboard's
 * "Orders taken" figures link to.
 */
const ranges = {
  today: ["Today", "today"],
  week: ["This week", "this week"],
  month: ["This month", "this month"],
  "30d": ["Last 30 days", "in the last 30 days"],
  "90d": ["Last 90 days", "in the last 90 days"],
  "12m": ["Last 12 months", "in the last 12 months"],
} as const;
type Range = keyof typeof ranges;
const rangeNames = Object.keys(ranges) as ReadonlyArray<Range>;

/** The order dates a range covers. Weeks start on Monday; the calendar ones end today. */
const rangeDates = (range: Range, today: string) => {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const from = {
    today,
    week: addDays(today, -((weekday + 6) % 7)),
    month: `${today.slice(0, 8)}01`,
    "30d": addDays(today, -30),
    "90d": addDays(today, -90),
    "12m": addDays(today, -365),
  }[range];
  const calendar = range === "today" || range === "week" || range === "month";
  return { fromDate: iso(from), ...(calendar ? { toDate: iso(today) } : {}) };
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
    const view = literal(Object.keys(viewLabel) as ReadonlyArray<View>)(search.view);
    return {
      ...tableSearch(search),
      ...given({
        starred: search.starred === true || undefined,
        view: view === "open" ? undefined : view,
        range: literal(rangeNames)(search.range),
        rep: rep !== undefined && REP_PARAM.test(rep) ? rep : undefined,
      }),
    };
  }),
  component: OrdersPage,
});

const bookLoading = (
  <Panel>
    <DataTableSkeleton columns={7} />
  </Panel>
);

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
      <ClientOnly fallback={bookLoading}>
        <OrderBook />
      </ClientOnly>
    </Page>
  );
}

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

  const change = thisMonth !== undefined && lastMonth ? (thisMonth - lastMonth) / lastMonth : null;
  const sameDays = `in the same days of ${formatMonth(monthKey(today, -1))}`;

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
        {...(change === null
          ? { footer: months && <span>none {sameDays}</span> }
          : {
              delta: {
                value: `${change > 0 ? "+" : ""}${formatPercent(change)}`,
                trend:
                  change > 0 ? ("up" as const) : change < 0 ? ("down" as const) : ("flat" as const),
              },
              deltaLabel: `vs ${formatInteger(lastMonth ?? 0)} ${sameDays}`,
            })}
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

const acknowledgementLabel: Record<AcknowledgementState, string> = {
  not_sent: "Not sent",
  sent: "Sent",
  changed: "Changed since sent",
};
const acknowledgementOptions = Object.entries(acknowledgementLabel).map(([value, label]) => ({
  value,
  label,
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

/**
 * Prices to look at, each with what its badge says: a dispute holding the order's invoices, a
 * payment to come first, or lines typed by hand.
 */
const priceFlagsOf = (order: SalesOrderSummary) => {
  const flags: Array<readonly [OrderPriceFlag, string]> = [];
  if (order.priceHeld) flags.push(["held", "Price hold"]);
  if (order.prepaymentDue) flags.push(["unpaid", order.partPaid ? "Part paid" : "To be paid"]);
  if (order.typedPriceLines > 0)
    flags.push(["typed", order.lineCount > 1 ? `${order.typedPriceLines} typed` : "Price typed"]);
  return flags;
};

const dash = <span className="text-muted-foreground/50">—</span>;

function PriceFlagBadges({ order }: { readonly order: SalesOrderSummary }) {
  const flags = priceFlagsOf(order);
  if (flags.length === 0) return dash;
  return (
    <span className="inline-flex gap-1.5">
      {flags.map(([flag, says]) => (
        <StatusBadge key={flag} tone={flag === "typed" ? "neutral" : "warning"}>
          {says}
        </StatusBadge>
      ))}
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
    ...titled("Customer PO"),
    cell: (info) =>
      info.getValue() ? (
        <span className={cn(oneLineRoom, "max-w-36 font-medium")}>{info.getValue()}</span>
      ) : (
        dash
      ),
  }),
  columnHelper.accessor("orderNo", {
    ...titled("Order"),
    cell: (info) => <Code className="text-muted-foreground">{info.getValue()}</Code>,
  }),
  columnHelper.accessor("customerName", {
    id: "customer",
    ...titled("Customer", { facet: {} }),
    cell: (info) => <NameAndCode name={info.getValue()} code={info.row.original.customerCode} />,
    filterFn: "oneOf",
  }),
  columnHelper.accessor((row) => row.repCode ?? "", {
    id: "rep",
    ...titled("Rep", { priority: 2 }),
    cell: (info) => <RepLabel code={info.row.original.repCode} />,
  }),
  columnHelper.accessor("orderDate", {
    ...titled("Ordered", { priority: 2 }),
    cell: (info) => (
      <span className="text-muted-foreground tabular">{formatDate(info.getValue())}</span>
    ),
  }),
  columnHelper.accessor("nextDueOn", {
    ...titled("Next due"),
    cell: (info) => <DueCell due={info.getValue()} />,
  }),
  columnHelper.accessor("status", {
    ...titled("Status", { priority: "phone", facet: { options: orderStatusOptions } }),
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
  }),
  columnHelper.accessor("stage", {
    ...titled("Production", { priority: 1, facet: { options: orderStageOptions } }),
    cell: (info) => <OrderStageBadge stage={info.getValue()} />,
    filterFn: "oneOf",
  }),
  columnHelper.accessor("acknowledgement", {
    ...titled("Acknowledgement", { priority: 2, facet: { options: acknowledgementOptions } }),
    cell: (info) =>
      // A cancelled order shows it only when the customer had one: they are told of that too.
      info.row.original.status === "complete" ||
      (info.row.original.status === "cancelled" && info.getValue() === "not_sent") ? (
        dash
      ) : (
        <AcknowledgementBadge state={info.getValue()} />
      ),
    filterFn: "oneOf",
  }),
  columnHelper.accessor(
    (row) =>
      priceFlagsOf(row)
        .map(([flag]) => flag)
        .join(" "),
    {
      id: "priceFlags",
      ...titled("Price check", { priority: 2, facet: { options: priceFlagOptions } }),
      cell: (info) => <PriceFlagBadges order={info.row.original} />,
      filterFn: "oneOf",
    },
  ),
  columnHelper.accessor("lineCount", {
    ...titled("Lines", { priority: 2, align: "right" }),
    cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
  }),
  columnHelper.accessor("orderValue", {
    ...titled("Value", { priority: 2, align: "right" }),
    cell: (info) => moneyIn(info.getValue(), info.row.original),
  }),
  columnHelper.accessor("outstandingValue", {
    ...titled("Outstanding", { priority: "phone", align: "right" }),
    cell: (info) =>
      (info.getValue() ?? 0) > 0 ? (
        <span className="font-medium">{moneyIn(info.getValue(), info.row.original)}</span>
      ) : (
        dash
      ),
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
  if (due === null) return dash;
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
  return myRep === undefined ? bookLoading : <OrderBookOf myRep={myRep} />;
}

function OrderBookOf({ myRep }: { readonly myRep: string | null }) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { view = "open", range } = search;
  const repNames = useRepNames();
  const defaultRep: RepChoice = myRep ? "mine" : "all";
  // Someone not (or no longer) a rep sees everyone's for "mine".
  const rep: RepChoice = search.rep === "mine" && !myRep ? "all" : (search.rep ?? defaultRep);
  const whose =
    rep === "all"
      ? ""
      : rep === "mine"
        ? " of yours"
        : rep === "none"
          ? " for customers with no rep"
          : ` for ${repNames.get(rep) ?? rep}`;
  const placed = range ? ` placed ${ranges[range][1]}` : "";
  const query = useServerListQuery();
  const today = useToday();

  const payload = useMemo((): PagedPayload<"pageSalesOrders"> => {
    const { status, acknowledgement, stage, priceFlags } = query.filters;
    return {
      ...(view === "open" || view === "week" ? { status: "open" } : {}),
      ...(view === "week" ? { dueBy: iso(weekAhead(today)) } : {}),
      ...(view === "acknowledge" ? { awaitingAcknowledgement: true } : {}),
      ...(view === "taken" ? { taken: true } : {}),
      ...(rep === "all"
        ? {}
        : { repCodes: [rep === "mine" ? (myRep ?? "") : rep === "none" ? "" : rep] }),
      ...(stage ? { stages: stage as ReadonlyArray<OrderStage> } : {}),
      ...(priceFlags ? { priceFlags: priceFlags as ReadonlyArray<OrderPriceFlag> } : {}),
      ...(range ? rangeDates(range, today) : {}),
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
  }, [view, range, query, rep, myRep, search.starred, today]);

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

  /** Puts a choice in the address; what the list opens with is left out of it. */
  const choose = (choice: { readonly [K in keyof OrdersSearch]?: OrdersSearch[K] | undefined }) =>
    navigate({ search: (prev) => given({ ...prev, ...choice }), replace: true });

  return (
    <Panel contentClassName="space-y-4">
      <ListHead className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            value={view}
            onValueChange={(next) => choose({ view: next === "open" ? undefined : (next as View) })}
            className="max-w-full min-w-0"
          >
            <TabsList className="h-8 max-w-full justify-start overflow-x-auto [scrollbar-width:none]">
              {Object.entries(viewLabel).map(([value, label]) => (
                <TabsTrigger key={value} value={value} className="px-3 text-[13px]">
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={rep}
              onValueChange={(next) => choose({ rep: next === defaultRep ? undefined : next })}
            >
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
              onChange={(starred) => choose({ starred })}
            />
            <Select
              value={range ?? "all"}
              onValueChange={(next) =>
                choose({ range: next === "all" ? undefined : (next as Range) })
              }
            >
              <SelectTrigger size="sm" className="h-8 w-[9.5rem]" aria-label="Order date range">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {rangeNames.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ranges[r][0]}
                  </SelectItem>
                ))}
                <SelectItem value="all">Any time</SelectItem>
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
                          ? `No open orders${whose} due by ${formatDate(weekAhead(todayIso()))}${placed}.`
                          : view === "open"
                            ? `No open orders${whose}${placed}.`
                            : `No orders${whose}${placed || " placed yet"}.${view === "taken" ? " Cancelled ones are under All orders." : ""}`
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
