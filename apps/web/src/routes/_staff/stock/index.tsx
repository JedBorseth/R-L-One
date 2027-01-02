import { useAtomValue } from "@effect/atom-react";
import { rollFigures, type StockValuation } from "@rl-one/domain";
import { stockCategories } from "@rl-one/domain/literals";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import type * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlertTriangleIcon,
  CoinsIcon,
  LayersIcon,
  PackageIcon,
  PackageOpenIcon,
  PlusIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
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
import { RankChart } from "@/components/charts/charts";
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
import { DataTableScrollRows } from "@/components/data-table/infinite";
import { keepTableFilters, tableSearch } from "@/components/data-table/url-state";
import { OneLine } from "@/components/one-line";
import { AdjustStockNotAllowed } from "@/components/stock/adjust-stock-action";

import { BelowMinimumList, isBelowMinimum } from "@/components/stock/below-minimum";
import {
  buildPartRows,
  buildStockRows,
  categoryLabels,
  categoryOptions,
  levelLabels,
  levelTones,
  type StockRow,
} from "@/components/stock/model";
import type { PartFormMode } from "@/components/stock/part-form-dialog";
import { boardSize } from "@/components/stock/part-no";

import { isRoll, RollTons } from "@/components/stock/roll-figures";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import {
  date,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
  formatNumber,
  formatPercent,
} from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { literal, onlyParams, searchParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import {
  minimumStockAtom,
  openPalletCountsAtom,
  stockCustomersAtom,
  stockPartsAtom,
  stockValuationAtom,
} from "@/rpc/stock";

const AdjustStockDialog = openedLater(() =>
  import("@/components/stock/adjust-stock-dialog").then((m) => m.AdjustStockDialog),
);
const AllocatePalletDialog = openedLater(() =>
  import("@/components/stock/allocate-pallet-dialog").then((m) => m.AllocatePalletDialog),
);
const PartFormDialog = openedLater(() =>
  import("@/components/stock/part-form-dialog").then((m) => m.PartFormDialog),
);
const PartSheet = openedLater(() =>
  import("@/components/stock/part-sheet").then((m) => m.PartSheet),
);
const TransferStockDialog = openedLater(() =>
  import("@/components/stock/transfer-stock-dialog").then((m) => m.TransferStockDialog),
);
const WarehouseUseDialog = openedLater(() =>
  import("@/components/stock/warehouse-use-dialog").then((m) => m.WarehouseUseDialog),
);

/**
 * The tabs: every kind of stock, each kind in the stock team's order, then the parts used in
 * our warehouse (any kind, marked on the part).
 */
const tabs = ["all", ...stockCategories, "warehouseUse"] as const;
type Tab = (typeof tabs)[number];
const tabLabel = (tab: Tab) =>
  tab === "all" ? "All" : tab === "warehouseUse" ? "Warehouse use" : categoryLabels[tab];

/** `type`: the tab, one kind of stock (`stockCategories`) or `warehouseUse`; none = all. */
const typeSearch = searchParams({ type: literal([...stockCategories, "warehouseUse"] as const) });

export const Route = createFileRoute("/_staff/stock/")({
  validateSearch: onlyParams((search: Record<string, unknown>) => ({
    ...tableSearch(search),
    ...typeSearch(search),
  })),
  component: StockPage,
});

/** The dialogs the header's buttons open: the page holds them and the screen under it shows them. */
interface HeaderDialogs {
  readonly adjusting: { readonly part: StockRow | null } | null;
  readonly setAdjusting: (adjusting: { readonly part: StockRow | null } | null) => void;
  readonly partForm: PartFormMode | null;
  readonly setPartForm: (mode: PartFormMode | null) => void;
}

function StockPage() {
  // The header is drawn once, here, and stays while the screen takes the skeleton's place. When
  // the skeleton and the screen each drew their own, the links were swapped for new ones as the
  // page started up: a press on Board inventory or Valuation and minimums that began on the old
  // link and ended on the new one was not a click, and went nowhere.
  const [adjusting, setAdjusting] = useState<HeaderDialogs["adjusting"]>(null);
  const [partForm, setPartForm] = useState<PartFormMode | null>(null);
  return (
    <Page>
      <PageHeader
        title="Inventory"
        description="Everything on every open pallet, by type: stock sheets, finish stock (RL's own generic boxes), rolls, trim, overrun, custom sheets, customers' own product and other items, plus the parts used in our own warehouse. Board inventory re-orders stock sheets by size."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/stock/board">
                <LayersIcon />
                Board inventory
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/stock/valuation">
                <CoinsIcon />
                Valuation and minimums
              </Link>
            </Button>
            <ClientOnly fallback={<HeaderButtons />}>
              <LiveHeaderButtons
                onAdjust={() => setAdjusting({ part: null })}
                onNewPart={() => setPartForm({ kind: "new" })}
              />
            </ClientOnly>
          </>
        }
      />
      <ClientOnly fallback={<StockSkeleton />}>
        <StockScreen
          adjusting={adjusting}
          setAdjusting={setAdjusting}
          partForm={partForm}
          setPartForm={setPartForm}
        />
      </ClientOnly>
    </Page>
  );
}

/** New part and Adjust stock, for those who may. Each waits until it is given something to do. */
function HeaderButtons({
  onAdjust,
  onNewPart,
}: {
  readonly onAdjust?: (() => void) | undefined;
  readonly onNewPart?: (() => void) | undefined;
}) {
  const { canCall } = useAccess();
  return (
    <>
      {canCall("createPart") && (
        <Button variant="outline" onClick={onNewPart} disabled={!onNewPart}>
          <PlusIcon />
          New part
        </Button>
      )}
      {canCall("adjustStock") ? (
        <Button onClick={onAdjust} disabled={!onAdjust}>
          <SlidersHorizontalIcon />
          Adjust stock
        </Button>
      ) : (
        <AdjustStockNotAllowed />
      )}
    </>
  );
}

/** The header's buttons in the browser: Adjust stock waits for the parts it chooses from. */
function LiveHeaderButtons({
  onAdjust,
  onNewPart,
}: {
  readonly onAdjust: () => void;
  readonly onNewPart: () => void;
}) {
  const loaded = AsyncResult.isSuccess(useAtomValue(stockPartsAtom));
  return <HeaderButtons onNewPart={onNewPart} onAdjust={loaded ? onAdjust : undefined} />;
}

function StockSkeleton() {
  return (
    <>
      <PageFigures page="/stock">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[118px] rounded-xl" />
          ))}
        </div>
      </PageFigures>
      <Panel>
        <DataTableSkeleton columns={8} />
      </Panel>
    </>
  );
}

/* -------------------------------------------------------------------------------------------- */

const columnHelper = createDataTableColumns<StockRow>();

const levelOptions = (["below", "empty", "ok"] as const).map((l) => ({
  value: l,
  label: levelLabels[l],
}));

const quantityCell = (value: number, muteZero = true) =>
  muteZero && value === 0 ? (
    <span className="text-muted-foreground/60">—</span>
  ) : (
    formatNumber(value)
  );

/** A board part's sheet size, "48 × 80 in". */
const sizeOf = (row: StockRow) => boardSize(row.partNo, row.part.deckle16ths, row.part.chop16ths);

/** All a part is found by: its number, size, grade and description, and whose it is. */
const rowText = (row: StockRow) =>
  [
    row.partNo,
    sizeOf(row),
    row.grade,
    row.description,
    row.part.customerRef,
    row.customerCode,
    row.customerName,
  ]
    .filter(Boolean)
    .join(" ");

/** A stock figure of a row: a roll's in tons, with its pounds, MSF and linear feet in the title. */
const stockCell = (row: StockRow, value: number) =>
  isRoll(row.part) ? <RollTons lbs={value} spec={row.part} /> : quantityCell(value);

/** What a roll part has on hand in the units the floor and costing use; null for other parts. */
const rollOnHand = ({ part, physical }: StockRow) =>
  isRoll(part) ? rollFigures(physical, part.rollWidthIn, part.lbPerMsf) : null;

const columns = columnHelper.columns([
  columnHelper.accessor("partNo", {
    id: "part",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Part" />,
    cell: (info) => (
      <span data-whole="">
        <Code>{info.getValue()}</Code>
      </span>
    ),
    enableHiding: false,
    meta: { label: "Part" },
  }),
  columnHelper.accessor((r) => sizeOf(r) ?? "", {
    id: "size",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Size (W × L)" />,
    cell: (info) => (
      <span className="font-medium tabular">{info.getValue() || quantityCell(0)}</span>
    ),
    sortFn: "alphanumeric",
    meta: { label: "Size" },
  }),
  columnHelper.accessor("description", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Description" />,
    cell: (info) => (
      <OneLine fill className="text-muted-foreground">
        {info.getValue() || "No description"}
      </OneLine>
    ),
    meta: { label: "Description", cellClassName: "w-full" },
  }),
  columnHelper.accessor("category", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Type" />,
    cell: (info) => <OneLine className="max-w-36">{categoryLabels[info.getValue()]}</OneLine>,
    filterFn: "oneOf",
    meta: { label: "Type", facet: { options: categoryOptions } },
  }),
  columnHelper.accessor((r) => r.grade ?? "", {
    id: "grade",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Grade" />,
    cell: (info) => (
      <span className="text-muted-foreground">{info.getValue() || quantityCell(0)}</span>
    ),
    meta: { priority: 3, label: "Grade" },
  }),
  columnHelper.accessor((r) => r.customerName ?? r.customerCode, {
    id: "customer",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => {
      const name = info.getValue();
      if (!name) return <span className="text-muted-foreground/60">—</span>;
      return (
        <span
          data-whole=""
          className="block max-w-36 truncate"
          title={`${name} (${info.row.original.customerCode})`}
        >
          {name}
        </span>
      );
    },
    filterFn: "oneOf",
    meta: { priority: 2, label: "Customer", facet: {} },
  }),
  columnHelper.accessor("level", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => {
      const level = info.getValue();
      return level === "ok" ? (
        <StatusBadge tone="success">In stock</StatusBadge>
      ) : (
        <StatusBadge tone={levelTones[level]}>
          {level === "below" ? "Below min" : levelLabels[level]}
        </StatusBadge>
      );
    },
    filterFn: "oneOf",
    meta: { label: "Status", facet: { options: levelOptions } },
  }),
  columnHelper.accessor("physical", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="On hand" />,
    cell: (info) => (
      <span className="font-medium">{stockCell(info.row.original, info.getValue())}</span>
    ),
    meta: { label: "On hand", align: "right" },
  }),
  columnHelper.accessor((r) => rollOnHand(r)?.lbs ?? 0, {
    id: "onHandLb",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Pounds" />,
    cell: (info) => quantityCell(info.getValue()),
    meta: { priority: 3, label: "Pounds on hand", align: "right" },
  }),
  columnHelper.accessor((r) => rollOnHand(r)?.msf ?? 0, {
    id: "onHandMsf",
    header: ({ column }) => <DataTableColumnHeader column={column} title="MSF" />,
    cell: (info) => quantityCell(info.getValue()),
    meta: { priority: 3, label: "MSF on hand", align: "right" },
  }),
  columnHelper.accessor((r) => rollOnHand(r)?.linFt ?? 0, {
    id: "onHandLinFt",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Linear ft" />,
    cell: (info) => quantityCell(Math.round(info.getValue())),
    meta: { priority: 3, label: "Linear ft on hand", align: "right" },
  }),
  columnHelper.accessor("allocated", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Allocated" />,
    cell: (info) => (
      <span className="text-muted-foreground">{stockCell(info.row.original, info.getValue())}</span>
    ),
    meta: { priority: 2, label: "Allocated", align: "right" },
  }),
  columnHelper.accessor("free", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Free" />,
    cell: (info) => (
      <span className={cn(info.row.original.level === "below" && "text-warning-ink font-medium")}>
        {stockCell(info.row.original, info.getValue())}
      </span>
    ),
    meta: { label: "Free", align: "right" },
  }),
  columnHelper.accessor("minStock", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Min" />,
    cell: (info) => (
      <span className="text-muted-foreground">{stockCell(info.row.original, info.getValue())}</span>
    ),
    meta: { priority: "phone", label: "Minimum", align: "right" },
  }),
]);

/** Only for staff who can see costs. */
const costColumns = columnHelper.columns([
  columnHelper.accessor((r) => r.unitValue ?? 0, {
    id: "unitValue",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Unit value" />,
    cell: (info) => (
      <span className="text-muted-foreground">{formatMoney(info.row.original.unitValue)}</span>
    ),
    meta: { priority: 3, label: "Unit value", align: "right" },
  }),
  columnHelper.accessor((r) => r.value ?? 0, {
    id: "value",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value" />,
    cell: (info) => <span className="font-medium">{formatMoney(info.row.original.value)}</span>,
    meta: { priority: "phone", label: "Value", align: "right" },
  }),
]);

const columnsWithCosts = [...columns, ...costColumns];

const rollColumnIds = ["onHandLb", "onHandMsf", "onHandLinFt"];

/* -------------------------------------------------------------------------------------------- */

function StockScreen({ adjusting, setAdjusting, partForm, setPartForm }: HeaderDialogs) {
  const { can, canCall } = useAccess();
  const showCosts = can("costs.view");
  const partsResult = useAtomValue(stockPartsAtom);
  const valuationResult = useAtomValue(
    queryIf(canCall("stockValuation"), () => stockValuationAtom),
  );
  const customersResult = useAtomValue(queryIf(canCall("listCustomers"), () => stockCustomersAtom));

  const parts = AsyncResult.isSuccess(partsResult) ? partsResult.value : undefined;
  const valuation = AsyncResult.isSuccess(valuationResult)
    ? (valuationResult.value ?? undefined)
    : undefined;
  const customers = AsyncResult.isSuccess(customersResult)
    ? (customersResult.value ?? undefined)
    : undefined;

  // One row a part for the figures, the sheet and the adjust dialog; the list splits a part's
  // overrun from the rest of its stock.
  const partRows = useMemo(
    () => (parts ? buildPartRows(parts, valuation, customers) : undefined),
    [parts, valuation, customers],
  );
  const rows = useMemo(
    () => (parts ? buildStockRows(parts, valuation, customers) : undefined),
    [parts, valuation, customers],
  );
  const search = Route.useSearch();
  const tab: Tab = search.type ?? "all";
  const navigate = Route.useNavigate();
  const counts = useMemo(() => {
    const c = Object.fromEntries(tabs.map((t) => [t, 0])) as Record<Tab, number>;
    for (const r of rows ?? []) {
      c.all += 1;
      c[r.category] += 1;
      if (r.part.warehouseUse && r.category !== "overrun") c.warehouseUse += 1;
    }
    return c;
  }, [rows]);
  const visible = useMemo(
    () =>
      tab === "all"
        ? rows
        : tab === "warehouseUse"
          ? rows?.filter((r) => r.part.warehouseUse && r.category !== "overrun")
          : rows?.filter((r) => r.category === tab),
    [rows, tab],
  );

  // A column none of the tab's parts fill in only takes room from the others.
  const shownColumns = useMemo(() => {
    const empty = new Set<string | undefined>([
      ...(visible?.some((r) => sizeOf(r) !== null) ? [] : ["size"]),
      ...(visible?.some((r) => r.grade) ? [] : ["grade"]),
      ...(tab === "rolls" ? [] : rollColumnIds),
    ]);
    return (showCosts ? columnsWithCosts : columns).filter((c) => !empty.has(c.id));
  }, [visible, tab, showCosts]);

  const table = useDataTable({
    urlState: true,
    data: visible,
    columns: shownColumns,
    getRowId: (r) => r.key,
    searchText: rowText,
    initialState: {
      sorting: showCosts ? [{ id: "value", desc: true }] : [{ id: "physical", desc: true }],
    },
  });

  const [openPartId, setOpenPartId] = useState<number | null>(null);
  const [usingInWarehouse, setUsingInWarehouse] = useState<StockRow | null>(null);
  const [transferring, setTransferring] = useState<StockRow | null>(null);
  const [allocating, setAllocating] = useState<StockRow | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  // Look the open part up in the latest rows, so the sheet shows fresh figures after an adjustment.
  const openRow = partRows?.find((r) => r.id === openPartId) ?? null;

  const showBelowMinimum = () => {
    table.setColumnFilters([{ id: "level", value: ["below"] }]);
    tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <>
      <PageFigures page="/stock">
        <StockFigures
          rows={partRows}
          showCosts={showCosts}
          valuation={valuation}
          onShowBelowMinimum={showBelowMinimum}
          onSelectPart={setOpenPartId}
        />
      </PageFigures>

      <div ref={tableRef} className="scroll-mt-6">
        <Panel contentClassName="space-y-4">
          {AsyncResult.builder(partsResult)
            .onInitial(() => <DataTableSkeleton columns={8} />)
            .onFailure((cause) => <FailedMessage cause={cause} what="parts" />)
            .onSuccess(() => (
              <>
                <ListHead className="space-y-3">
                  {/* The kinds of stock wrap onto a second row on a narrow screen. */}
                  <div>
                    <Tabs
                      value={tab}
                      onValueChange={(v) =>
                        navigate({
                          search: (prev) => ({
                            ...keepTableFilters(prev),
                            ...(v === "all" ? {} : { type: v as Exclude<Tab, "all"> }),
                          }),
                          replace: true,
                        })
                      }
                    >
                      <TabsList
                        aria-label="Type of stock"
                        className="max-w-full flex-wrap justify-start group-data-[orientation=horizontal]/tabs:h-auto"
                      >
                        {tabs.map((t) => (
                          <TabsTrigger
                            key={t}
                            value={t}
                            className="h-7 flex-none px-2.5 text-[13px]"
                          >
                            {tabLabel(t)}
                            <span className="text-muted-foreground font-mono text-[11px] tabular">
                              {formatInteger(counts[t])}
                            </span>
                          </TabsTrigger>
                        ))}
                      </TabsList>
                    </Tabs>
                  </div>
                  <DataTableToolbar table={table} searchPlaceholder="Search parts…">
                    <ExportCsvButton
                      table={table}
                      columns={async () =>
                        (await import("@/components/exports/list-columns")).stockCsvColumns
                      }
                      filename={tab === "all" ? "stock" : `stock-${tab}`}
                    />
                  </DataTableToolbar>
                </ListHead>
                <DataTable
                  table={table}
                  onRowClick={(row) => setOpenPartId(row.original.id)}
                  emptyState={
                    <EmptyMessage
                      icon={PackageOpenIcon}
                      title="No parts match"
                      description="Try another search or clear the filters."
                    />
                  }
                />
                <DataTableScrollRows table={table} noun="parts" />
              </>
            ))
            .render()}
        </Panel>
      </div>

      <PartSheet
        row={openRow}
        onOpenChange={(open) => !open && setOpenPartId(null)}
        actions={{
          ...(canCall("adjustStock") ? { onAdjust: (row) => setAdjusting({ part: row }) } : {}),
          ...(canCall("recordWarehouseUse") ? { onWarehouseUse: setUsingInWarehouse } : {}),
          ...(canCall("transferStock") ? { onTransfer: setTransferring } : {}),
          ...(canCall("allocatePallet") ? { onAllocate: setAllocating } : {}),
          ...(canCall("updatePart")
            ? { onEdit: (row) => setPartForm({ kind: "edit", part: row.part }) }
            : {}),
        }}
      />
      <AdjustStockDialog
        open={adjusting !== null}
        onOpenChange={(open) => !open && setAdjusting(null)}
        rows={partRows ?? []}
        part={adjusting?.part ?? null}
      />
      <WarehouseUseDialog
        part={usingInWarehouse && { ...usingInWarehouse, free: usingInWarehouse.part.free }}
        onOpenChange={(open) => !open && setUsingInWarehouse(null)}
      />
      <TransferStockDialog
        part={transferring}
        onOpenChange={(open) => !open && setTransferring(null)}
      />
      <AllocatePalletDialog
        part={allocating}
        onOpenChange={(open) => !open && setAllocating(null)}
      />
      <PartFormDialog
        mode={partForm}
        onOpenChange={(open) => !open && setPartForm(null)}
        onCreated={(part) => setOpenPartId(part.id)}
      />
    </>
  );
}

/** The tiles, the Below minimum list and the top parts. The pallets and minimums are read here only. */
function StockFigures({
  rows,
  showCosts,
  valuation,
  onShowBelowMinimum,
  onSelectPart,
}: {
  readonly rows: ReadonlyArray<StockRow> | undefined;
  /** False for staff who can't see costs: no stock value and no top parts. */
  readonly showCosts: boolean;
  /** Undefined until the valuation loads. */
  readonly valuation: StockValuation | undefined;
  readonly onShowBelowMinimum: () => void;
  readonly onSelectPart: (partId: number) => void;
}) {
  const minimumResult = useAtomValue(minimumStockAtom);
  const palletsResult = useAtomValue(openPalletCountsAtom);
  const minimum = AsyncResult.isSuccess(minimumResult)
    ? minimumResult.value.filter(isBelowMinimum)
    : undefined;
  const pallets = AsyncResult.isSuccess(palletsResult) ? palletsResult.value : undefined;
  return (
    <>
      <StockStats
        rows={rows}
        showValue={showCosts}
        valuation={valuation}
        belowMinimum={minimum}
        palletCount={pallets?.open}
        allocatedPallets={pallets?.allocated}
      />

      <div className="grid gap-6 lg:grid-cols-5">
        <Panel
          className={showCosts ? "lg:col-span-3" : "lg:col-span-5"}
          title="Below minimum"
          description="Free stock plus stock on order, against each part's minimum"
          action={
            minimum && minimum.length > 0 ? (
              <Button variant="ghost" size="sm" className="-my-1 h-7" onClick={onShowBelowMinimum}>
                View all {minimum.length}
              </Button>
            ) : undefined
          }
        >
          {AsyncResult.builder(minimumResult)
            .onInitial(() => <ListSkeleton />)
            .onFailure((cause) => <FailedMessage cause={cause} what="the minimum stock list" />)
            .onSuccess(() => <BelowMinimumList lines={minimum ?? []} onSelect={onSelectPart} />)
            .render()}
        </Panel>
        {showCosts && (
          <Panel
            className="lg:col-span-2"
            title="Top parts by value"
            description="What is on the floor now, at cost"
          >
            {rows ? <TopParts rows={rows} /> : <ListSkeleton />}
          </Panel>
        )}
      </div>
    </>
  );
}

function StockStats({
  rows,
  showValue,
  valuation,
  belowMinimum,
  palletCount,
  allocatedPallets,
}: {
  readonly rows: ReadonlyArray<StockRow> | undefined;
  /** False for staff who can't see costs: no stock value tile. */
  readonly showValue: boolean;
  readonly valuation: StockValuation | undefined;
  readonly belowMinimum: ReadonlyArray<{ readonly shortfall: number }> | undefined;
  readonly palletCount: number | undefined;
  readonly allocatedPallets: number | undefined;
}) {
  // By the date on each document to the end of today, as the valuation reports count it.
  const stockValue = valuation?.dayEnd;
  const physical = rows?.reduce((sum, r) => sum + Math.max(0, r.physical), 0) ?? 0;
  const allocated = rows?.reduce((sum, r) => sum + Math.max(0, r.allocated), 0) ?? 0;
  const free = Math.max(0, physical - allocated);
  const freeShare = physical > 0 ? free / physical : undefined;

  return (
    <div
      className={cn("grid gap-4 sm:grid-cols-2", showValue ? "xl:grid-cols-4" : "xl:grid-cols-3")}
    >
      {showValue && (
        <StatCard
          label="Stock value"
          icon={CoinsIcon}
          value={
            stockValue === undefined ? (
              <ValueSkeleton />
            ) : stockValue.value === 0 && stockValue.noCostLines > 0 ? (
              "Not costed"
            ) : (
              formatMoneyCompact(stockValue.value)
            )
          }
          footer={
            valuation === undefined || stockValue === undefined ? undefined : (
              <Link
                to="/stock/valuation"
                search={stockValue.noCostLines > 0 ? { noCost: true } : {}}
                className={cn(
                  "underline-offset-4 hover:underline",
                  stockValue.noCostLines > 0 && "text-warning-ink",
                )}
              >
                As at {date(valuation.asAt)}
                {stockValue.noCostLines > 0 &&
                  ` · ${formatInteger(stockValue.noCostLines)} ${stockValue.noCostLines === 1 ? "part has" : "parts have"} no cost`}
              </Link>
            )
          }
        />
      )}
      <StatCard
        label="Below minimum"
        icon={AlertTriangleIcon}
        value={belowMinimum === undefined ? <ValueSkeleton /> : formatInteger(belowMinimum.length)}
        footer={
          belowMinimum === undefined ? undefined : belowMinimum.length === 0 ? (
            <StatusBadge tone="success">All parts covered</StatusBadge>
          ) : (
            <span>
              Short by{" "}
              <span className="text-foreground font-medium tabular">
                {formatInteger(belowMinimum.reduce((s, l) => s + l.shortfall, 0))}
              </span>{" "}
              units
            </span>
          )
        }
      />
      <StatCard
        label="Pallets on hand"
        icon={LayersIcon}
        value={palletCount === undefined ? <ValueSkeleton /> : formatInteger(palletCount)}
        footer={
          allocatedPallets === undefined
            ? undefined
            : `${formatInteger(allocatedPallets)} allocated to jobs`
        }
      />
      <StatCard
        label="Free stock"
        icon={PackageIcon}
        value={
          rows === undefined ? (
            <ValueSkeleton />
          ) : freeShare === undefined ? (
            "—"
          ) : (
            formatPercent(freeShare)
          )
        }
        footer={
          rows === undefined ? undefined : <FreeAllocatedBar free={free} allocated={allocated} />
        }
      />
    </div>
  );
}

/** Free vs allocated units as one bar with a two-entry legend. */
function FreeAllocatedBar({ free, allocated }: { free: number; allocated: number }) {
  const total = free + allocated;
  const freePct = total > 0 ? (free / total) * 100 : 0;
  const allocatedPct = total > 0 ? 100 - freePct : 0;
  return (
    <div className="w-full space-y-2">
      <div className="bg-muted flex h-1.5 w-full overflow-hidden rounded-full">
        <div className="bg-chart-1 h-full" style={{ width: `${freePct}%` }} />
        <div className="bg-chart-2 h-full" style={{ width: `${allocatedPct}%` }} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <LegendDot className="bg-chart-1">{formatNumber(free)} free</LegendDot>
        <LegendDot className="bg-chart-2">{formatNumber(allocated)} allocated</LegendDot>
      </div>
    </div>
  );
}

function LegendDot({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap tabular">
      <span className={cn("size-2 rounded-full", className)} aria-hidden />
      {children}
    </span>
  );
}

function TopParts({ rows }: { readonly rows: ReadonlyArray<StockRow> }) {
  const data = useMemo(
    () =>
      [...rows]
        .flatMap((r) =>
          r.value !== null && r.value > 0 ? [{ label: r.partNo, value: r.value }] : [],
        )
        .sort((a, b) => b.value - a.value)
        .slice(0, 8),
    [rows],
  );
  if (data.length === 0) {
    return <EmptyMessage icon={CoinsIcon} title="No stock on hand to value" />;
  }
  return (
    <RankChart
      data={data}
      ariaLabel="Top parts by stock value"
      valueLabel="Value"
      format={formatMoneyCompact}
    />
  );
}

function ValueSkeleton() {
  return <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-7 w-24" />;
}

function ListSkeleton() {
  return (
    <div className="space-y-3 py-1" role="status" aria-busy="true" aria-label="Loading">
      {[0, 1, 2, 3, 4].map((i) => (
        <Skeleton key={i} className="h-9 w-full" style={{ opacity: 1 - i * 0.15 }} />
      ))}
    </div>
  );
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
