import { useAtomValue } from "@effect/atom-react";
import type { PurchaseOrderBookLine, PurchaseOrderSummary, Supplier } from "@rl-one/domain";
import { ClientOnly, createFileRoute, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, ClipboardListIcon, PlusIcon, TruckIcon, WalletIcon } from "lucide-react";
import { useMemo, useState } from "react";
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
import { PhoneNumber } from "@/components/app/phone";
import {
  DataTable,
  DataTableColumnHeader,
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { createDataTableColumns } from "@/components/data-table/features";
import { DataTableScrollRows } from "@/components/data-table/infinite";
import { tableSearch } from "@/components/data-table/url-state";
import { homeOutstanding, leftOutNote, sumValues } from "@/components/purchasing/po-meta";

import { SupplierMark } from "@/components/suppliers/supplier-mark";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatInteger, formatMoney, formatMoneyCompact } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { outstandingLinesAtom, outstandingPurchaseOrdersAtom } from "@/rpc/purchasing";
import { suppliersAtom } from "@/rpc/suppliers";

const NewSupplierDialog = openedLater(() =>
  import("@/components/suppliers/supplier-form").then((m) => m.NewSupplierDialog),
);

export const Route = createFileRoute("/_staff/suppliers/")({
  validateSearch: tableSearch,
  component: SuppliersPage,
});

/** One row of the supplier list: the account plus what is on order with it. */
interface SupplierRow {
  readonly code: string;
  readonly name: string;
  readonly kind: "Supplier" | "Outworker";
  readonly phone: string;
  readonly email: string;
  readonly currencyCode: string;
  readonly status: "Active" | "Inactive";
  readonly postcode: string;
  readonly openPos: number;
  /** In Canadian dollars, whatever the supplier's currency; `null` when the user can't see costs. */
  readonly onOrder: number | null;
}

const buildRows = (
  suppliers: ReadonlyArray<Supplier>,
  orders: ReadonlyArray<PurchaseOrderSummary>,
  lines: ReadonlyArray<PurchaseOrderBookLine>,
): ReadonlyArray<SupplierRow> => {
  const openPos = new Map<string, number>();
  for (const po of orders) {
    if (po.outstanding) openPos.set(po.supplierCode, (openPos.get(po.supplierCode) ?? 0) + 1);
  }
  const onOrder = new Map<string, number | null>();
  for (const line of lines) {
    onOrder.set(
      line.supplierCode,
      sumValues([
        onOrder.get(line.supplierCode) ?? 0,
        line.value === null ? null : homeOutstanding([line]),
      ]),
    );
  }
  return suppliers.map((s) => ({
    code: s.code,
    name: s.name,
    kind: s.isOutworker ? "Outworker" : "Supplier",
    phone: s.phone,
    email: s.email,
    currencyCode: s.currencyCode,
    status: s.inactive ? "Inactive" : "Active",
    postcode: s.postcode,
    openPos: openPos.get(s.code) ?? 0,
    onOrder: onOrder.has(s.code) ? (onOrder.get(s.code) ?? null) : 0,
  }));
};

const columnHelper = createDataTableColumns<SupplierRow>();

const columns = columnHelper.columns([
  columnHelper.accessor("code", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Code" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Code", cellClassName: "w-28" },
  }),
  columnHelper.accessor("name", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Name" />,
    cell: (info) => (
      <div className="flex min-w-0 items-center gap-2.5">
        <SupplierMark name={info.getValue()} outworker={info.row.original.kind === "Outworker"} />
        <span data-whole="" className="truncate font-medium" title={info.getValue()}>
          {info.getValue()}
        </span>
      </div>
    ),
    meta: { label: "Name", cellClassName: "max-w-72" },
  }),
  columnHelper.accessor("kind", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Type" />,
    cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
    filterFn: "oneOf",
    meta: { label: "Type", facet: {} },
  }),
  columnHelper.accessor("phone", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Phone" />,
    cell: (info) => (info.getValue() ? <PhoneNumber value={info.getValue()} /> : <Dash />),
    meta: { label: "Phone" },
  }),
  columnHelper.accessor("email", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Email" />,
    cell: (info) =>
      info.getValue() ? (
        <span
          data-whole=""
          className="text-muted-foreground block max-w-56 truncate"
          title={info.getValue()}
        >
          {info.getValue()}
        </span>
      ) : (
        <Dash />
      ),
    meta: { label: "Email" },
  }),
  columnHelper.accessor("currencyCode", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Currency" />,
    cell: (info) => <Code className="text-muted-foreground">{info.getValue()}</Code>,
    filterFn: "oneOf",
    meta: { label: "Currency", facet: {} },
  }),
  columnHelper.accessor("openPos", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Open POs" />,
    cell: (info) => (info.getValue() > 0 ? formatInteger(info.getValue()) : <Dash />),
    meta: { label: "Open POs", align: "right" },
  }),
  columnHelper.accessor((r) => r.onOrder ?? 0, {
    id: "onOrder",
    header: ({ column }) => <DataTableColumnHeader column={column} title="On order (C$)" />,
    cell: (info) =>
      info.getValue() > 0 ? (
        <span className="font-medium">{formatMoney(info.getValue())}</span>
      ) : (
        <Dash />
      ),
    meta: { label: "On order (C$)", align: "right" },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (
      <StatusBadge tone={info.getValue() === "Active" ? "success" : "neutral"}>
        {info.getValue()}
      </StatusBadge>
    ),
    filterFn: "oneOf",
    meta: { label: "Status", facet: {} },
  }),
]);

/** Columns for staff who can't see costs. */
const columnsWithoutCosts = columns.filter((c) => c.id !== "onOrder");

function Dash() {
  return <span className="text-muted-foreground/60">—</span>;
}

function SuppliersPage() {
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const canCreate = useAccess().canCall("createSupplier");
  return (
    <Page>
      <PageHeader
        title="Suppliers"
        description="Board mills, sundry suppliers and outwork contractors you buy from."
        actions={
          canCreate && (
            <Button onClick={() => setCreating(true)}>
              <PlusIcon />
              New supplier
            </Button>
          )
        }
      />
      <ClientOnly fallback={<LoadingState />}>
        <SuppliersContent onCreate={canCreate ? () => setCreating(true) : undefined} />
      </ClientOnly>
      <NewSupplierDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(s) => navigate({ to: "/suppliers/$code", params: { code: s.code } })}
      />
    </Page>
  );
}

function LoadingState() {
  return (
    <>
      <PageFigures page="/suppliers">
        <div className="grid gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[118px] rounded-xl" />
          ))}
        </div>
      </PageFigures>
      <Panel>
        <DataTableSkeleton columns={7} />
      </Panel>
    </>
  );
}

function SuppliersContent({ onCreate }: { readonly onCreate: (() => void) | undefined }) {
  const suppliers = useAtomValue(suppliersAtom);
  const orders = useAtomValue(outstandingPurchaseOrdersAtom);
  const lines = useAtomValue(outstandingLinesAtom);

  return AsyncResult.builder(AsyncResult.all([suppliers, orders, lines]))
    .onInitial(() => <LoadingState />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load suppliers"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess(([s, o, l]) => (
      <SuppliersLoaded suppliers={s} orders={o} lines={l} onCreate={onCreate} />
    ))
    .render();
}

function SuppliersLoaded({
  suppliers,
  orders,
  lines,
  onCreate,
}: {
  readonly suppliers: ReadonlyArray<Supplier>;
  readonly orders: ReadonlyArray<PurchaseOrderSummary>;
  readonly lines: ReadonlyArray<PurchaseOrderBookLine>;
  readonly onCreate: (() => void) | undefined;
}) {
  const showCosts = useAccess().can("costs.view");
  const rows = useMemo(() => buildRows(suppliers, orders, lines), [suppliers, orders, lines]);
  const table = useDataTable({
    urlState: true,
    data: rows,
    columns: showCosts ? columns : columnsWithoutCosts,
    getRowId: (r) => r.code,
    initialState: { columnFilters: [{ id: "status", value: ["Active"] }] },
  });

  const active = rows.filter((r) => r.status === "Active");
  const outworkers = active.filter((r) => r.kind === "Outworker").length;
  const openPos = orders.filter((o) => o.outstanding).length;
  const withOpen = rows.filter((r) => r.openPos > 0).length;
  const onOrder = rows.reduce((sum, r) => sum + (r.onOrder ?? 0), 0);

  return (
    <>
      <PageFigures page="/suppliers">
        <div className={cn("grid gap-4", showCosts ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
          <StatCard
            label="Active suppliers"
            icon={TruckIcon}
            value={formatInteger(active.length)}
            footer={
              <span>
                {formatInteger(outworkers)} outwork{" "}
                {outworkers === 1 ? "contractor" : "contractors"}
              </span>
            }
          />
          <StatCard
            label="Open purchase orders"
            icon={ClipboardListIcon}
            value={formatInteger(openPos)}
            footer={
              <span>
                with {formatInteger(withOpen)} {withOpen === 1 ? "supplier" : "suppliers"}
              </span>
            }
          />
          {showCosts && (
            <StatCard
              label="Value on order"
              icon={WalletIcon}
              value={formatMoneyCompact(onOrder)}
              footer={<span>still to be received, in C${leftOutNote(lines)}</span>}
            />
          )}
        </div>
      </PageFigures>
      <Panel contentClassName="space-y-4">
        <DataTableToolbar table={table} searchPlaceholder="Search suppliers…">
          <ExportCsvButton
            table={table}
            columns={async () =>
              (await import("@/components/exports/list-columns")).supplierCsvColumns
            }
            filename="suppliers"
          />
        </DataTableToolbar>
        <DataTable
          table={table}
          getRowLink={(row) => ({ to: "/suppliers/$code", params: { code: row.code } })}
          emptyState={
            rows.length === 0 ? (
              <EmptyMessage
                icon={TruckIcon}
                title="No suppliers yet"
                description="Add the board mills and suppliers you buy from."
                action={
                  onCreate && (
                    <Button size="sm" onClick={onCreate}>
                      <PlusIcon />
                      New supplier
                    </Button>
                  )
                }
              />
            ) : (
              <EmptyMessage
                title="No matching suppliers"
                description="Try a different search or filter."
              />
            )
          }
        />
        <DataTableScrollRows table={table} noun="suppliers" />
      </Panel>
    </>
  );
}
