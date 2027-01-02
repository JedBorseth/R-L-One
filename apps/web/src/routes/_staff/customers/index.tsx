import { useAtomValue } from "@effect/atom-react";
import type {
  CreditStatus,
  CustomerAccountType,
  CustomerSummary,
  PipelineStage,
  TaxProblem,
} from "@rl-one/domain";
import { customerSorts } from "@rl-one/domain/literals";
import { ClientOnly, createFileRoute, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, SparklesIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import { useMemo } from "react";
import { Code, EmptyMessage, Page, PageHeader, Panel, StatCard } from "@/components/app/page";
import { PageFigures } from "@/components/app/page-figures";
import { Sparkline } from "@/components/charts/sparkline";
import {
  AccountTypeBadge,
  accountTypeOptions,
  CreditStatusBadge,
  creditStatusOptions,
  PipelineStageBadge,
  pipelineStageOptions,
  taxProblemOptions,
} from "@/components/customers/customer-meta";
import { NewCustomerButton } from "@/components/customers/new-customer-dialog";
import { RepLabel, useRepNames } from "@/components/customers/rep-label";
import {
  DataTable,
  DataTableColumnHeader,
  type DataTableInstance,
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { createDataTableColumns, type FacetOption } from "@/components/data-table/features";
import { DataTableLoadMore, useServerListQuery } from "@/components/data-table/infinite";
import { type TableSearch, tableSearch } from "@/components/data-table/url-state";
import { customerCsvColumns, withRepNames } from "@/components/exports/list-columns";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import {
  formatAddressLine,
  formatDate,
  formatInteger,
  formatMoney,
  initials,
  todayIso,
} from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { useRememberRecordList } from "@/lib/record-list";
import { onlyParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { accountCodesAtom, customerListPaging, customerListSummaryAtom } from "@/rpc/customers";

export const Route = createFileRoute("/_staff/customers/")({
  validateSearch: onlyParams((search): TableSearch => {
    const { sort, ...rest } = tableSearch(search);
    // A saved link can sort by a column the list no longer has (credit, postcode, added).
    const known = sort?.split(",").every((s) => listSorts.has(s.replace(/^-/, "")));
    return known && sort !== undefined ? { ...rest, sort } : rest;
  }),
  component: CustomersPage,
});

/** The columns it sorts by: the server also has "Added", which is the order it starts in. */
const serverSorts: ReadonlyArray<string> = customerSorts.filter((sort) => sort !== "createdAt");
/** Those, and the columns sorted here once every row has come. */
const listSorts: ReadonlySet<string> = new Set([
  ...serverSorts,
  "taxCode",
  "currencyCode",
  "paymentTerms",
  "creditLimit",
  "phone",
]);

function CustomersPage() {
  const navigate = useNavigate();
  const { canCall } = useAccess();
  return (
    <Page>
      <PageHeader
        title="Customers"
        description="Trading accounts and prospects, where they are and who looks after them."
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
      <PageFigures page="/customers">
        <StatsLoading />
      </PageFigures>
      <Panel>
        <DataTableSkeleton columns={6} />
      </Panel>
    </>
  );
}

function StatsLoading() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {["active", "prospects", "credit", "new"].map((k) => (
        <div key={k} className="bg-card shadow-card h-[118px] rounded-xl p-5">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="mt-4 h-7 w-16" />
        </div>
      ))}
    </div>
  );
}

function CustomersContent() {
  return (
    <>
      <PageFigures page="/customers">
        <CustomerStats />
      </PageFigures>
      <CustomerTable />
    </>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Headline numbers                                                                             */
/* -------------------------------------------------------------------------------------------- */

function CustomerStats() {
  const result = useAtomValue(customerListSummaryAtom);
  const summary = AsyncResult.isSuccess(result) ? result.value : undefined;
  if (summary === undefined) {
    return AsyncResult.isFailure(result) ? null : <StatsLoading />;
  }
  const series = summary.newByMonth.map((m) => m.count);
  const stats = {
    ...summary,
    series,
    thisMonth: series.at(-1) ?? 0,
    // As many days of last month as this one has had.
    lastMonth: summary.newLastMonthToDate ?? 0,
  };
  const diff = stats.thisMonth - stats.lastMonth;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label="Active accounts"
        icon={UsersIcon}
        value={formatInteger(stats.active)}
        footer={
          <span>
            {stats.inactive > 0 ? `${formatInteger(stats.inactive)} inactive` : "None inactive"}
          </span>
        }
      />
      <StatCard
        label="Prospects"
        icon={SparklesIcon}
        value={formatInteger(stats.prospects)}
        footer={<span>Not trading yet</span>}
      />
      <StatCard
        label="Credit attention"
        icon={CircleAlertIcon}
        value={formatInteger(stats.attention)}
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
        deltaLabel="vs same days last month"
        chart={<Sparkline values={stats.series} ariaLabel="New accounts per month, last 12" />}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* The list                                                                                     */
/* -------------------------------------------------------------------------------------------- */

const columnHelper = createDataTableColumns<CustomerSummary>();

/** The analysis codes an account is filed under, each a filter with no column of its own. */
const analysisFilters = [
  { id: "area", label: "Area", field: "areaCode" },
  { id: "classification", label: "Classification", field: "classificationCode" },
  { id: "market", label: "Market", field: "marketCode" },
  { id: "sector", label: "Sector", field: "sectorCode" },
] as const;
type AnalysisFilter = (typeof analysisFilters)[number]["id"];

/** The choices of one analysis filter: the live codes of its table, then "None". */
function useAnalysisOptions(kind: AnalysisFilter): ReadonlyArray<FacetOption> {
  const result = useAtomValue(accountCodesAtom(kind));
  const codes = AsyncResult.isSuccess(result) ? result.value : undefined;
  return useMemo(
    () => [
      ...(codes ?? []).map((c) => ({
        value: c.code,
        label: c.description ? `${c.code} · ${c.description}` : c.code,
      })),
      { value: "", label: "None" },
    ],
    [codes],
  );
}

/**
 * The list's columns; the rep and analysis filters offer the codes in their code tables. On a
 * narrow screen Type is left out first and Address never is (`priority`).
 */
const makeColumns = (
  reps: ReadonlyArray<FacetOption>,
  analysis: Readonly<Record<AnalysisFilter, ReadonlyArray<FacetOption>>>,
) =>
  columnHelper.columns([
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
            <span
              data-name=""
              className="text-foreground max-w-[22rem] truncate font-medium"
              title={row.name}
            >
              {row.name}
            </span>
            {row.inactive && (
              <span className="text-muted-foreground border-border rounded border px-1 text-[11px]">
                Inactive
              </span>
            )}
            {row.creditStatus === "on_stop" && <CreditStatusBadge status="on_stop" />}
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
      meta: { priority: 3, label: "Type", facet: { options: accountTypeOptions } },
    }),
    columnHelper.accessor((row) => row.pipelineStage ?? "", {
      id: "stage",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Stage" />,
      cell: (info) => {
        const stage = info.getValue();
        return stage ? (
          <PipelineStageBadge stage={stage} />
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
      filterFn: "oneOf",
      meta: {
        label: "Stage",
        facet: { options: [...pipelineStageOptions, { value: "", label: "No stage" }] },
      },
    }),
    columnHelper.accessor((row) => row.repCode ?? "", {
      id: "rep",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Rep" />,
      cell: (info) => <RepLabel code={info.getValue() || null} />,
      filterFn: "oneOf",
      meta: { label: "Rep", facet: { options: reps } },
    }),
    columnHelper.accessor((row) => row.lastContactOn ?? "", {
      id: "lastContact",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Last contact" />,
      cell: (info) => <DateOrDash on={info.getValue()} />,
      meta: { priority: 2, label: "Last contact" },
    }),
    columnHelper.accessor((row) => row.nextFollowUpOn ?? "", {
      id: "nextFollowUp",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Next follow-up" />,
      cell: (info) => <DateOrDash on={info.getValue()} due />,
      meta: { priority: "phone", label: "Next follow-up" },
    }),
    // Hidden to start with, one tick away under View, and all in the CSV.
    columnHelper.accessor((row) => row.taxCode ?? "", {
      id: "taxCode",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Tax code" />,
      cell: (info) => {
        const { taxProblem } = info.row.original;
        const problem = taxProblem !== "no_pst" && taxProblem !== null;
        return (
          <span
            className={cn("font-mono text-xs", problem && "text-warning-ink")}
            title={taxProblemOptions.find((o) => o.value === taxProblem)?.label}
          >
            {info.getValue() || "Not set"}
          </span>
        );
      },
      meta: { priority: 2, label: "Tax code" },
    }),
    columnHelper.accessor("currencyCode", {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Currency" />,
      meta: { priority: 3, label: "Currency" },
    }),
    columnHelper.accessor("paymentTerms", {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Terms" />,
      cell: (info) => info.getValue() || <span className="text-muted-foreground">—</span>,
      meta: { priority: 2, label: "Terms" },
    }),
    columnHelper.accessor("creditLimit", {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Credit limit" />,
      cell: (info) =>
        info.getValue() > 0 ? (
          <span className="tabular">{formatMoney(info.getValue())}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
      meta: { priority: 2, label: "Credit limit" },
    }),
    // Never shown: it gives the toolbar its filter for tax codes accounting should look at.
    columnHelper.accessor((row) => row.taxProblem ?? "", {
      id: "taxProblem",
      header: "Tax to check",
      filterFn: "oneOf",
      meta: { label: "Tax to check", facet: { options: taxProblemOptions } },
      enableHiding: false,
    }),
    // Never shown: it gives the toolbar its Credit filter. An account on stop says so by its name.
    columnHelper.accessor("creditStatus", {
      header: "Credit",
      filterFn: "oneOf",
      meta: { label: "Credit", facet: { options: creditStatusOptions } },
      enableHiding: false,
    }),
    // Never shown, like Credit: each gives the toolbar one of the analysis filters.
    ...analysisFilters.map(({ id, label, field }) =>
      columnHelper.accessor((row) => row[field] ?? "", {
        id,
        header: label,
        filterFn: "oneOf",
        meta: { label, facet: { options: analysis[id] } },
        enableHiding: false,
      }),
    ),
    columnHelper.accessor("phone", {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Phone" />,
      cell: (info) => (
        // With the name or extension somebody wrote beside it, on a second line.
        <span title={info.getValue()} className="text-muted-foreground line-clamp-2 tabular">
          {info.getValue() || "—"}
        </span>
      ),
      meta: { priority: 2, label: "Phone", manyLines: true, cellClassName: "min-w-28" },
    }),
    // Sorts by city: what says where a customer is.
    columnHelper.accessor("city", {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Address" />,
      cell: (info) => {
        const row = info.row.original;
        const address = formatAddressLine(row);
        const place = formatAddressLine({ ...row, addressLines: [] });
        const street = address.slice(0, address.length - place.length);
        // It takes the width that is left; a long street is cut off before the city is.
        return (
          <span className="text-muted-foreground flex whitespace-pre" title={address}>
            {/* Not `truncate`: it would drop the space after the comma. */}
            <span className="overflow-hidden text-ellipsis whitespace-pre">{street}</span>
            <span className="shrink-0">{place}</span>
            {address === "" && "—"}
          </span>
        );
      },
      meta: { label: "Address", cellClassName: "w-full max-w-0 min-w-64" },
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
  ]);

/** A date of the list, or a dash; with `due`, one already past stands out. */
function DateOrDash({ on, due = false }: { readonly on: string; readonly due?: boolean }) {
  if (on === "") return <span className="text-muted-foreground">—</span>;
  const late = due && on < todayIso();
  return (
    <span
      className={cn(
        "tabular whitespace-nowrap",
        late ? "text-warning-ink font-medium" : "text-muted-foreground",
      )}
      title={late ? "Overdue" : undefined}
    >
      {formatDate(on)}
    </span>
  );
}

/** Customers, prospects or both: the Type filter, one press away. */
function AccountTabs({ table }: { readonly table: DataTableInstance<CustomerSummary> }) {
  const type = table.getColumn("accountType");
  const picked = (type?.getFilterValue() as ReadonlyArray<string> | undefined) ?? [];
  return (
    <Tabs
      // Both types ticked in the Type filter is everyone too.
      value={picked.length === 1 ? (picked[0] as string) : "all"}
      onValueChange={(next) => type?.setFilterValue(next === "all" ? undefined : [next])}
    >
      <TabsList className="h-8" aria-label="Which accounts">
        <TabsTrigger value="all" className="px-3 text-[13px]">
          Everyone
        </TabsTrigger>
        <TabsTrigger value="customer" className="px-3 text-[13px]">
          Customers
        </TabsTrigger>
        <TabsTrigger value="prospect" className="px-3 text-[13px]">
          Prospects
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

function CustomerTable() {
  const repNames = useRepNames();
  const area = useAnalysisOptions("area");
  const classification = useAnalysisOptions("classification");
  const market = useAnalysisOptions("market");
  const sector = useAnalysisOptions("sector");
  const columns = useMemo(
    () =>
      makeColumns(
        [
          ...[...repNames].map(([value, label]) => ({ value, label })),
          { value: "", label: "No rep" },
        ],
        { area, classification, market, sector },
      ),
    [repNames, area, classification, market, sector],
  );
  const initialState = {
    columnVisibility: {
      status: false,
      creditStatus: false,
      taxCode: false,
      currencyCode: false,
      paymentTerms: false,
      creditLimit: false,
      taxProblem: false,
      area: false,
      classification: false,
      market: false,
      sector: false,
    },
  };
  const query = useServerListQuery();
  const payload = useMemo((): PagedPayload<"pageCustomers"> => {
    const { accountType, stage, rep, creditStatus, taxProblem, status } = query.filters;
    const { area, classification, market, sector } = query.filters;
    return {
      ...(query.search ? { search: query.search } : {}),
      ...(accountType ? { accountTypes: accountType as ReadonlyArray<CustomerAccountType> } : {}),
      ...(stage ? { pipelineStages: stage as ReadonlyArray<PipelineStage | ""> } : {}),
      ...(rep ? { repCodes: rep } : {}),
      ...(creditStatus ? { creditStatuses: creditStatus as ReadonlyArray<CreditStatus> } : {}),
      ...(taxProblem ? { taxProblems: taxProblem as ReadonlyArray<TaxProblem> } : {}),
      ...(area ? { areaCodes: area } : {}),
      ...(classification ? { classificationCodes: classification } : {}),
      ...(market ? { marketCodes: market } : {}),
      ...(sector ? { sectorCodes: sector } : {}),
      ...(status?.length === 1 ? { inactive: status[0] === "inactive" } : {}),
      ...(query.sort && serverSorts.includes(query.sort.by)
        ? { sort: query.sort as { by: (typeof customerSorts)[number]; desc: boolean } }
        : {}),
    };
  }, [query]);
  useRememberRecordList("pageCustomers", payload);
  const list = useInfiniteList("pageCustomers", payload, customerListPaging);
  const table = useDataTable({
    urlState: true,
    server: { sorts: serverSorts, list },
    data: list.rows,
    columns,
    getRowId: (row) => row.code,
    initialState,
  });
  const filtered = query.search !== undefined || Object.keys(query.filters).length > 0;

  return AsyncResult.builder(list.result)
    .onInitial(() => (
      <Panel>
        <DataTableSkeleton columns={6} />
      </Panel>
    ))
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load customers"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess(({ rows }) =>
      rows.length === 0 && !filtered ? (
        <Panel>
          <EmptyMessage
            icon={UsersIcon}
            title="No customers yet"
            description="Add the first account with “New customer”. Prospects live here too."
          />
        </Panel>
      ) : (
        <Panel contentClassName="space-y-4">
          <AccountTabs table={table} />
          <DataTableToolbar table={table} searchPlaceholder="Search code, name, street, city…">
            <ExportCsvButton
              table={table}
              columns={withRepNames(customerCsvColumns, repNames)}
              filename="customers"
              fetchAll={list.fetchAll}
            />
          </DataTableToolbar>
          <DataTable
            table={table}
            oneLine
            getRowLink={(row) => ({ to: "/customers/$code", params: { code: row.code } })}
            emptyState={
              <EmptyMessage title="No matching customers" description="Try a different search." />
            }
          />
          <DataTableLoadMore list={list} noun="accounts" />
        </Panel>
      ),
    )
    .render();
}
