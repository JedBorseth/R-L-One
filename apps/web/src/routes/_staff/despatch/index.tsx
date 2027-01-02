import { useAtomValue } from "@effect/atom-react";
import { type DraftDespatchSummary, HOME_PRICE_CURRENCY, tripLabel } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import type * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlertTriangleIcon,
  CalendarClockIcon,
  CoinsIcon,
  PackageCheckIcon,
  SendIcon,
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
import { DataTableScrollRows } from "@/components/data-table/infinite";
import { DeliverToCell } from "@/components/despatch/deliver-to";
import {
  buildReadyRows,
  draftLabel,
  dueBucketLabels,
  isStopped,
  type ReadyRow,
  readyTotals,
  startOfWeek,
  valueTogether,
  withStockLeft,
} from "@/components/despatch/model";
import { ShippingStopBadges } from "@/components/despatch/shipping-stops";
import { ItemFlags } from "@/components/item-flags";
import { CustomerLink, OrderLink, PurchaseOrderLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { OneLine } from "@/components/one-line";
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
import { describeCause } from "@/lib/errors";
import {
  addDays,
  dateTime,
  formatDate,
  formatDue,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
  formatMoneyIn,
  formatNumber,
} from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { followSearch, number, searchParams, string } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";
import {
  confirmedDespatchesAtom,
  despatchableLinesAtom,
  noDespatchableLinesAtom,
  noOrderLinesAtom,
  openDraftsAtom,
  outstandingOrderLinesAtom,
  tripDespatchableLinesAtom,
} from "@/rpc/despatch";
import { orderDespatchableLinesAtom } from "@/rpc/orders";

const CreateDespatchDialog = openedLater(() =>
  import("@/components/despatch/create-despatch-dialog").then((m) => m.CreateDespatchDialog),
);
const DespatchSheet = openedLater(() =>
  import("@/components/despatch/despatch-sheet").then((m) => m.DespatchSheet),
);

const despatchSearch = searchParams({
  /** Despatch this trip's planned lines for `customer` (OrderlineBOX's trip despatch). */
  trip: number,
  customer: string,
  /** Ship this order: only its lines are listed, those ready picked ("Ship this order"). */
  order: number,
  /** Open on this tab: "drafts" for the draft notes. */
  tab: string,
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
      actions={
        <Button variant="outline" size="sm" asChild>
          <Link to="/despatches">
            <SendIcon />
            Past BOLs
          </Link>
        </Button>
      }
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
  // The server refuses to despatch to an account on stop without a credit override; say so
  // before anyone tries.
  if (isStopped(row.line)) {
    return "The customer is on stop: shipping needs a credit override";
  }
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

const dash = <span className="text-muted-foreground/60">—</span>;

/** A draft note by its number ("D12"), opening its page. */
function DraftLink({ draftNo }: { readonly draftNo: number }) {
  return (
    <Link
      to="/despatches/drafts/$draftNo"
      params={{ draftNo: String(draftNo) }}
      className="text-primary font-mono underline-offset-4 hover:underline"
    >
      {draftLabel(draftNo)}
    </Link>
  );
}

const byDueDate = (a: { original: ReadyRow }, b: { original: ReadyRow }) =>
  a.original.dueOn.localeCompare(b.original.dueOn);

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
  readyHelper.accessor("customerCode", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Code" />,
    cell: (info) => <CustomerLink code={info.getValue()} />,
    meta: { label: "Code", priority: "phone" },
  }),
  readyHelper.accessor("customerName", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => {
      const { creditStatus: credit, stopOverriddenBy } = info.row.original.line;
      return (
        <span className="flex items-center gap-2">
          <OneLine fill className="min-w-24 flex-1 font-medium">
            {info.getValue()}
          </OneLine>
          {info.row.original.line.prepaymentDue && (
            <span
              className="shrink-0"
              title={
                info.row.original.line.partPaid
                  ? "The customer has paid part of this order, which is paid for before it ships: record the rest on the order"
                  : "The customer pays for this order before it ships: record the payment on the order"
              }
            >
              <StatusBadge tone="warning">
                {info.row.original.line.partPaid ? "Part paid" : "To be paid"}
              </StatusBadge>
            </span>
          )}
          {/* Null for staff without contacts.view (the shop floor). */}
          {credit !== null && credit !== "clear" && (
            <span className="shrink-0" title={creditStatusMeta[credit].hint}>
              <CreditStatusBadge status={credit} />
            </span>
          )}
          {stopOverriddenBy != null && (
            <span
              className="text-muted-foreground shrink-0 text-xs"
              title="A credit override lets one shipment through"
            >
              Let through{stopOverriddenBy && ` by ${stopOverriddenBy}`}
            </span>
          )}
          <ShippingStopBadges rules={info.row.original.line} />
        </span>
      );
    },
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {}, cellClassName: "w-1/5 min-w-40" },
  }),
  readyHelper.accessor("customerPo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer PO" />,
    cell: (info) =>
      info.getValue() ? (
        <span data-whole="" className="block max-w-28 truncate font-medium" title={info.getValue()}>
          {info.getValue()}
        </span>
      ) : (
        dash
      ),
    meta: { label: "Customer PO" },
  }),
  readyHelper.accessor("orderRef", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Order / line" />,
    cell: (info) => (
      <OrderLink orderNo={info.row.original.line.orderNo}>{info.getValue()}</OrderLink>
    ),
    sortFn: "alphanumeric",
    meta: { label: "Order / line" },
  }),
  // These three are listed only when a line has one (`readyColumnsFor`).
  readyHelper.accessor((r) => (r.callOffLabel ?? "").replace(/^Call-off /, ""), {
    id: "callOff",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Call-off" />,
    cell: (info) => (
      <OneLine fill className="min-w-20">
        {info.getValue()}
      </OneLine>
    ),
    meta: { label: "Call-off" },
  }),
  readyHelper.accessor((r) => (r.line.draftNo === null ? "" : draftLabel(r.line.draftNo)), {
    id: "draft",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Draft note" />,
    cell: (info) => {
      const { draftNo } = info.row.original.line;
      return draftNo === null ? dash : <DraftLink draftNo={draftNo} />;
    },
    sortFn: "alphanumeric",
    meta: { label: "Draft note", priority: 1 },
  }),
  readyHelper.accessor((r) => (r.line.dropShipPoNo === null ? "" : String(r.line.dropShipPoNo)), {
    id: "dropShipPo",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Back-to-back PO" />,
    cell: (info) => {
      const { dropShipPoNo, dropShipSupply } = info.row.original.line;
      if (dropShipPoNo === null) return dash;
      return (
        <span className="flex items-center gap-1.5">
          <PurchaseOrderLink poNo={dropShipPoNo} />
          {dropShipSupply?.notSent && (
            <span title="The supplier has not been sent this PO, so nobody has asked them to ship">
              <StatusBadge tone="warning">Not sent</StatusBadge>
            </span>
          )}
        </span>
      );
    },
    sortFn: "alphanumeric",
    meta: { label: "Back-to-back PO", priority: 1 },
  }),
  readyHelper.accessor("partNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Item" />,
    cell: (info) => (
      <span className="flex items-center gap-1.5">
        <Code>{info.getValue()}</Code>
        <ItemFlags ids={info.row.original.line.flagIds} />
      </span>
    ),
    meta: { label: "Item" },
  }),
  readyHelper.accessor("description", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Description" />,
    cell: (info) => (
      <OneLine fill className="text-muted-foreground min-w-24">
        {info.getValue()}
      </OneLine>
    ),
    // Shipping picks boxes by what they are: Deliver to, mostly "Account address", goes first.
    meta: { label: "Description", priority: 1, cellClassName: "w-1/5" },
  }),
  readyHelper.accessor("deliverTo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Deliver to" />,
    cell: (info) => (
      <DeliverToCell
        line={info.row.original.line}
        className={
          info.row.original.line.deliveryAddressId === null ? "text-muted-foreground" : undefined
        }
      />
    ),
    filterFn: "oneOf",
    meta: { label: "Deliver to", priority: 2, facet: {}, cellClassName: "w-1/6" },
  }),
  readyHelper.accessor("dueBucket", {
    id: "due",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Due" />,
    sortFn: byDueDate,
    cell: (info) => {
      const row = info.row.original;
      return (
        <span
          className={cn("tabular", row.dueBucket === "late" && "text-critical-ink font-medium")}
          title={formatDue(row.dueOn)}
        >
          {formatDate(row.dueOn)}
        </span>
      );
    },
    filterFn: "oneOf",
    meta: { label: "Due", facet: { options: dueOptions } },
  }),
  readyHelper.accessor((r) => formatDue(r.dueOn), {
    id: "dueIn",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Days to go" />,
    sortFn: byDueDate,
    cell: (info) => (
      <span
        className={cn(
          info.row.original.dueBucket === "late"
            ? "text-critical-ink font-medium"
            : "text-muted-foreground",
        )}
      >
        {info.getValue()}
      </span>
    ),
    meta: { label: "Days to go", priority: 3 },
  }),
  readyHelper.accessor("outstanding", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Outstanding" />,
    cell: (info) => <span className="text-muted-foreground">{formatNumber(info.getValue())}</span>,
    meta: { label: "Outstanding", align: "right" },
  }),
  readyHelper.accessor("readyQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Ready" />,
    cell: (info) => <Availability row={info.row.original} />,
    meta: { label: "Ready", align: "right" },
  }),
  readyHelper.accessor("valueReady", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value ready" />,
    cell: (info) => {
      const v = info.getValue();
      return v === null ? (
        dash
      ) : (
        <span className="font-medium">{moneyIn(v, info.row.original)}</span>
      );
    },
    meta: { label: "Value ready", align: "right", priority: 0 },
  }),
]);

/**
 * The list's columns, without those no line has anything in (few lines are called off, on a
 * draft or shipped by the supplier), which would only take room from the names.
 */
const readyColumnsFor = (rows: ReadonlyArray<ReadyRow> | undefined) => {
  const empty = new Set<string | undefined>([
    ...(rows?.some((r) => r.callOffLabel !== null) ? [] : ["callOff"]),
    ...(rows?.some((r) => r.line.draftNo !== null) ? [] : ["draft"]),
    ...(rows?.some((r) => r.line.dropShipPoNo !== null) ? [] : ["dropShipPo"]),
  ]);
  return readyColumns.filter((column) => !empty.has(column.id));
};

/**
 * What is ready against outstanding: the figure, with a small coverage bar where rows have room,
 * and what is in stock when some of that is promised to deliveries due first.
 */
function Availability({ row }: { readonly row: ReadyRow }) {
  const covered = row.outstanding > 0 ? Math.min(1, row.readyQty / row.outstanding) : 1;
  const full = covered >= 1;
  return (
    <div className="flex items-center justify-end gap-2.5">
      <div
        className="bg-muted hidden h-1.5 w-12 overflow-hidden rounded-full md:block compact:hidden"
        aria-hidden
      >
        <div
          className={cn("h-full rounded-full", full ? "bg-success" : "bg-warning")}
          style={{ width: `${covered * 100}%` }}
        />
      </div>
      <span className={cn("font-medium tabular", !full && "text-warning-ink")}>
        {formatNumber(row.readyQty)}
        {row.shipQty > row.readyQty && (
          <span
            className="text-muted-foreground ml-1 text-xs font-normal"
            title="The rest is promised to orders due first"
          >
            of {formatNumber(row.available)}
            <span data-aside="note"> in stock</span>
          </span>
        )}
      </span>
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Draft notes                                                                                  */
/* -------------------------------------------------------------------------------------------- */

const draftHelper = createDataTableColumns<DraftDespatchSummary>();

const draftColumns = draftHelper.columns([
  draftHelper.accessor("draftNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Draft" />,
    cell: (info) => <DraftLink draftNo={info.getValue()} />,
    meta: { label: "Draft" },
  }),
  draftHelper.accessor("despatchDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="To go" />,
    cell: (info) => formatDate(info.getValue()),
    meta: { label: "To go" },
  }),
  draftHelper.accessor("customerCode", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Code" />,
    cell: (info) => <CustomerLink code={info.getValue()} />,
    meta: { label: "Code", priority: 3 },
  }),
  draftHelper.accessor("customerName", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => (
      <OneLine fill className="font-medium">
        {info.getValue()}
      </OneLine>
    ),
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {}, cellClassName: "w-1/4" },
  }),
  draftHelper.accessor("deliverTo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Deliver to" />,
    cell: (info) =>
      info.getValue() ? (
        <OneLine fill>{info.getValue()}</OneLine>
      ) : (
        <span className="text-muted-foreground">Account address</span>
      ),
    meta: { label: "Deliver to", priority: 2, cellClassName: "w-1/4" },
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
  draftHelper.accessor((d) => d.printedAt?.getTime() ?? 0, {
    id: "printed",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Printed" />,
    cell: (info) => {
      const { printedAt } = info.row.original;
      return printedAt === null ? (
        <span className="text-muted-foreground">Not yet</span>
      ) : (
        dateTime(printedAt)
      );
    },
    sortFn: "basic",
    meta: { label: "Printed", priority: 1 },
  }),
]);

/* -------------------------------------------------------------------------------------------- */

function DespatchScreen() {
  const today = useToday();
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

  const shownColumns = useMemo(() => readyColumnsFor(readyRows), [readyRows]);
  const readyTable = useDataTable({
    data: readyRows,
    columns: shownColumns,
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
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [openDespatch, setOpenDespatch] = useState<number | null>(null);
  /** The BOL just made here: its panel offers to ship another. */
  const [created, setCreated] = useState<number | null>(null);
  const [tab, setTab] = useState(search.tab === "drafts" ? "drafts" : "ready");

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
    const chosen = new Map<number, ReadyRow>();
    for (const row of readyRows) {
      if (row.shipQty <= 0 || blockedReason(first, row) !== null) continue;
      if (!chosen.has(row.line.salesOrderLineId)) chosen.set(row.line.salesOrderLineId, row);
    }
    // Not a line the ones before it leave no stock for.
    setSelected(new Set(withStockLeft([...chosen.values()]).map((r) => r.id)));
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
                  {readyRows && (
                    <TabCount>{readyRows.filter((r) => r.readyQty > 0).length}</TabCount>
                  )}
                </TabsTrigger>
                <TabsTrigger value="drafts">
                  Draft notes
                  {drafts && <TabCount>{drafts.length}</TabCount>}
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
          </ListHead>

          <TabsContent value="ready" className="space-y-4">
            {AsyncResult.builder(linesResult)
              .onInitial(() => <DataTableSkeleton columns={7} />)
              .onFailure((cause) => <FailedMessage cause={cause} what="the lines ready to ship" />)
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
              .onFailure((cause) => <FailedMessage cause={cause} what="the draft notes" />)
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
                  <DataTableScrollRows table={draftTable} noun="draft notes" />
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
  // One BOL is in one currency: the server refuses to mix them.
  const value = valueTogether(rows);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex justify-center px-4 md:left-[var(--sidebar-width)]">
      <div className="bg-popover text-popover-foreground shadow-card pointer-events-auto flex items-center gap-3 rounded-xl border py-2 pr-2 pl-4 text-sm shadow-lg">
        <span className="font-medium tabular">
          {rows.length} {rows.length === 1 ? "line" : "lines"}
        </span>
        <span className="text-muted-foreground hidden sm:inline">
          {first?.customerName}
          {first && <> · {first.deliverTo}</>}
          {prices && <> · {formatMoneyIn(value, first ?? HOME_PRICE_CURRENCY)}</>}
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
  const weekEnd = addDays(weekStart, 6);
  const weekResult = useAtomValue(confirmedDespatchesAtom(weekStart, weekEnd));
  /** The shipped BOLs dated this week, as the BOL list it opens has them. */
  const thisWeek = AsyncResult.isSuccess(weekResult) ? weekResult.value : undefined;
  const ready = readyRows?.filter((r) => r.readyQty > 0);
  const totals = ready && readyTotals(ready);
  const readyValue = totals?.valueCad;
  const readyQty = totals?.quantity;
  const customers = ready ? new Set(ready.map((r) => r.customerCode)).size : undefined;
  const late = ready?.filter((r) => r.dueBucket === "late");
  const thisWeekValue = thisWeek?.reduce(
    (s, d) => s + (d.invoiceTotal ?? 0) * (d.invoiceExchangeRate ?? 1),
    0,
  );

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
          footer="In C$ at order prices, stock on hand"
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
          thisWeekValue === undefined ? undefined : (
            <span>
              {prices && `${formatMoney(thisWeekValue)} invoiced, in C$, `}
              <Link
                to="/despatches"
                search={{ status: "confirmed", from: weekStart, to: weekEnd }}
                className="underline underline-offset-2"
              >
                BOLs dated {formatDate(weekStart)} to {formatDate(weekEnd)}
              </Link>
            </span>
          )
        }
      />
    </div>
  );
}

function ValueSkeleton() {
  return <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-7 w-24" />;
}

function FailedMessage({
  what,
  cause,
}: {
  readonly what: string;
  readonly cause: Cause.Cause<unknown>;
}) {
  return (
    <EmptyMessage
      icon={AlertTriangleIcon}
      title={`Couldn't load ${what}`}
      description={describeCause(cause)}
    />
  );
}
