import { useAtomValue } from "@effect/atom-react";
import type { PriceIncrease } from "@rl-one/domain";
import { ClientOnly, createFileRoute, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, FactoryIcon, PlusIcon, TrendingUpIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Code, EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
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
import { AreaHistoryButton } from "@/components/history/history-sheet";

import {
  IncreaseStatusBadge,
  kindLabel,
  pctText,
} from "@/components/quotes/increases/increase-meta";
import { WaitingLinesNotice } from "@/components/quotes/increases/waiting-lines";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { priceIncreasesAtom } from "@/rpc/price-increases";

const SupplierIncreaseDialog = openedLater(() =>
  import("@/components/quotes/increases/increase-dialogs").then((m) => m.SupplierIncreaseDialog),
);
const NewCustomerIncreaseDialog = openedLater(() =>
  import("@/components/quotes/increases/increase-dialogs").then((m) => m.NewCustomerIncreaseDialog),
);

export const Route = createFileRoute("/_staff/price-increases/")({
  validateSearch: tableSearch,
  component: PriceIncreasesPage,
});

interface Row {
  readonly id: number;
  readonly kind: "Supplier" | "Customer";
  readonly name: string;
  readonly effectiveDate: string;
  readonly defaultPct: number;
  /** The book raised, or how many customers it covers. */
  readonly covers: string;
  readonly status: "Draft" | "Applied" | "Recorded";
  readonly increase: PriceIncrease;
}

const toRow = (i: PriceIncrease): Row => ({
  id: i.id,
  kind: kindLabel(i.kind),
  name: i.name,
  effectiveDate: i.effectiveDate,
  defaultPct: i.defaultPct,
  covers:
    i.kind === "supplier"
      ? (i.bookCode ?? "")
      : `${i.customers.length} ${i.customers.length === 1 ? "customer" : "customers"}`,
  status:
    i.status === "draft" ? "Draft" : i.kind === "supplier" && i.recordOnly ? "Recorded" : "Applied",
  increase: i,
});

const columnHelper = createDataTableColumns<Row>();

const columns = columnHelper.columns([
  columnHelper.accessor("kind", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Kind" />,
    cell: (info) => (
      <span className="text-muted-foreground inline-flex items-center gap-1.5">
        {info.getValue() === "Supplier" ? (
          <FactoryIcon className="size-4" />
        ) : (
          <TrendingUpIcon className="size-4" />
        )}
        {info.getValue()}
      </span>
    ),
    filterFn: "oneOf",
    meta: { label: "Kind", facet: {} },
  }),
  columnHelper.accessor("name", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Name" />,
    cell: (info) => <span className="font-medium">{info.getValue()}</span>,
    meta: { label: "Name" },
  }),
  columnHelper.accessor("covers", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Covers" />,
    cell: (info) =>
      info.row.original.kind === "Supplier" ? (
        <Code>{info.getValue()}</Code>
      ) : (
        <span className="text-muted-foreground">{info.getValue()}</span>
      ),
    meta: { label: "Covers" },
  }),
  columnHelper.accessor("effectiveDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Effective" />,
    cell: (info) => <span className="tabular">{formatDate(info.getValue())}</span>,
    meta: { label: "Effective" },
  }),
  columnHelper.accessor("defaultPct", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Increase" />,
    cell: (info) => <span className="tabular">{pctText(info.getValue())}</span>,
    meta: { label: "Increase", align: "right" },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => <IncreaseStatusBadge increase={info.row.original.increase} />,
    filterFn: "oneOf",
    meta: { label: "Status", facet: {} },
  }),
]);

function PriceIncreasesPage() {
  const navigate = useNavigate();
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);
  const canCreate = useAccess().canCall("savePriceIncrease");
  const open = (id: number) => navigate({ to: "/price-increases/$id", params: { id: String(id) } });
  return (
    <Page>
      <PageHeader
        title="Price increases"
        description="Record supplier board increases, then raise customer prices with individual exceptions."
        actions={
          <>
            <AreaHistoryButton area="priceIncreases" title="Price increases" />
            {canCreate && (
              <>
                <Button variant="outline" onClick={() => setSupplierOpen(true)}>
                  <PlusIcon />
                  Supplier increase
                </Button>
                <Button onClick={() => setCustomerOpen(true)}>
                  <PlusIcon />
                  Customer increase
                </Button>
              </>
            )}
          </>
        }
      />
      <ClientOnly
        fallback={
          <Panel>
            <DataTableSkeleton columns={6} />
          </Panel>
        }
      >
        <PriceIncreasesContent onNew={canCreate ? () => setCustomerOpen(true) : undefined} />
      </ClientOnly>
      <SupplierIncreaseDialog
        open={supplierOpen}
        onOpenChange={setSupplierOpen}
        onSaved={(i) => open(i.id)}
      />
      <NewCustomerIncreaseDialog
        open={customerOpen}
        onOpenChange={setCustomerOpen}
        onCreated={(i) => open(i.id)}
      />
    </Page>
  );
}

function PriceIncreasesContent({
  onNew,
}: {
  /** Omitted for users who can't start an increase. */
  readonly onNew: (() => void) | undefined;
}) {
  const result = useAtomValue(priceIncreasesAtom);
  return AsyncResult.builder(result)
    .onInitial(() => (
      <Panel>
        <DataTableSkeleton columns={6} />
      </Panel>
    ))
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load price increases"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((rows) => (
      <>
        <WaitingLinesNotice increases={rows} />
        <PriceIncreasesTable increases={rows} onNew={onNew} />
      </>
    ))
    .render();
}

function PriceIncreasesTable({
  increases,
  onNew,
}: {
  readonly increases: ReadonlyArray<PriceIncrease>;
  readonly onNew: (() => void) | undefined;
}) {
  const rows = useMemo(() => increases.map(toRow), [increases]);
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (r) => String(r.id),
    urlState: true,
  });
  return (
    <Panel contentClassName="space-y-4">
      <DataTableToolbar table={table} searchPlaceholder="Search increases…">
        <ExportCsvButton
          table={table}
          columns={async () =>
            (await import("@/components/exports/list-columns")).priceIncreaseCsvColumns
          }
          filename="price-increases"
        />
      </DataTableToolbar>
      <DataTable
        table={table}
        getRowLink={(row) => ({ to: "/price-increases/$id", params: { id: String(row.id) } })}
        linkColumn="name"
        emptyState={
          rows.length === 0 ? (
            <EmptyMessage
              icon={TrendingUpIcon}
              title="No price increases yet"
              description="Record a supplier's increase, or start a customer increase."
              action={
                onNew && (
                  <Button size="sm" onClick={onNew}>
                    <PlusIcon />
                    Customer increase
                  </Button>
                )
              }
            />
          ) : (
            <EmptyMessage title="No matching increases" description="Try a different search." />
          )
        }
      />
      <DataTableScrollRows table={table} noun="price increases" />
    </Panel>
  );
}
