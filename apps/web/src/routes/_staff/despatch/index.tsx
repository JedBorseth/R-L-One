import { useAtomValue } from "@effect/atom-react";
import {
  type DespatchStatus,
  type DespatchSummary,
  type DraftDespatchSummary,
  despatchSorts,
  tripLabel,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlertTriangleIcon,
  CalendarClockIcon,
  CoinsIcon,
  PackageCheckIcon,
  TruckIcon,
  XIcon,
} from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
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
import { CreditStatusBadge, creditStatusMeta } from "@/components/customers/customer-meta";
import {
  DataTable,
  DataTableColumnHeader,
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { ListHead } from "@/components/data-table/frozen";
import {
  DataTableLoadMore,
  DataTableScrollRows,
  useTableStateQuery,
} from "@/components/data-table/infinite";
import { CreateDespatchDialog } from "@/components/despatch/create-despatch-dialog";
import { DespatchSheet } from "@/components/despatch/despatch-sheet";
import {
  buildReadyRows,
  despatchStatusLabels,
  despatchStatusTones,
  draftLabel,
  dueBucketLabels,
  invoiceStatusLabels,
  invoiceStatusTones,
  type ReadyRow,
  startOfWeek,
} from "@/components/despatch/model";
import { OrderLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  FollowFilterControls,
  followPayload,
  isFollowing,
} from "@/components/watching/follow-filters";
import { StarButton, starHeader, starredRowProps, useStarred } from "@/components/watching/stars";
import { usePriceUnits } from "@/hooks/use-price-units";
import { useAccess } from "@/lib/access";
import {
  formatDate,
  formatDue,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
  formatNumber,
  todayIso,
} from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { followSearch, number, searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import {
  confirmedDespatchesFromAtom,
  despatchableLinesAtom,
  despatchHistoryPaging,
  noDespatchableLinesAtom,
  noOrderLinesAtom,
  openDraftsAtom,
  outstandingOrderLinesAtom,
  tripDespatchableLinesAtom,
} from "@/rpc/despatch";
import { orderDespatchableLinesAtom } from "@/rpc/orders";

const despatchSearch = searchParams({
  /** Despatch this trip's planned lines for `customer` (OrderlineBOX's trip despatch). */
  trip: number,
  customer: string,
  /** Ship this order: only its lines are listed, those ready picked ("Ship this order"). */
  order: number,
  ...followSearch,
});

export const Route = createFileRoute("/_staff/despatch/")({
  validateSearch: despatchSearch,
  component: DespatchPage,
});

function DespatchPage() {
  return (
    <ClientOnly fallback={<DespatchSkeleton />}>
      <DespatchScreen />
    </ClientOnly>
  );
}

function Header() {
  return (
    <PageHeader
      title="Shipping"
      description="Ship finished stock against open order lines. Each BOL raises its invoice."
    />
  );
}

function DespatchSkeleton() {
  return (
    <Page>
      <Header />
      <PageFigures page="/despatch">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[118px] rounded-xl" />
          ))}
        </div>
      </PageFigures>
      <Panel>
        <DataTableSkeleton columns={7} />
      </Panel>
    </Page>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Selection: one customer and one delivery address per despatch note                           */
/* -------------------------------------------------------------------------------------------- */

interface Selection {
  readonly selected: ReadonlySet<string>;
  /** The first selected row: the others must share its customer and delivery address. */
  readonly anchor: ReadyRow | null;
  readonly toggle: (row: ReadyRow) => void;
}

/** Why `row` cannot join the selection anchored on `anchor`, if it cannot. */
const blockedReason = (anchor: ReadyRow | null, row: ReadyRow): string | null => {
  // The server refuses to despatch to an account on stop; say so before anyone tries.
  if (row.line.creditStatus === "on_stop") return "The customer is on stop: shipping is refused";
  if (!anchor) return null;
  if (anchor.customerCode !== row.customerCode) return "One customer per BOL";
  if (anchor.line.deliveryAddressId !== row.line.deliveryAddressId) {
    return `One delivery address per BOL: these lines go to ${anchor.deliverTo}`;
  }
  return null;
};

const SelectionContext = createContext<Selection | null>(null);

function SelectCell({ row }: { readonly row: ReadyRow }) {
  const selection = useContext(SelectionContext);
  if (!selection) return null;
  const checked = selection.selected.has(row.id);
  const reason = blockedReason(selection.anchor, row);
  const blocked = reason !== null;
  const box = (
    <Checkbox
      checked={checked}
      disabled={blocked || row.shipQty <= 0}
      onCheckedChange={() => selection.toggle(row)}
      onClick={(e) => e.stopPropagation()}
      aria-label={`Select line ${row.orderRef}`}
    />
  );
  if (!blocked) return box;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{box}</span>
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Ready to despatch                                                                            */
/* -------------------------------------------------------------------------------------------- */

const readyHelper = createDataTableColumns<ReadyRow>();

const dueOptions = (["late", "week", "later"] as const).map((v) => ({
  value: v,
  label: dueBucketLabels[v],
}));

const readyColumns = readyHelper.columns([
  readyHelper.display({
    id: "select",
    header: () => <span className="sr-only">Select</span>,
    cell: (info) => <SelectCell row={info.row.original} />,
    enableHiding: false,
    meta: { cellClassName: "w-10 pr-0" },
  }),
  readyHelper.display({
    id: "star",
    header: () => starHeader,
    cell: (info) => {
      const { orderNo } = info.row.original.line;
      return <StarButton row={{ orderNo }} name={`order ${orderNo}`} />;
    },
    enableHiding: false,
    meta: { cellClassName: "w-9 pr-0" },
  }),
  readyHelper.accessor("customerName", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => {
      const credit = info.row.original.line.creditStatus;
      return (
        <div className="flex max-w-[15rem] flex-col items-start gap-1 compact:max-w-[17rem] compact:flex-row compact:items-center compact:gap-2">
          <span className="flex max-w-full min-w-0 items-baseline gap-2" title={info.getValue()}>
            <span className="truncate font-medium">{info.getValue()}</span>
            <Code className="text-muted-foreground">{info.row.original.customerCode}</Code>
          </span>
          {/* Null for staff without contacts.view (the shop floor). */}
          {credit !== null && credit !== "clear" && (
            <span title={creditStatusMeta[credit].hint}>
              <CreditStatusBadge status={credit} />
            </span>
          )}
        </div>
      );
    },
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {} },
  }),
  readyHelper.accessor("customerPo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer PO" />,
    cell: (info) =>
      info.getValue() ? (
        <span className="font-medium">{info.getValue()}</span>
      ) : (
        <span className="text-muted-foreground/60">—</span>
      ),
    meta: { label: "Customer PO" },
  }),
  readyHelper.accessor("orderRef", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Order / line" />,
    cell: (info) => {
      const callOff = info.row.original.callOffLabel;
      const { draftNo, dropShipPoNo } = info.row.original.line;
      return (
        <div className="flex flex-col">
          <Code>{info.getValue()}</Code>
          {callOff && <span className="text-muted-foreground text-xs">{callOff}</span>}
          {draftNo !== null && (
            <span className="text-info-ink text-xs">On draft {draftLabel(draftNo)}</span>
          )}
          {dropShipPoNo !== null && (
            <span className="text-muted-foreground text-xs">Back-to-back PO {dropShipPoNo}</span>
          )}
        </div>
      );
    },
    sortFn: "alphanumeric",
    meta: { label: "Order / line" },
  }),
  readyHelper.accessor("partNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Item" />,
    cell: (info) => (
      <div className="flex max-w-[18rem] flex-col compact:max-w-[15rem] compact:flex-row compact:items-baseline compact:gap-2">
        <Code>{info.getValue()}</Code>
        <span className="text-muted-foreground truncate text-xs">
          {info.row.original.description}
        </span>
      </div>
    ),
    meta: { label: "Item" },
  }),
  readyHelper.accessor("deliverTo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Deliver to" />,
    cell: (info) => (
      <span
        className={cn(
          "block max-w-[14rem] truncate compact:max-w-[10rem]",
          info.row.original.line.deliveryAddressId === null && "text-muted-foreground",
        )}
        title={info.getValue()}
      >
        {info.getValue()}
      </span>
    ),
    filterFn: "oneOf",
    meta: { label: "Deliver to", facet: {} },
  }),
  readyHelper.accessor("dueBucket", {
    id: "due",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Due" />,
    sortFn: (a: { original: ReadyRow }, b: { original: ReadyRow }) =>
      a.original.dueOn.localeCompare(b.original.dueOn),
    cell: (info) => {
      const row = info.row.original;
      return (
        <div className="flex flex-col compact:flex-row compact:items-baseline compact:gap-1.5">
          <span>{formatDate(row.dueOn)}</span>
          <span
            className={cn(
              "text-xs",
              row.dueBucket === "late" ? "text-critical-ink font-medium" : "text-muted-foreground",
            )}
          >
            {formatDue(row.dueOn)}
          </span>
        </div>
      );
    },
    filterFn: "oneOf",
    meta: { label: "Due", facet: { options: dueOptions } },
  }),
  readyHelper.accessor("outstanding", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Outstanding" />,
    cell: (info) => <span className="text-muted-foreground">{formatNumber(info.getValue())}</span>,
    meta: { label: "Outstanding", align: "right" },
  }),
  readyHelper.accessor("available", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="In stock" />,
    cell: (info) => <Availability row={info.row.original} />,
    meta: { label: "In stock", align: "right" },
  }),
  readyHelper.accessor("valueReady", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value ready" />,
    cell: (info) => {
      const v = info.getValue();
      return v === null ? (
        <span className="text-muted-foreground/60">—</span>
      ) : (
        <span className="font-medium">{formatMoney(v)}</span>
      );
    },
    meta: { label: "Value ready", align: "right" },
  }),
]);

/** Stock against outstanding: a small coverage bar and the figure. */
function Availability({ row }: { readonly row: ReadyRow }) {
  const covered = row.outstanding > 0 ? Math.min(1, row.available / row.outstanding) : 1;
  const full = covered >= 1;
  return (
    <div className="flex items-center justify-end gap-2.5">
      <div className="bg-muted hidden h-1.5 w-12 overflow-hidden rounded-full md:block" aria-hidden>
        <div
          className={cn("h-full rounded-full", full ? "bg-success" : "bg-warning")}
          style={{ width: `${covered * 100}%` }}
        />
      </div>
      <span className={cn("font-medium tabular", !full && "text-warning-ink")}>
        {formatNumber(row.available)}
      </span>
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* History                                                                                      */
/* -------------------------------------------------------------------------------------------- */

const historyHelper = createDataTableColumns<DespatchSummary>();

const statusOptions = (["confirmed", "cancelled"] as const).map((v) => ({
  value: v,
  label: despatchStatusLabels[v],
}));

/** The history's columns the server can sort by, and how it starts: newest BOL first. */
const historySorts: ReadonlyArray<string> = despatchSorts;
const historySort = [{ id: "despatchNo", desc: true }];

const historyColumns = historyHelper.columns([
  historyHelper.accessor("despatchNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="BOL" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "BOL" },
  }),
  historyHelper.accessor("despatchDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Date" />,
    cell: (info) => formatDate(info.getValue()),
    meta: { label: "Date" },
  }),
  historyHelper.accessor("customerName", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => (
      <span className="flex max-w-[16rem] items-baseline gap-2" title={info.getValue()}>
        <span className="truncate font-medium">{info.getValue()}</span>
        <Code className="text-muted-foreground">{info.row.original.customerCode}</Code>
      </span>
    ),
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {} },
  }),
  historyHelper.accessor("lineCount", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Lines" />,
    cell: (info) => formatInteger(info.getValue()),
    meta: { label: "Lines", align: "right" },
  }),
  historyHelper.accessor("totalQuantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Quantity" />,
    cell: (info) => <span className="text-muted-foreground">{formatNumber(info.getValue())}</span>,
    meta: { label: "Quantity", align: "right" },
  }),
  historyHelper.accessor("invoiceTotal", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value" />,
    cell: (info) => {
      const v = info.getValue();
      return v === null ? (
        <span className="text-muted-foreground/60">—</span>
      ) : (
        <span className="font-medium">{formatMoney(v)}</span>
      );
    },
    meta: { label: "Value", align: "right" },
  }),
  historyHelper.accessor("invoiceStatus", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Invoice" />,
    cell: (info) => {
      const s = info.getValue();
      return s ? (
        <StatusBadge tone={invoiceStatusTones[s]}>{invoiceStatusLabels[s]}</StatusBadge>
      ) : (
        <span className="text-muted-foreground/60">—</span>
      );
    },
    meta: { label: "Invoice" },
  }),
  historyHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (
      <StatusBadge tone={despatchStatusTones[info.getValue()]}>
        {despatchStatusLabels[info.getValue()]}
      </StatusBadge>
    ),
    filterFn: "oneOf",
    meta: { label: "Status", facet: { options: statusOptions } },
  }),
]);

const draftHelper = createDataTableColumns<DraftDespatchSummary>();

const draftColumns = draftHelper.columns([
  draftHelper.accessor("draftNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Draft" />,
    cell: (info) => (
      <Link
        to="/despatches/drafts/$draftNo"
        params={{ draftNo: String(info.getValue()) }}
        className="font-mono text-xs font-medium underline-offset-2 hover:underline"
      >
        {draftLabel(info.getValue())}
      </Link>
    ),
    meta: { label: "Draft" },
  }),
  draftHelper.accessor("despatchDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="To go" />,
    cell: (info) => formatDate(info.getValue()),
    meta: { label: "To go" },
  }),
  draftHelper.accessor("customerName", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => (
      <span className="flex max-w-[16rem] items-baseline gap-2" title={info.getValue()}>
        <span className="truncate font-medium">{info.getValue()}</span>
        <Code className="text-muted-foreground">{info.row.original.customerCode}</Code>
      </span>
    ),
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {} },
  }),
  draftHelper.accessor("deliverTo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Deliver to" />,
    cell: (info) =>
      info.getValue() || <span className="text-muted-foreground">Account address</span>,
    meta: { label: "Deliver to" },
  }),
  draftHelper.accessor("lineCount", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Lines" />,
    cell: (info) => formatInteger(info.getValue()),
    meta: { label: "Lines", align: "right" },
  }),
  draftHelper.accessor("totalQuantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Quantity" />,
    cell: (info) => <span className="text-muted-foreground">{formatNumber(info.getValue())}</span>,
    meta: { label: "Quantity", align: "right" },
  }),
  draftHelper.accessor("tripNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Trip" />,
    cell: (info) => {
      const tripNo = info.getValue();
      return tripNo === null ? (
        <span className="text-muted-foreground/60">—</span>
      ) : (
        <Code>{tripLabel(tripNo)}</Code>
      );
    },
    meta: { label: "Trip" },
  }),
]);

/* -------------------------------------------------------------------------------------------- */

function DespatchScreen() {
  const today = todayIso();
  const { can, canCall } = useAccess();
  // Order lines only give the value ready, so staff who can't see prices skip the query.
  const prices = can("prices.view") && canCall("pageOrderLines");
  const canDespatch = canCall("createDespatch");
  const search = Route.useSearch();
  const navigate = useNavigate();
  // Despatching one trip's drops for one customer: only its planned lines are listed.
  const trip =
    search.trip !== undefined && search.customer
      ? { tripNo: search.trip, customerCode: search.customer.toUpperCase() }
      : null;
  // Opened from an order to ship it.
  const orderNo = trip === null ? (search.order ?? null) : null;
  /** One trip's or one order's lines, which start picked; null while everything is listed. */
  const scope = trip ? `trip ${trip.tripNo}` : orderNo === null ? null : `order ${orderNo}`;
  const linesResult = useAtomValue(
    trip
      ? tripDespatchableLinesAtom(trip.tripNo, trip.customerCode)
      : orderNo !== null
        ? orderDespatchableLinesAtom(orderNo)
        : despatchableLinesAtom(followPayload(search)),
  );
  // The figures are everyone's, whoever the list is narrowed to.
  const everyoneResult = useAtomValue(
    trip === null ? despatchableLinesAtom() : noDespatchableLinesAtom,
  );
  const starred = useStarred();
  const draftsResult = useAtomValue(openDraftsAtom);
  const drafts = AsyncResult.isSuccess(draftsResult) ? draftsResult.value : undefined;
  const orderLinesResult = useAtomValue(prices ? outstandingOrderLinesAtom : noOrderLinesAtom);
  const history = useTableStateQuery<DespatchSummary>({ sorting: historySort });
  const historyPayload = useMemo((): PagedPayload<"pageDespatches"> => {
    const { search: text, filters, sort } = history.query;
    return {
      ...(text ? { search: text } : {}),
      ...(filters.status ? { statuses: filters.status as ReadonlyArray<DespatchStatus> } : {}),
      ...(sort && historySorts.includes(sort.by)
        ? { sort: sort as { by: (typeof despatchSorts)[number]; desc: boolean } }
        : {}),
    };
  }, [history.query]);
  const historyList = useInfiniteList("pageDespatches", historyPayload, despatchHistoryPaging);
  const historyResult = historyList.result;

  const lines = AsyncResult.isSuccess(linesResult) ? linesResult.value : undefined;
  const orderLines = AsyncResult.isSuccess(orderLinesResult) ? orderLinesResult.value : undefined;

  const { isLot } = usePriceUnits();
  const readyRows = useMemo(
    () => (lines ? buildReadyRows(lines, orderLines, today, isLot) : undefined),
    [lines, orderLines, today, isLot],
  );
  const everyone = AsyncResult.isSuccess(everyoneResult) ? everyoneResult.value : undefined;
  const figureRows = useMemo(
    () =>
      trip === null && (orderNo !== null || isFollowing(search))
        ? everyone && buildReadyRows(everyone, orderLines, today, isLot)
        : readyRows,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      trip === null,
      orderNo,
      search.rep,
      search.starred,
      everyone,
      readyRows,
      orderLines,
      today,
      isLot,
    ],
  );

  const readyTable = useDataTable({
    data: readyRows,
    columns: readyColumns,
    getRowId: (r) => r.id,
    initialState: {
      sorting: [{ id: "due", desc: false }],
      columnVisibility: { select: canDespatch, valueReady: prices },
    },
  });
  const draftTable = useDataTable({
    data: drafts,
    columns: draftColumns,
    getRowId: (d) => String(d.draftNo),
    initialState: { sorting: [{ id: "despatchDate", desc: false }] },
  });
  const historyTable = useDataTable({
    server: { sorts: historySorts },
    data: historyList.rows,
    columns: historyColumns,
    getRowId: (d) => String(d.despatchNo),
    initialState: {
      sorting: historySort,
      columnVisibility: { invoiceTotal: prices },
    },
  });
  history.bind(historyTable);

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [openDespatch, setOpenDespatch] = useState<number | null>(null);
  /** The BOL just made here: its panel offers to ship another. */
  const [created, setCreated] = useState<number | null>(null);
  const [tab, setTab] = useState("ready");

  // Drop selections for lines that are no longer ready (shipped, or the stock went).
  const selectedRows = readyRows?.filter((r) => selected.has(r.id)) ?? [];
  const anchor = selectedRows[0] ?? null;

  const selection = useMemo<Selection>(
    () => ({
      selected,
      anchor,
      toggle: (row) =>
        setSelected((prev) => {
          const next = new Set(prev);
          if (next.has(row.id)) next.delete(row.id);
          else {
            // One instalment of a line per despatch note: picking another replaces it.
            for (const other of readyRows ?? []) {
              if (other.line.salesOrderLineId === row.line.salesOrderLineId) next.delete(other.id);
            }
            next.add(row.id);
          }
          return next;
        }),
    }),
    [selected, anchor, readyRows],
  );

  // A trip's drops and an order's ready lines start selected: those of the first delivery
  // address, to ship together.
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (scope === null || !readyRows || picked === scope) return;
    const first = readyRows.find((r) => r.shipQty > 0 && blockedReason(null, r) === null);
    if (!first) return;
    const chosen = new Map<number, string>();
    for (const row of readyRows) {
      if (row.shipQty <= 0 || blockedReason(first, row) !== null) continue;
      if (!chosen.has(row.line.salesOrderLineId)) chosen.set(row.line.salesOrderLineId, row.id);
    }
    setSelected(new Set(chosen.values()));
    setPicked(scope);
  }, [scope, readyRows, picked]);

  const showBar = canDespatch && selectedRows.length > 0 && tab === "ready";

  return (
    <Page className={cn(showBar && "pb-24 lg:pb-24")}>
      <Header />
      <PageFigures page="/despatch">
        <DespatchStats readyRows={figureRows} weekStart={startOfWeek(today)} prices={prices} />
      </PageFigures>
      {trip && (
        <div className="bg-info-soft text-info-ink flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm">
          <p>
            <span className="font-medium">
              Shipping {tripLabel(trip.tripNo)} for {trip.customerCode}:
            </span>{" "}
            the order lines planned on the trip. Each BOL goes on the trip.
          </p>
          <Button variant="outline" size="sm" asChild>
            <Link to="/despatch" search={{}}>
              Show all lines
            </Link>
          </Button>
        </div>
      )}

      {orderNo !== null && (
        <div className="bg-info-soft text-info-ink flex flex-wrap items-center gap-3 rounded-lg px-4 py-3 text-sm">
          <p className="flex-1">
            <span className="font-medium">
              Shipping order <OrderLink orderNo={orderNo} />:
            </span>{" "}
            its lines with stock are picked below.
          </p>
          <Button variant="outline" size="sm" asChild>
            <Link to="/despatch" search={{}}>
              Show all lines
            </Link>
          </Button>
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <Panel contentClassName="space-y-4">
          <ListHead className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <TabsList>
                <TabsTrigger value="ready">
                  Ready to ship
                  {readyRows && <TabCount>{readyRows.length}</TabCount>}
                </TabsTrigger>
                <TabsTrigger value="drafts">
                  Draft notes
                  {drafts && <TabCount>{drafts.length}</TabCount>}
                </TabsTrigger>
                <TabsTrigger value="history">
                  History
                  {historyList.rows && (
                    <TabCount>
                      {historyList.hasMore
                        ? `${historyList.rows.length}+`
                        : historyList.rows.length}
                    </TabCount>
                  )}
                </TabsTrigger>
              </TabsList>
              {tab === "ready" && scope === null && (
                <FollowFilterControls
                  search={search}
                  onChange={(patch) =>
                    void navigate({
                      to: "/despatch",
                      search: (prev) => ({ ...prev, ...patch }),
                      replace: true,
                    })
                  }
                />
              )}
            </div>
            {tab === "ready" && readyRows && (
              <DataTableToolbar table={readyTable} searchPlaceholder="Search lines…" />
            )}
            {tab === "drafts" && drafts && (
              <DataTableToolbar table={draftTable} searchPlaceholder="Search drafts…" />
            )}
            {tab === "history" && historyList.rows && (
              <DataTableToolbar table={historyTable} searchPlaceholder="Search BOLs…" />
            )}
          </ListHead>

          <TabsContent value="ready" className="space-y-4">
            {AsyncResult.builder(linesResult)
              .onInitial(() => <DataTableSkeleton columns={7} />)
              .onFailure(() => <FailedMessage what="the lines ready to ship" />)
              .onSuccess(() => (
                <SelectionContext.Provider value={selection}>
                  <DataTable
                    table={readyTable}
                    rowProps={(r) => starredRowProps(starred({ orderNo: r.line.orderNo }))}
                    onRowClick={(row) => {
                      if (!canDespatch || row.original.shipQty <= 0) return;
                      if (blockedReason(anchor, row.original) !== null) return;
                      selection.toggle(row.original);
                    }}
                    emptyState={
                      <EmptyMessage
                        icon={PackageCheckIcon}
                        title={
                          scope !== null || isFollowing(search)
                            ? "None of these is ready to ship"
                            : "Nothing ready to ship"
                        }
                        description="Open order lines show here once finished stock is on a pallet."
                      />
                    }
                  />
                  <DataTableScrollRows table={readyTable} noun="lines" />
                </SelectionContext.Provider>
              ))
              .render()}
          </TabsContent>

          <TabsContent value="drafts" className="space-y-4">
            {AsyncResult.builder(draftsResult)
              .onInitial(() => <DataTableSkeleton columns={6} />)
              .onFailure(() => <FailedMessage what="the draft notes" />)
              .onSuccess(() => (
                <>
                  <DataTable
                    table={draftTable}
                    onRowClick={(row) =>
                      void navigate({
                        to: "/despatches/drafts/$draftNo",
                        params: { draftNo: String(row.original.draftNo) },
                      })
                    }
                    emptyState={
                      <EmptyMessage
                        icon={PackageCheckIcon}
                        title="No draft notes to confirm"
                        description="Pick lines and choose “Save as draft” to print a note for picking before anything ships."
                      />
                    }
                  />
                  <DataTableScrollRows table={draftTable} noun="draft notes" limit={500} />
                </>
              ))
              .render()}
          </TabsContent>

          <TabsContent value="history" className="space-y-4">
            {AsyncResult.builder(historyResult)
              .onInitial(() => <DataTableSkeleton columns={7} />)
              .onFailure(() => <FailedMessage what="shipping history" />)
              .onSuccess(() => (
                <>
                  <DataTable
                    table={historyTable}
                    onRowClick={(row) => setOpenDespatch(row.original.despatchNo)}
                    emptyState={
                      <EmptyMessage
                        icon={TruckIcon}
                        title="No BOLs yet"
                        description="BOLs appear here as lines ship."
                      />
                    }
                  />
                  <DataTableLoadMore list={historyList} noun="BOLs" />
                </>
              ))
              .render()}
          </TabsContent>
        </Panel>
      </Tabs>

      {showBar && (
        <SelectionBar
          rows={selectedRows}
          prices={prices}
          onClear={() => setSelected(new Set())}
          onDespatch={() => setConfirming(true)}
        />
      )}

      {canDespatch && (
        <CreateDespatchDialog
          rows={selectedRows}
          open={confirming}
          onOpenChange={setConfirming}
          onCreated={(despatchNo) => {
            setConfirming(false);
            setSelected(new Set());
            setOpenDespatch(despatchNo);
            setCreated(despatchNo);
          }}
          onDrafted={(draftNo) => {
            setConfirming(false);
            setSelected(new Set());
            void navigate({
              to: "/despatches/drafts/$draftNo",
              params: { draftNo: String(draftNo) },
            });
          }}
          {...(trip ? { tripNo: trip.tripNo } : {})}
        />
      )}
      <DespatchSheet
        despatchNo={openDespatch}
        onOpenChange={(open) => !open && setOpenDespatch(null)}
        onShipAnother={
          openDespatch !== null && openDespatch === created
            ? () => {
                setOpenDespatch(null);
                setTab("ready");
                // That order is done with: back to everything ready.
                if (orderNo !== null) void navigate({ to: "/despatch", search: {} });
              }
            : undefined
        }
      />
    </Page>
  );
}

function TabCount({ children }: { readonly children: React.ReactNode }) {
  return (
    <span className="bg-muted-foreground/10 text-muted-foreground ml-1 rounded-full px-1.5 font-mono text-[11px] leading-[18px] tabular">
      {children}
    </span>
  );
}

/** Floating bar for the lines picked to ship together. */
function SelectionBar({
  rows,
  prices,
  onClear,
  onDespatch,
}: {
  readonly rows: ReadonlyArray<ReadyRow>;
  readonly prices: boolean;
  readonly onClear: () => void;
  readonly onDespatch: () => void;
}) {
  const first = rows[0];
  const value = rows.reduce((sum, r) => sum + (r.valueReady ?? 0), 0);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex justify-center px-4 md:left-[var(--sidebar-width)]">
      <div className="bg-popover text-popover-foreground shadow-card pointer-events-auto flex items-center gap-3 rounded-xl border py-2 pr-2 pl-4 text-sm shadow-lg">
        <span className="font-medium tabular">
          {rows.length} {rows.length === 1 ? "line" : "lines"}
        </span>
        <span className="text-muted-foreground hidden sm:inline">
          {first?.customerName}
          {first && <> · {first.deliverTo}</>}
          {prices && <> · {formatMoney(value)}</>}
        </span>
        <Button variant="ghost" size="sm" onClick={onClear} aria-label="Clear selection">
          <XIcon />
          Clear
        </Button>
        <Button size="sm" onClick={onDespatch}>
          <TruckIcon />
          Create shipment…
        </Button>
      </div>
    </div>
  );
}

function DespatchStats({
  readyRows,
  weekStart,
  prices,
}: {
  readonly readyRows: ReadonlyArray<ReadyRow> | undefined;
  readonly weekStart: string;
  /** Without, the value tiles give pieces instead of money. */
  readonly prices: boolean;
}) {
  const weekResult = useAtomValue(confirmedDespatchesFromAtom(weekStart));
  /** The despatches confirmed this week. */
  const thisWeek = AsyncResult.isSuccess(weekResult) ? weekResult.value : undefined;
  const ready = readyRows?.filter((r) => r.shipQty > 0);
  const readyValue = ready?.reduce((s, r) => s + (r.valueReady ?? 0), 0);
  const readyQty = ready?.reduce((s, r) => s + r.shipQty, 0);
  const customers = ready ? new Set(ready.map((r) => r.customerCode)).size : undefined;
  const late = readyRows?.filter((r) => r.dueBucket === "late");
  const thisWeekValue = thisWeek?.reduce((s, d) => s + (d.invoiceTotal ?? 0), 0);

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label="Lines ready"
        icon={PackageCheckIcon}
        value={ready === undefined ? <ValueSkeleton /> : formatInteger(ready.length)}
        footer={
          customers === undefined
            ? undefined
            : `${formatInteger(customers)} ${customers === 1 ? "customer" : "customers"}`
        }
      />
      {prices ? (
        <StatCard
          label="Value ready"
          icon={CoinsIcon}
          value={readyValue === undefined ? <ValueSkeleton /> : formatMoneyCompact(readyValue)}
          footer="At order prices, stock on hand"
        />
      ) : (
        <StatCard
          label="Pieces ready"
          icon={CoinsIcon}
          value={readyQty === undefined ? <ValueSkeleton /> : formatInteger(readyQty)}
          footer="Stock on hand against open lines"
        />
      )}
      <StatCard
        label="Late lines ready"
        icon={AlertTriangleIcon}
        value={late === undefined ? <ValueSkeleton /> : formatInteger(late.length)}
        footer={
          late === undefined ? undefined : late.length === 0 ? (
            <StatusBadge tone="success">Nothing overdue</StatusBadge>
          ) : (
            <StatusBadge tone="critical">Past due date</StatusBadge>
          )
        }
      />
      <StatCard
        label="Shipped this week"
        icon={CalendarClockIcon}
        value={thisWeek === undefined ? <ValueSkeleton /> : formatInteger(thisWeek.length)}
        footer={
          thisWeekValue === undefined
            ? undefined
            : prices
              ? `${formatMoney(thisWeekValue)} invoiced since ${formatDate(weekStart)}`
              : `since ${formatDate(weekStart)}`
        }
      />
    </div>
  );
}

function ValueSkeleton() {
  return <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-7 w-24" />;
}

function FailedMessage({ what }: { readonly what: string }) {
  return (
    <EmptyMessage
      icon={AlertTriangleIcon}
      title={`Couldn't load ${what}`}
      description="Check your connection and reload the page."
    />
  );
}
