import { useAtomValue } from "@effect/atom-react";
import type { CustomerSummary } from "@rl-one/domain";
import { ClientOnly, createFileRoute, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, SparklesIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import { useMemo } from "react";
import { Code, EmptyMessage, Page, PageHeader, Panel, StatCard } from "@/components/app/page";
import { Sparkline } from "@/components/charts/sparkline";
import {
  AccountTypeBadge,
  accountTypeOptions,
  CreditStatusBadge,
  creditStatusOptions,
} from "@/components/customers/customer-meta";
import { NewCustomerButton } from "@/components/customers/new-customer-dialog";
import { RepLabel } from "@/components/customers/rep-label";
import {
  DataTable,
  DataTableColumnHeader,
  DataTablePagination,
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { createDataTableColumns } from "@/components/data-table/features";
import { tableSearch } from "@/components/data-table/url-state";
import { customerCsvColumns } from "@/components/exports/list-columns";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, initials, monthKey, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CUSTOMER_PAGE_LIMIT, customerListAtom } from "@/rpc/customers";

export const Route = createFileRoute("/_staff/customers/")({
  validateSearch: tableSearch,
  component: CustomersPage,
});

function CustomersPage() {
  const navigate = useNavigate();
  const { canCall } = useAccess();
  return (
    <Page>
      <PageHeader
        title="Customers"
        description="Trading accounts and prospects, their credit standing and who looks after them."
        actions={
          canCall("createCustomer") ? (
            <ClientOnly>
              <NewCustomerButton
                onCreated={(customer) =>
                  navigate({ to: "/customers/$code", params: { code: customer.code } })
                }
              />
            </ClientOnly>
          ) : undefined
        }
      />
      {/* Lists render in the browser only: the server has no /rpc origin to call. */}
      <ClientOnly fallback={<CustomersLoading />}>
        <CustomersContent />
      </ClientOnly>
    </Page>
  );
}

function CustomersLoading() {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {["active", "prospects", "credit", "new"].map((k) => (
          <div key={k} className="bg-card shadow-card h-[118px] rounded-xl p-5">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="mt-4 h-7 w-16" />
          </div>
        ))}
      </div>
      <Panel>
        <DataTableSkeleton columns={7} />
      </Panel>
    </>
  );
}

function CustomersContent() {
  const result = useAtomValue(customerListAtom);
  return AsyncResult.builder(result)
    .onInitial(() => <CustomersLoading />)
    .onFailure(() => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load customers"
          description="The server didn't answer. Check your connection and reload the page."
        />
      </Panel>
    ))
    .onSuccess((customers) => (
      <>
        <CustomerStats customers={customers} />
        <CustomerTable customers={customers} />
      </>
    ))
    .render();
}

/* -------------------------------------------------------------------------------------------- */
/* Headline numbers                                                                             */
/* -------------------------------------------------------------------------------------------- */

const attentionStatuses = new Set(["on_stop", "limit_exceeded", "refer"]);

function CustomerStats({ customers }: { readonly customers: ReadonlyArray<CustomerSummary> }) {
  // Counted over the rows the server sent: past its cap there may be more, so "at least".
  const atLeast = customers.length >= CUSTOMER_PAGE_LIMIT ? "+" : "";
  const stats = useMemo(() => {
    const today = todayIso();
    const months = Array.from({ length: 12 }, (_, i) => monthKey(today, i - 11));
    const newByMonth = new Map(months.map((m) => [m, 0]));
    let active = 0;
    let inactive = 0;
    let prospects = 0;
    let attention = 0;
    let onStop = 0;
    for (const c of customers) {
      const month = localMonth(c.createdAt);
      if (newByMonth.has(month)) newByMonth.set(month, (newByMonth.get(month) ?? 0) + 1);
      if (c.inactive) {
        inactive++;
        continue;
      }
      if (c.accountType === "prospect") prospects++;
      else active++;
      if (attentionStatuses.has(c.creditStatus)) attention++;
      if (c.creditStatus === "on_stop") onStop++;
    }
    const series = months.map((m) => newByMonth.get(m) ?? 0);
    const thisMonth = series[11] ?? 0;
    const lastMonth = series[10] ?? 0;
    return { active, inactive, prospects, attention, onStop, series, thisMonth, lastMonth };
  }, [customers]);

  const diff = stats.thisMonth - stats.lastMonth;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label="Active accounts"
        icon={UsersIcon}
        value={`${formatInteger(stats.active)}${atLeast}`}
        footer={
          <span>
            {stats.inactive > 0 ? `${formatInteger(stats.inactive)} inactive` : "None inactive"}
          </span>
        }
      />
      <StatCard
        label="Prospects"
        icon={SparklesIcon}
        value={`${formatInteger(stats.prospects)}${atLeast}`}
        footer={<span>Not trading yet</span>}
      />
      <StatCard
        label="Credit attention"
        icon={CircleAlertIcon}
        value={`${formatInteger(stats.attention)}${atLeast}`}
        footer={
          <span>
            {stats.onStop > 0
              ? `${formatInteger(stats.onStop)} on stop · rest over limit or refer`
              : "On stop, over limit or refer"}
          </span>
        }
      />
      <StatCard
        label="New this month"
        icon={UserPlusIcon}
        value={formatInteger(stats.thisMonth)}
        delta={{
          value: `${diff >= 0 ? "+" : "−"}${Math.abs(diff)}`,
          trend: diff > 0 ? "up" : diff < 0 ? "down" : "flat",
        }}
        deltaLabel="vs last month"
        chart={<Sparkline values={stats.series} ariaLabel="New accounts per month, last 12" />}
      />
    </div>
  );
}

/** "2026-12" for an instant, in the user's calendar. */
const localMonth = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

/* -------------------------------------------------------------------------------------------- */
/* The list                                                                                     */
/* -------------------------------------------------------------------------------------------- */

const columnHelper = createDataTableColumns<CustomerSummary>();

const columns = columnHelper.columns([
  columnHelper.accessor("code", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Code" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Code" },
    enableHiding: false,
  }),
  columnHelper.accessor("name", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Name" />,
    cell: (info) => {
      const row = info.row.original;
      return (
        <div className={cn("flex min-w-0 items-center gap-2.5", row.inactive && "opacity-60")}>
          <span
            aria-hidden
            className="bg-muted text-muted-foreground flex size-6 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold"
          >
            {initials(row.name)}
          </span>
          <span className="text-foreground max-w-[22rem] truncate font-medium">{row.name}</span>
          {row.inactive && (
            <span className="text-muted-foreground border-border rounded border px-1 text-[11px]">
              Inactive
            </span>
          )}
        </div>
      );
    },
    meta: { label: "Name" },
    enableHiding: false,
  }),
  columnHelper.accessor("accountType", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Type" />,
    cell: (info) => <AccountTypeBadge type={info.getValue()} />,
    filterFn: "oneOf",
    meta: { label: "Type", facet: { options: accountTypeOptions } },
  }),
  columnHelper.accessor((row) => row.repCode ?? "", {
    id: "rep",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Rep" />,
    cell: (info) => <RepLabel code={info.getValue() || null} />,
    filterFn: "oneOf",
    meta: { label: "Rep", facet: {} },
  }),
  columnHelper.accessor("creditStatus", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Credit" />,
    cell: (info) => <CreditStatusBadge status={info.getValue()} />,
    filterFn: "oneOf",
    meta: { label: "Credit", facet: { options: creditStatusOptions } },
  }),
  columnHelper.accessor("phone", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Phone" />,
    cell: (info) => <span className="text-muted-foreground tabular">{info.getValue() || "—"}</span>,
    enableSorting: false,
    meta: { label: "Phone" },
  }),
  columnHelper.accessor("postcode", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Postcode" />,
    cell: (info) => (
      <span className="text-muted-foreground font-mono text-[12.5px]">
        {info.getValue() || "—"}
      </span>
    ),
    meta: { label: "Postcode" },
  }),
  columnHelper.accessor((row) => (row.inactive ? "inactive" : "active"), {
    id: "status",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (info.getValue() === "inactive" ? "Inactive" : "Active"),
    filterFn: "oneOf",
    meta: {
      label: "Status",
      facet: {
        options: [
          { value: "active", label: "Active" },
          { value: "inactive", label: "Inactive" },
        ],
      },
    },
  }),
  columnHelper.accessor("createdAt", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Added" />,
    cell: (info) => (
      <span className="text-muted-foreground tabular">{formatDate(info.getValue())}</span>
    ),
    sortFn: "datetime",
    meta: { label: "Added", align: "right" },
  }),
]);

function CustomerTable({ customers }: { readonly customers: ReadonlyArray<CustomerSummary> }) {
  const table = useDataTable({
    urlState: true,
    data: customers,
    columns,
    getRowId: (row) => row.code,
    initialState: { columnVisibility: { status: false } },
  });

  if (customers.length === 0) {
    return (
      <Panel>
        <EmptyMessage
          icon={UsersIcon}
          title="No customers yet"
          description="Add the first account with “New customer”. Prospects live here too."
        />
      </Panel>
    );
  }

  return (
    <Panel contentClassName="space-y-4">
      <DataTableToolbar table={table} searchPlaceholder="Search code, name, postcode…">
        <ExportCsvButton table={table} columns={customerCsvColumns} filename="customers" />
      </DataTableToolbar>
      <DataTable
        table={table}
        getRowLink={(row) => ({ to: "/customers/$code", params: { code: row.code } })}
        emptyState={
          <EmptyMessage title="No matching customers" description="Try a different search." />
        }
      />
      <DataTablePagination
        table={table}
        truncated={{ at: CUSTOMER_PAGE_LIMIT, noun: "accounts" }}
      />
    </Panel>
  );
}
