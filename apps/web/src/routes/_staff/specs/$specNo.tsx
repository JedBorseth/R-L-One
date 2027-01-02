import { useAtomValue } from "@effect/atom-react";
import type { SalesOrderLine, SpecDetail } from "@rl-one/domain";
import { isItemNo, itemNumber } from "@rl-one/domain/literals";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, HistoryIcon, PencilIcon, SearchXIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { OriginalQuoteFiles } from "@/components/app/original-quote";
import { Code, EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { PriceHistoryPanel } from "@/components/app/price-history";
import { RecordNav } from "@/components/app/record-nav";
import { RecordTabs } from "@/components/app/record-tabs";
import {
  DataTable,
  DataTableColumnHeader,
  DataTableSkeleton,
  useDataTable,
} from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { DataTableScrollRows } from "@/components/data-table/infinite";
import { KeepOpen } from "@/components/keep-open";
import { SpecKitPanel } from "@/components/kits/spec-kit-panel";
import { CustomerLink, OrderRef } from "@/components/links";
import { moneyAside, moneyIn } from "@/components/money-in";
import { OutdatedLinesPanel } from "@/components/orders/item-version-notices";
import { LastOrderNote } from "@/components/orders/last-order-note";
import { isClosedShort, OrderStatusBadge, ShippedBar } from "@/components/orders/order-status";
import { RollNeedsPanel } from "@/components/purchasing/roll-needs-panel";
import { SpecSourceQuote } from "@/components/quotes/converted-spec";
import { ItemGapsNote } from "@/components/specs/item-gaps-note";
import { MissingSteps } from "@/components/specs/missing-steps";
import { RebuildFromQuote } from "@/components/specs/rebuild-from-quote";
import { SpecAiConversion } from "@/components/specs/spec-ai-conversion";
import { SpecCostingPanel } from "@/components/specs/spec-costing";
import { SpecCustoms } from "@/components/specs/spec-customs";
import {
  QtyBreaks,
  RouteSteps,
  SpecCharges,
  SpecFacts,
  SpecSize,
  VersionList,
} from "@/components/specs/spec-detail";
import { SpecDocuments } from "@/components/specs/spec-documents";
import { SpecEditButton } from "@/components/specs/spec-edit-button";
import { SpecFlags } from "@/components/specs/spec-flags";
import { SpecStatusBadge } from "@/components/specs/spec-format";
import { SpecHistory, SpecHousekeepingActions } from "@/components/specs/spec-housekeeping";
import { OutdatedNotice, useCanEditDesign } from "@/components/specs/spec-in-place";
import { SpecLamination } from "@/components/specs/spec-lamination";
import { useSpecListTabs } from "@/components/specs/spec-lists";
import { SpecOrdering } from "@/components/specs/spec-ordering";
import { SpecPartitionPieces } from "@/components/specs/spec-partition";
import { SpecPotentialValue } from "@/components/specs/spec-potential";
import {
  isSpecEditable,
  SpecReadinessPanel,
  specReadiness,
} from "@/components/specs/spec-readiness";
import { SpecOrderButton, SpecStatusActions } from "@/components/specs/spec-status-actions";
import { SpecStock } from "@/components/specs/spec-stock";
import { SpecTooling } from "@/components/specs/spec-tooling";
import { SpecToolingFiles } from "@/components/tooling/tooling-files";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usePriceUnits } from "@/hooks/use-price-units";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import {
  formatDate,
  each as formatEach,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
  inCad,
} from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { onlyParams, recordTab, searchParams } from "@/lib/search-params";
import { specOrderLinesQuery, specQuery, specSummaryQuery } from "@/rpc/specs";

const MinOrderDialog = openedLater(() =>
  import("@/components/specs/min-order-dialog").then((m) => m.MinOrderDialog),
);
const PalletPriceDialog = openedLater(() =>
  import("@/components/specs/pallet-price-dialog").then((m) => m.PalletPriceDialog),
);
const QtyBreaksDialog = openedLater(() =>
  import("@/components/specs/spec-panel-editors").then((m) => m.QtyBreaksDialog),
);
const SpecChargesDialog = openedLater(() =>
  import("@/components/specs/spec-panel-editors").then((m) => m.SpecChargesDialog),
);
const SpecRouteDialog = openedLater(() =>
  import("@/components/specs/spec-panel-editors").then((m) => m.SpecRouteDialog),
);

const tabSearch = searchParams(recordTab);

interface SpecSearch {
  /** A version other than the latest. */
  readonly v?: number;
  /** The open tab, when not the first. */
  readonly tab?: string | undefined;
}

export const Route = createFileRoute("/_staff/specs/$specNo")({
  validateSearch: onlyParams((search: Record<string, unknown>): SpecSearch => {
    const v = Number(search.v);
    return { ...tabSearch(search), ...(Number.isInteger(v) && v > 0 ? { v } : {}) };
  }),
  component: SpecPage,
});

function SpecPage() {
  const { specNo } = Route.useParams();
  const itemNo = specNo.toUpperCase();
  if (!isItemNo(itemNo)) return <SpecNotFound specNo={specNo} />;
  return (
    <ClientOnly fallback={<SpecSkeleton />}>
      <SpecView specNo={itemNo} />
    </ClientOnly>
  );
}

function SpecView({ specNo }: { readonly specNo: string }) {
  const { v } = Route.useSearch();
  const result = useAtomValue(specQuery(specNo, v));
  return AsyncResult.builder(result)
    .onInitial(() => <SpecSkeleton />)
    .onErrorTag("NotFound", () => <SpecNotFound specNo={specNo} />)
    .onFailure((cause) => (
      <Page>
        <Panel>
          <EmptyMessage
            icon={SearchXIcon}
            title="Couldn't load this item"
            description={describeCause(cause)}
          />
        </Panel>
      </Page>
    ))
    .onSuccess((spec) =>
      spec.formerItemNos.includes(specNo) ? (
        <RenumberedRedirect spec={spec} />
      ) : (
        <SpecDetailPage spec={spec} />
      ),
    )
    .render();
}

/** An old link to a renumbered item: open it under its number now. */
function RenumberedRedirect({ spec }: { readonly spec: SpecDetail }) {
  const navigate = useNavigate({ from: Route.fullPath });
  useEffect(() => {
    void navigate({
      params: { specNo: spec.specNo },
      search: (search) => search,
      replace: true,
    });
  }, [navigate, spec.specNo]);
  return <SpecSkeleton />;
}

function SpecNotFound({ specNo }: { readonly specNo: string }) {
  return (
    <Page>
      <Panel>
        <EmptyMessage
          icon={SearchXIcon}
          title={`Item ${specNo} doesn't exist`}
          description="It may have been typed wrong, or that version was never raised."
          action={
            <Button variant="outline" size="sm" asChild>
              <Link to="/specs">
                <ArrowLeftIcon />
                All items
              </Link>
            </Button>
          }
        />
      </Panel>
    </Page>
  );
}

function SpecDetailPage({ spec }: { readonly spec: SpecDetail }) {
  const { v } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [minimums, setMinimums] = useState(false);
  const [palletPrice, setPalletPrice] = useState(false);
  const [editing, setEditing] = useState<"breaks" | "route" | "charges" | null>(null);
  const { can, canCall } = useAccess();
  const seesPrices = can("prices.view");
  const checks = specReadiness(spec, { seesPrices });
  // The design and the prices change in place at any status, for staff who may change prices
  // (docs/departures.md, "An item is edited in place"). The route is Planning's at any status;
  // for others the latest pending or unapproved version's, or one that is empty or out of date.
  const editable = isSpecEditable(spec);
  const repriceable = editable || (!spec.archived && can("prices.edit"));
  const canEditDesign = useCanEditDesign()(spec);
  const canEditBreaks = repriceable && seesPrices && canCall("setSpecQtyBreaks");
  const canEditRoute =
    canCall("setSpecRoute") &&
    ((editable && can("estimating.edit")) ||
      (!spec.archived && can("production.edit")) ||
      (canEditDesign && (spec.outdated.route.length > 0 || spec.route.length === 0)));
  const canEditCharges = repriceable && seesPrices && canCall("setSpecCharges");
  const closeEditor = (open: boolean) => {
    if (!open) setEditing(null);
  };
  const canSetMinimums = can("prices.view") && canCall("setSpecMinOrderValues");
  const canSetPalletPrice = seesPrices && !spec.archived && canCall("setSpecPalletPrice");
  const summaryResult = useAtomValue(specSummaryQuery(spec.specNo, spec.archived));
  const summary = AsyncResult.isSuccess(summaryResult)
    ? summaryResult.value.find((s) => s.specNo === spec.specNo)
    : undefined;
  const lists = useSpecListTabs(
    spec,
    <OrderHistory specNo={spec.specNo} customerCode={spec.customerCode} />,
  );
  const notes: ReadonlyArray<[string, string]> = (
    [
      ["Job notes", spec.jobNotes],
      ["Special requirements", spec.specialRequirements],
      ["Internal notes", spec.internalNotes],
      ["Notes for the customer", spec.externalNotes],
    ] as const
  ).filter(([, text]) => text.trim() !== "") as Array<[string, string]>;

  const header = (
    <>
      <PageHeader
        eyebrow={spec.archived ? "Specification · archived" : "Specification"}
        actions={
          <>
            <RecordNav list="pageSpecs" current={spec.specNo} />
            <SpecStatusActions spec={spec} checks={checks} />
            {canEditDesign && <SpecEditButton spec={spec} />}
            <RebuildFromQuote spec={spec} version={v} />
            <SpecOrderButton spec={spec} />
            <SpecHousekeepingActions spec={spec} />
          </>
        }
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono tracking-tight">
              {itemNumber(spec.specNo, spec.versionNo)}
            </span>
            <SpecStatusBadge status={spec.status} />
            <SpecFlags specNo={spec.specNo} />
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-1.5">
            <span className="text-foreground">{spec.description || "No description"}</span>
            {spec.customerRef && (
              <>
                <span aria-hidden>·</span>
                <span>
                  Customer ref{" "}
                  <span className="text-foreground font-medium">{spec.customerRef}</span>
                </span>
              </>
            )}
            <span aria-hidden>·</span>
            <Link
              to="/customers/$code"
              params={{ code: spec.customerCode }}
              className="hover:text-foreground underline-offset-4 hover:underline"
            >
              {spec.customerName}
            </Link>
            <Code className="text-muted-foreground">{spec.customerCode}</Code>
            {spec.legacySpecNo !== null && (
              <span className="text-muted-foreground">
                Old no. <Code>{spec.legacySpecNo}</Code>
              </span>
            )}
            {spec.formerItemNos.length > 0 && (
              <span className="text-muted-foreground">
                Was <Code>{spec.formerItemNos.join(", ")}</Code>
              </span>
            )}
            <SpecSourceQuote specNo={spec.specNo} />
            {spec.versionNo !== spec.latestVersion && (
              <>
                <span aria-hidden>·</span>
                <Link
                  to="/specs/$specNo"
                  params={{ specNo: String(spec.specNo) }}
                  search={({ tab }) => (tab === undefined ? {} : { tab })}
                  className="text-brand font-medium hover:underline"
                >
                  Go to latest ({itemNumber(spec.specNo, spec.latestVersion)})
                </Link>
              </>
            )}
          </span>
        }
      />

      <SpecAiConversion spec={spec} />
      <MissingSteps specNo={spec.specNo} versionNo={spec.versionNo} notes={spec.jobNotes} />
      {/* The partition's own panel says its pieces are missing, with the button to add them. */}
      <ItemGapsNote gaps={spec.gaps.filter((g) => g !== "pieces")} specNo={null} />
    </>
  );

  const details = (
    <>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <OutdatedLinesPanel specNo={spec.specNo} />
          <Panel
            title="Design"
            action={canEditDesign && <SpecEditButton spec={spec} label="Edit design" />}
          >
            <div className="space-y-5">
              <SpecSize spec={spec} />
              <SpecFacts
                spec={spec}
                summary={summary}
                onEditPalletPrice={canSetPalletPrice ? () => setPalletPrice(true) : undefined}
              />
            </div>
            <KeepOpen when={canSetPalletPrice} open={palletPrice}>
              <PalletPriceDialog spec={spec} open={palletPrice} onOpenChange={setPalletPrice} />
            </KeepOpen>
          </Panel>
          <Panel
            title={can("prices.view") ? "Price breaks" : "Quantity breaks"}
            description={
              can("prices.view")
                ? "The approved price at each quantity, from the latest costing"
                : "The quantities this item is priced at"
            }
            action={
              <div className="flex gap-2">
                {canEditBreaks && (
                  <EditButton label="Edit price breaks" onClick={() => setEditing("breaks")} />
                )}
                {spec.qtyBreaks.length > 0 && !spec.archived && canSetMinimums && (
                  <Button variant="outline" size="sm" onClick={() => setMinimums(true)}>
                    Minimums
                  </Button>
                )}
              </div>
            }
          >
            <QtyBreaks spec={spec} />
            {spec.lastOrder && (
              <LastOrderNote lastOrder={spec.lastOrder} link className="mt-4 border-t pt-3" />
            )}
            <KeepOpen when={canEditBreaks} open={editing === "breaks"}>
              <QtyBreaksDialog spec={spec} open={editing === "breaks"} onOpenChange={closeEditor} />
            </KeepOpen>
            <KeepOpen when={canSetMinimums} open={minimums}>
              <MinOrderDialog spec={spec} open={minimums} onOpenChange={setMinimums} />
            </KeepOpen>
          </Panel>
          <PriceHistoryPanel of={spec} />
          <SpecKitPanel spec={spec} />
          <SpecPartitionPieces spec={spec} canEdit={canEditDesign} />
          {spec.altRef.startsWith("Quote ") && canCall("rollNeeds") && (
            <RollNeedsPanel source={{ specNo: spec.specNo }} />
          )}
        </div>
        <div className="min-w-0 space-y-6">
          {editable && <SpecReadinessPanel checks={checks} />}
          {can("prices.view") && (
            <SpecPotentialValue spec={spec} canEdit={canCall("setSpecPotentialValue")} />
          )}
          <SpecOrdering spec={spec} canEdit={canCall("setSpecOrdering")} />
          <SpecCustoms spec={spec} canEdit={canCall("setSpecCustoms")} />
          <Panel
            title="Route"
            description="How the job runs through the factory"
            action={
              canEditRoute && <EditButton label="Edit route" onClick={() => setEditing("route")} />
            }
          >
            <div className="space-y-4">
              <OutdatedNotice spec={spec} part="route" />
              <RouteSteps route={spec.route} />
            </div>
            <KeepOpen when={canEditRoute} open={editing === "route"}>
              <SpecRouteDialog spec={spec} open={editing === "route"} onOpenChange={closeEditor} />
            </KeepOpen>
          </Panel>
          <SpecLamination spec={spec} />
          <SpecCostingPanel spec={spec} />
          <SpecTooling spec={spec} />
          <SpecStock spec={spec} />
          <Panel title="Versions" description={`${spec.versions.length} on file`}>
            <VersionList
              specNo={spec.specNo}
              versions={spec.versions}
              current={spec.versionNo}
              onSelect={(v) =>
                navigate({ search: v === spec.latestVersion ? {} : { v }, replace: true })
              }
            />
          </Panel>
          <Panel
            title="Additional charges"
            action={
              canEditCharges && (
                <EditButton label="Edit charges" onClick={() => setEditing("charges")} />
              )
            }
          >
            <SpecCharges charges={spec.charges} customerCode={spec.customerCode} />
            <KeepOpen when={canEditCharges} open={editing === "charges"}>
              <SpecChargesDialog
                spec={spec}
                open={editing === "charges"}
                onOpenChange={closeEditor}
              />
            </KeepOpen>
          </Panel>
        </div>
      </div>
    </>
  );

  return (
    <Page>
      {header}
      <RecordTabs
        kind="spec"
        recordKey={spec.specNo}
        tabs={[{ value: "details", label: "Details", content: details }, ...lists]}
        documents={
          <>
            <OriginalQuoteFiles
              kind="spec"
              recordKey={spec.specNo}
              conversion={spec.aiConversion}
            />
            <SpecDocuments specNo={spec.specNo} />
            <SpecToolingFiles specNo={spec.specNo} />
          </>
        }
        history={<SpecHistory specNo={spec.specNo} />}
        notes={{
          count: notes.length,
          content: (
            <Panel title="Notes">
              {notes.length === 0 ? (
                <p className="text-muted-foreground text-sm">No notes on this item.</p>
              ) : (
                <div className="space-y-4">
                  {notes.map(([label, text]) => (
                    <Note key={label} label={label}>
                      {text}
                    </Note>
                  ))}
                </div>
              )}
            </Panel>
          ),
        }}
      />
    </Page>
  );
}

/** Where an item converted by AI came from, and marking it checked. */
function EditButton({ label, onClick }: { readonly label: string; readonly onClick: () => void }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} aria-label={label}>
      <PencilIcon />
      Edit
    </Button>
  );
}

function Note({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div>
      <div className="text-muted-foreground text-xs font-medium">{label}</div>
      <p className="mt-1 text-sm leading-relaxed whitespace-pre-line">{children}</p>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Order history                                                                              */
/* ------------------------------------------------------------------------------------------ */

const lineHelper = createDataTableColumns<SalesOrderLine>();

const historyColumns = lineHelper.columns([
  lineHelper.accessor("orderNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Order" />,
    cell: (info) => (
      <OrderRef
        customerPo={info.row.original.customerPo}
        orderNo={info.getValue()}
        lineNo={info.row.original.lineNo}
      />
    ),
    meta: { label: "Order" },
  }),
  lineHelper.accessor((l) => l.customerCode, {
    id: "customer",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => <CustomerLink code={info.getValue()} />,
    meta: { label: "Customer" },
  }),
  lineHelper.accessor("orderDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Ordered" />,
    cell: (info) => (
      <span className="text-muted-foreground tabular">{formatDate(info.getValue())}</span>
    ),
    meta: { priority: 3, label: "Ordered" },
  }),
  lineHelper.accessor("versionNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Item" />,
    cell: ({ row: { original: l } }) => (
      <span className="text-muted-foreground font-mono text-xs">
        {l.specNo !== null ? itemNumber(l.specNo, l.versionNo) : "—"}
      </span>
    ),
    meta: { priority: 2, label: "Item" },
  }),
  lineHelper.accessor("quantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Qty" />,
    cell: (info) => formatInteger(info.getValue()),
    meta: { label: "Quantity", align: "right" },
  }),
  lineHelper.accessor("despatchedQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Shipped" />,
    cell: (info) => (
      <div className="ml-auto flex w-24 flex-row-reverse items-center gap-2 compact:w-20">
        <span className={info.getValue() === 0 ? "text-muted-foreground" : undefined}>
          {formatInteger(info.getValue())}
        </span>
        <ShippedBar shipped={info.getValue()} total={info.row.original.quantity} />
      </div>
    ),
    meta: { priority: "phone", label: "Shipped", align: "right" },
  }),
  lineHelper.accessor("lineValue", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value" />,
    cell: (info) => moneyIn(info.getValue(), info.row.original),
    meta: { label: "Value", align: "right" },
  }),
  lineHelper.accessor("price", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Price" />,
    cell: (info) => <LinePrice line={info.row.original} />,
    meta: { label: "Price", align: "right" },
  }),
  lineHelper.accessor((l) => lineCost(l), {
    id: "lineCost",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Cost" />,
    cell: (info) => formatMoney(info.getValue()),
    meta: { priority: "phone", label: "Cost", align: "right" },
  }),
  lineHelper.accessor("costPrice", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Cost each" />,
    cell: (info) => {
      const each = info.getValue();
      return each === null ? "—" : `$${formatEach(each)} ea`;
    },
    meta: { priority: "phone", label: "Cost each", align: "right" },
  }),
  lineHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (
      <OrderStatusBadge status={info.getValue()} closedShort={isClosedShort(info.row.original)} />
    ),
    meta: { label: "Status" },
  }),
]);

/** The columns of an item only its own customer has ordered: who ordered needs no saying. */
const historyColumnsOneCustomer = historyColumns.filter((c) => c.id !== "customer");

/** A line's cost: its cost per each times its quantity; null without `costs.view`. */
const lineCost = (l: SalesOrderLine) =>
  l.costPrice === null ? null : Math.round(l.costPrice * l.quantity * 100) / 100;

/** A line's selling price, in the unit it was priced in. */
function LinePrice({ line }: { readonly line: SalesOrderLine }) {
  const { unitPrice } = usePriceUnits();
  return line.price === null ? "—" : moneyAside(unitPrice(line.price, line.priceUnitCode, line));
}

/** Needs `orders.view`; values and prices show with `prices.view`, costs with `costs.view`. */
function OrderHistory({
  specNo,
  customerCode,
}: {
  readonly specNo: string;
  /** The item's customer: a line another customer ordered (a stock item) says who. */
  readonly customerCode: string;
}) {
  const access = useAccess();
  const showMoney = access.can("prices.view");
  const showCost = access.can("costs.view");
  const result = useAtomValue(specOrderLinesQuery(specNo));
  // Every line, a page at a time: the figures wait for the last page.
  const loadingMore = AsyncResult.isSuccess(result) && result.waiting;
  const rows = AsyncResult.isSuccess(result)
    ? [...result.value].sort(
        (a, b) => b.orderDate.localeCompare(a.orderDate) || b.orderNo - a.orderNo,
      )
    : undefined;
  const otherCustomers = rows?.some((l) => l.customerCode !== customerCode) ?? false;
  const table = useDataTable({
    data: rows,
    columns: otherCustomers ? historyColumns : historyColumnsOneCustomer,
    getRowId: (l) => String(l.id),
    initialState: {
      columnVisibility: {
        lineValue: showMoney,
        price: showMoney,
        lineCost: showCost,
        costPrice: showCost,
      },
    },
  });
  const live = rows?.filter((l) => l.status !== "cancelled");
  const total = live?.reduce((s, l) => s + inCad(l.lineValue, l), 0);
  const totalCost = live?.reduce((s, l) => s + (lineCost(l) ?? 0), 0);

  return (
    <Panel
      title="Order history"
      description={
        loadingMore
          ? "Loading more order lines…"
          : rows && rows.length > 0
            ? `${rows.length} order line${rows.length === 1 ? "" : "s"}${showMoney ? ` · ${formatMoneyCompact(total ?? 0)} ordered` : ""}${showCost ? ` · ${formatMoneyCompact(totalCost ?? 0)} cost` : ""} · last on ${formatDate(rows[0]?.orderDate)}`
            : "Every order line placed for this item"
      }
      contentClassName="space-y-4"
    >
      {AsyncResult.builder(result)
        .onInitial(() => <DataTableSkeleton rows={3} columns={6} />)
        .onFailure(() => (
          <p className="text-muted-foreground text-sm">Couldn't load the order history.</p>
        ))
        .onSuccess(() => (
          <>
            <DataTable
              table={table}
              dense
              linkColumn="orderNo"
              getRowLink={(row) => ({
                to: "/orders/$orderNo",
                params: { orderNo: String(row.orderNo) },
              })}
              emptyState={
                <EmptyMessage
                  icon={HistoryIcon}
                  title="Never ordered"
                  description="Orders placed for this item will show here."
                />
              }
            />
            {(rows?.length ?? 0) > 0 && <DataTableScrollRows table={table} noun="order lines" />}
          </>
        ))
        .render()}
    </Panel>
  );
}

function SpecSkeleton() {
  return (
    <Page>
      <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading">
        <div className="space-y-2">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-4 w-72" />
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-80 rounded-xl lg:col-span-2" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
      </div>
    </Page>
  );
}
