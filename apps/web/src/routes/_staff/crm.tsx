import { type CrmTask, CrmTaskStatus, type IsoDate } from "@rl-one/domain";
import { crmTaskStatuses } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { CrmTaskActions, NewCrmTaskButton } from "@/components/crm/crm-task-dialogs";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, QuoteLink, SpecLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { useAccess } from "@/lib/access";
import { date, money, text } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { crmTasksKey } from "@/rpc/customers";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const crmSearch = searchParams({
  status: literal(crmTaskStatuses),
  assignedTo: string,
  dueTo: string,
});

export const Route = createFileRoute("/_staff/crm")({
  validateSearch: crmSearch,
  component: CrmPage,
});

const columns: ReadonlyArray<Column<CrmTask>> = [
  { header: "Due", cell: (t) => date(t.dueOn) },
  {
    header: "Customer",
    cell: (t) => (
      <span className="flex flex-col">
        <CustomerLink code={t.customerCode} />
        <span className="text-muted-foreground text-xs">{t.customerName}</span>
      </span>
    ),
  },
  {
    header: "Item or quote",
    cell: (t) =>
      t.specNo ? (
        <SpecLink specNo={t.specNo} />
      ) : t.quoteNo ? (
        <QuoteLink quoteNo={t.quoteNo}>{t.quoteReference ?? t.quoteNo}</QuoteLink>
      ) : (
        "—"
      ),
  },
  { header: "Type", cell: (t) => t.taskTypeCode },
  { header: "Assigned to", cell: (t) => text(t.assignedTo) },
  { header: "Notes", cell: (t) => text(t.notes), className: "max-w-sm whitespace-normal" },
  { header: "Rating", cell: (t) => (t.ratingPct == null ? "—" : `${t.ratingPct}%`), numeric: true },
  { header: "Potential / yr", cell: (t) => money(t.potentialValue), numeric: true },
  {
    header: "Status",
    cell: (t) => <StatusBadge status={t.completedAt ? "completed" : "open"} />,
  },
];

/** Edit and Complete, for users who may change tasks. */
const actionsColumn: Column<CrmTask> = {
  header: <span className="sr-only">Actions</span>,
  cell: (t) => <CrmTaskActions task={t} />,
  className: "w-0 text-right",
};

function CrmPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { can, canCall } = useAccess();
  // The potential value a year is a selling value: blank from the server without `prices.view`.
  const shown = can("prices.view") ? columns : columns.filter((c) => c.header !== "Potential / yr");
  const canChange = canCall("updateCrmTask") || canCall("completeCrmTask");
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query(
    "listCrmTasks",
    {
      status: search.status ?? "open",
      ...(search.assignedTo ? { assignedTo: search.assignedTo } : {}),
      ...(search.dueTo ? { dueOnOrBefore: search.dueTo as IsoDate } : {}),
      limit: LIMIT,
    },
    { reactivityKeys: [crmTasksKey] },
  );

  return (
    <Page
      title="CRM tasks"
      description="Follow-ups on accounts and items, most urgent first."
      actions={canCall("createCrmTask") ? <NewCrmTaskButton /> : undefined}
    >
      <Section title="Tasks">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Status"
              value={search.status === "all" ? undefined : (search.status ?? "open")}
              options={CrmTaskStatus.literals.filter((s) => s !== "all")}
              allLabel="All"
              onChange={(status) => setSearch({ status: status ?? "all" })}
            />
            <SearchFilter
              label="Assigned to"
              placeholder="Name or email"
              value={search.assignedTo ?? ""}
              onChange={(assignedTo) => setSearch({ assignedTo: assignedTo || undefined })}
            />
            <DateFilter
              label="Due on or before"
              value={search.dueTo}
              onChange={(dueTo) => setSearch({ dueTo })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={canChange ? [...shown, actionsColumn] : shown}
                rowKey={(t) => t.id}
                limit={LIMIT}
                empty="No CRM tasks match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
