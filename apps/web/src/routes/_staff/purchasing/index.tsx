import { useAtomValue } from "@effect/atom-react";
import {
  type PurchaseOrderBookLine,
  type PurchaseOrderListStatus,
  type PurchaseOrderSendState,
  type PurchaseOrderType,
  purchaseOrderSorts,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlarmClockIcon,
  ArrowLeftRightIcon,
  CalendarClockIcon,
  CircleAlertIcon,
  ClipboardListIcon,
  CylinderIcon,
  PackageOpenIcon,
  PlusIcon,
  WalletIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyMessage, Page, PageHeader, Panel, StatCard } from "@/components/app/page";
import { PageFigures } from "@/components/app/page-figures";
import { ColumnChart, RankChart } from "@/components/charts/charts";
import {
  DataTable,
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { DataTableLoadMore, useServerListQuery } from "@/components/data-table/infinite";
import { tableSearch } from "@/components/data-table/url-state";
import { usePicked } from "@/components/email/picked";

import { PoBatchBar } from "@/components/purchasing/email-po";

import { homeOutstanding, isOverdueLine, leftOutNote } from "@/components/purchasing/po-meta";
import { buildPoRows, pickColumn, poColumns } from "@/components/purchasing/po-table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { addDays, daysBetween, formatInteger, formatMoney, formatMoneyCompact } from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { openedLater } from "@/lib/preloadable";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";
import {
  outstandingLinesAtom,
  outstandingPurchaseOrdersAtom,
  purchaseOrderListPaging,
} from "@/rpc/purchasing";

const BackToBackOrderDialog = openedLater(() =>
  import("@/components/purchasing/back-to-back-dialog").then((m) => m.BackToBackOrderDialog),
);
const NewPurchaseOrderDialog = openedLater(() =>
  import("@/components/purchasing/new-po-dialog").then((m) => m.NewPurchaseOrderDialog),
);
const NewRollPoDialog = openedLater(() =>
  import("@/components/purchasing/new-roll-po-dialog").then((m) => m.NewRollPoDialog),
);

export const Route = createFileRoute("/_staff/purchasing/")({
  validateSearch: tableSearch,
  component: PurchasingPage,
});

function PurchasingPage() {
  return (
    <Page>
      <PageHeader
        title="Purchase orders"
        description="Board, sundries, stocked product and back-to-back orders placed with suppliers."
        actions={
          <>
            <NewRollPoButton />
            <BackToBackButton />
            <NewPoButton />
          </>
        }
      />
      <ClientOnly fallback={<LoadingState />}>
        <PurchasingContent />
      </ClientOnly>
    </Page>
  );
}

/** Sundry and stocked-product POs: the header here, then lines on the order's page. */
function NewPoButton() {
  const [open, setOpen] = useState(false);
  if (!useAccess().canCall("createPurchaseOrder")) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon />
        New PO
      </Button>
      <ClientOnly>
        <NewPurchaseOrderDialog open={open} onOpenChange={setOpen} />
      </ClientOnly>
    </>
  );
}

/** A sales order and its supplier's PO together (OrderlineBOX Back to Back Order). */
function BackToBackButton() {
  const [open, setOpen] = useState(false);
  const access = useAccess();
  if (!access.canCall("enterBackToBackOrder") || !access.can("orders.edit")) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <ArrowLeftRightIcon />
        Back-to-back order
      </Button>
      <ClientOnly>
        <BackToBackOrderDialog open={open} onOpenChange={setOpen} />
      </ClientOnly>
    </>
  );
}

function NewRollPoButton() {
  const [open, setOpen] = useState(false);
  if (!useAccess().canCall("createPurchaseOrder")) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <CylinderIcon />
        New roll PO
      </Button>
      <ClientOnly>
        <NewRollPoDialog open={open} onOpenChange={setOpen} />
      </ClientOnly>
    </>
  );
}

function LoadingState() {
  return (
    <>
      <PageFigures page="/purchasing">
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

function PurchasingContent() {
  const lines = useAtomValue(outstandingLinesAtom);
  return AsyncResult.builder(lines)
    .onInitial(() => <LoadingState />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load purchase orders"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((l) => <PurchasingLoaded lines={l} />)
    .render();
}

/** Outstanding value, in Canadian dollars, bucketed by when it is expected. */
const dueBuckets = (lines: ReadonlyArray<PurchaseOrderBookLine>, today: string) => {
  const buckets = [
    { label: "Overdue", value: 0 },
    { label: "This week", value: 0 },
    { label: "Next week", value: 0 },
    { label: "In 2–4 weeks", value: 0 },
    { label: "Later", value: 0 },
    { label: "No date", value: 0 },
  ];
  for (const line of lines) {
    const v = homeOutstanding([line]);
    if (!line.etaOn) {
      buckets[5]!.value += v;
      continue;
    }
    const d = daysBetween(today, line.etaOn);
    const i = d < 0 ? 0 : d <= 7 ? 1 : d <= 14 ? 2 : d <= 28 ? 3 : 4;
    buckets[i]!.value += v;
  }
  return buckets;
};

/** The purchase order list's columns the server can sort by. */
const serverSorts: ReadonlyArray<string> = purchaseOrderSorts;
/** The list opens on what is still to come. */
const startFilters = [{ id: "status", value: ["open", "part_received"] }];

/** How many purchase orders are still to come in. Only the figures need that list. */
function OpenPoCount() {
  const result = useAtomValue(outstandingPurchaseOrdersAtom);
  if (AsyncResult.isFailure(result)) return "—";
  if (!AsyncResult.isSuccess(result)) {
    return <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-7 w-20" />;
  }
  return formatInteger(result.value.filter((o) => o.outstanding).length);
}

function PurchasingLoaded({ lines }: { readonly lines: ReadonlyArray<PurchaseOrderBookLine> }) {
  // Supplier prices are costs: without `costs.view` the server sends them blank.
  const showCosts = useAccess().can("costs.view");
  const { picked, pick, clear } = usePicked();
  const today = useToday();
  const query = useServerListQuery({ columnFilters: startFilters, sorting: [] });
  const payload = useMemo((): PagedPayload<"pagePurchaseOrders"> => {
    const { type, status, sent } = query.filters;
    return {
      ...(query.search ? { search: query.search } : {}),
      ...(type ? { types: type as ReadonlyArray<PurchaseOrderType> } : {}),
      ...(status ? { statuses: status as ReadonlyArray<PurchaseOrderListStatus> } : {}),
      ...(sent ? { sendStates: sent as ReadonlyArray<PurchaseOrderSendState> } : {}),
      ...(query.sort && serverSorts.includes(query.sort.by)
        ? { sort: query.sort as { by: (typeof purchaseOrderSorts)[number]; desc: boolean } }
        : {}),
    };
  }, [query]);
  const list = useInfiniteList("pagePurchaseOrders", payload, purchaseOrderListPaging);
  const rows = useMemo(
    () => (list.rows ? buildPoRows(list.rows, lines, today) : undefined),
    [list.rows, lines, today],
  );
  const table = useDataTable({
    urlState: true,
    server: { sorts: serverSorts, list },
    data: rows,
    columns: useMemo(
      () => [pickColumn(picked, pick), ...poColumns(showCosts)],
      [showCosts, picked, pick],
    ),
    getRowId: (r) => String(r.poNo),
    initialState: {
      columnVisibility: { supplierCode: false },
      columnFilters: startFilters,
    },
  });
  const filtered = query.search !== undefined || Object.keys(query.filters).length > 0;

  const weekEnd = addDays(today, 7);
  const onOrder = homeOutstanding(lines);
  const dueThisWeek = lines.filter((l) => l.etaOn && l.etaOn >= today && l.etaOn <= weekEnd);
  const overdue = lines.filter((l) => isOverdueLine(l, today));
  const overduePos = new Set(overdue.map((l) => l.poNo)).size;
  const buckets = useMemo(() => dueBuckets(lines, today), [lines, today]);
  const bySupplier = useMemo(() => {
    const totals = new Map<string, number>();
    for (const l of lines)
      totals.set(l.supplierName, (totals.get(l.supplierName) ?? 0) + homeOutstanding([l]));
    return Array.from(totals, ([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
  }, [lines]);

  return (
    <>
      <PageFigures page="/purchasing">
        <div
          className={cn(
            "grid gap-4 sm:grid-cols-2",
            showCosts ? "xl:grid-cols-4" : "xl:grid-cols-3",
          )}
        >
          <StatCard
            label="Open purchase orders"
            icon={ClipboardListIcon}
            value={<OpenPoCount />}
            footer={<span>{formatInteger(lines.length)} lines to receive</span>}
          />
          {showCosts && (
            <StatCard
              label="Value on order"
              icon={WalletIcon}
              value={formatMoneyCompact(onOrder)}
              footer={<span>still to be received, in C${leftOutNote(lines)}</span>}
            />
          )}
          <StatCard
            label="Due this week"
            icon={CalendarClockIcon}
            value={formatInteger(dueThisWeek.length)}
            footer={
              <span>
                {dueThisWeek.length === 1 ? "line" : "lines"}
                {showCosts && ` · ${formatMoney(homeOutstanding(dueThisWeek))}`}
              </span>
            }
          />
          <StatCard
            label="Overdue lines"
            icon={AlarmClockIcon}
            value={
              <span className={overdue.length > 0 ? "text-critical-ink" : undefined}>
                {formatInteger(overdue.length)}
              </span>
            }
            footer={
              overdue.length === 0 ? (
                "nothing late"
              ) : (
                <Link
                  to="/purchasing/chase"
                  search={{ days: 0 }}
                  className="underline-offset-4 hover:underline"
                >
                  on {formatInteger(overduePos)} {overduePos === 1 ? "order" : "orders"} · chase
                  suppliers
                </Link>
              )
            }
          />
        </div>

        {showCosts && lines.length > 0 && (
          <div className="grid gap-4 lg:grid-cols-5">
            <Panel
              className="lg:col-span-3"
              title="Arriving"
              description="Value still to be received, in C$, by when it is expected"
            >
              <ColumnChart
                data={buckets}
                ariaLabel="Outstanding purchase order value by expected date"
                valueLabel="On order"
                format={formatMoneyCompact}
                height={200}
              />
            </Panel>
            <Panel
              className="lg:col-span-2"
              title="On order by supplier"
              description="Largest outstanding balances, in C$"
            >
              <RankChart
                data={bySupplier}
                ariaLabel="Outstanding purchase order value by supplier"
                valueLabel="On order"
                format={formatMoneyCompact}
              />
            </Panel>
          </div>
        )}
      </PageFigures>

      <Panel contentClassName="space-y-4">
        <DataTableToolbar table={table} searchPlaceholder="Search PO, supplier, job, grade, size…">
          <ExportCsvButton
            table={table}
            columns={async () =>
              (await import("@/components/exports/list-columns")).purchaseOrderCsvColumns
            }
            filename="purchase-orders"
            fetchAll={async (onProgress) =>
              buildPoRows(await list.fetchAll(onProgress), lines, today)
            }
          />
        </DataTableToolbar>
        {AsyncResult.builder(list.result)
          .onInitial(() => <DataTableSkeleton columns={8} />)
          .onFailure((cause) => (
            <EmptyMessage
              icon={CircleAlertIcon}
              title="Couldn't load purchase orders"
              description={describeCause(cause)}
            />
          ))
          .onSuccess(() => (
            <>
              <DataTable
                table={table}
                getRowLink={(row) => ({
                  to: "/purchasing/$poNo",
                  params: { poNo: String(row.poNo) },
                })}
                emptyState={
                  !filtered ? (
                    <EmptyMessage
                      icon={PackageOpenIcon}
                      title="No purchase orders yet"
                      description="Purchase orders raised for board, sundries and bought-in work show here."
                    />
                  ) : (
                    <EmptyMessage
                      title="No matching purchase orders"
                      description="Try a different search or clear the filters."
                    />
                  )
                }
              />
              <DataTableLoadMore list={list} noun="purchase orders" />
            </>
          ))
          .render()}
      </Panel>
      <PoBatchBar poNos={[...picked]} onClear={clear} />
    </>
  );
}
