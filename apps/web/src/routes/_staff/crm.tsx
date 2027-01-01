import { type CrmTask, CrmTaskStatus, type IsoDate, type SpecSummary } from "@rl-one/domain";
import { crmTaskStatuses, itemNumber } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { RowRecordButtons } from "@/components/app/record-sheet";
import { useCommentCounts } from "@/components/comments/comments-button";
import { CrmTaskActions, NewCrmTaskButton } from "@/components/crm/crm-task-dialogs";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SelectFilter, StaffFilter } from "@/components/filters";
import { CustomerLink, QuoteLink, SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { WhoseToggle } from "@/components/whose-toggle";
import { useAccess } from "@/lib/access";
import { cents } from "@/lib/csv";
import { date, formatDate, money } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { day, literal, number, searchParams, string } from "@/lib/search-params";
import { crmTasksKey } from "@/rpc/customers";
import { unapprovedSpecsCreatedByQuery } from "@/rpc/specs";

const crmSearch = searchParams({
  status: literal(crmTaskStatuses),
  /** Whose tasks, by staff email; omitted, the viewer's own unless `whose` says everyone. */
  assignedTo: string,
  whose: literal(["everyone"]),
  dueTo: day,
  /** Only this task, whatever its status: what a notification about a comment on it opens. */
  task: number,
});

export const Route = createFileRoute("/_staff/crm")({
  validateSearch: crmSearch,
  component: CrmPage,
});

const columns: ReadonlyArray<Column<CrmTask>> = [
  { header: "Due", cell: (t) => date(t.dueOn), sort: (t) => t.dueOn },
  {
    header: "Customer",
    cell: (t) => (
      <OneLine className="max-w-40" text={`${t.customerName} (${t.customerCode})`}>
        <CustomerLink code={t.customerCode}>{t.customerName}</CustomerLink>
      </OneLine>
    ),
    sort: (t) => t.customerName,
    csv: [
      { header: "Customer code", value: (t) => t.customerCode },
      { header: "Customer", value: (t) => t.customerName },
    ],
  },
  {
    // One column for both: a task is about a quote or an item, and hardly ever about the two.
    header: "Quote / item",
    cell: (t) =>
      t.quoteNo || t.specNo ? (
        <span className="inline-flex gap-1.5">
          {t.quoteNo && <QuoteLink quoteNo={t.quoteNo}>{t.quoteReference ?? t.quoteNo}</QuoteLink>}
          {t.specNo && <SpecLink specNo={t.specNo} />}
        </span>
      ) : (
        "—"
      ),
    sort: (t) => (t.quoteNo ? (t.quoteReference ?? String(t.quoteNo)) : (t.specNo ?? null)),
    csv: [
      { header: "Item", value: (t) => t.specNo },
      { header: "Quote", value: (t) => (t.quoteNo ? (t.quoteReference ?? t.quoteNo) : null) },
    ],
  },
  {
    header: "Task",
    cell: (t) => <OneLine className="max-w-36">{t.taskType}</OneLine>,
    sort: (t) => t.taskType,
    csv: (t) => t.taskType,
  },
  {
    header: "Assigned to",
    priority: 1,
    cell: (t) => <OneLine className="max-w-48">{t.assignedTo}</OneLine>,
    sort: (t) => t.assignedTo,
  },
  {
    header: "Notes",
    cell: (t) => <OneLine fill>{t.notes}</OneLine>,
    className: fillColumn,
    csv: (t) => t.notes,
  },
  {
    header: "Rating",
    cell: (t) => (t.ratingPct == null ? "—" : `${t.ratingPct}%`),
    numeric: true,
    sort: (t) => t.ratingPct,
  },
  {
    header: "Potential / yr",
    priority: 2,
    cell: (t) => money(t.potentialValue),
    numeric: true,
    sort: (t) => t.potentialValue,
    csv: (t) => cents(t.potentialValue),
  },
  {
    header: "Status",
    cell: (t) => <StatusBadge status={t.completedAt ? "completed" : "open"} />,
    sort: (t) => (t.completedAt ? "completed" : "open"),
    csv: (t) => (t.completedAt ? "Completed" : "Open"),
  },
];

/** When a completed task was done and how it went, on a list that has any. */
const completedColumns: ReadonlyArray<Column<CrmTask>> = [
  {
    header: "Completed",
    priority: 1,
    cell: (t) => (t.completedAt ? formatDate(t.completedAt) : "—"),
    sort: (t) => t.completedAt,
  },
  {
    header: "Outcome",
    priority: 1,
    cell: (t) => <OneLine className="max-w-56">{t.completionNote}</OneLine>,
    csv: (t) => t.completionNote,
  },
];

const specColumns: ReadonlyArray<Column<SpecSummary>> = [
  {
    header: "Item",
    cell: (s) => <SpecLink specNo={s.specNo} versionNo={s.versionNo} />,
    sort: (s) => itemNumber(s.specNo, s.versionNo),
  },
  {
    header: "Customer",
    cell: (s) => (
      <OneLine className="max-w-56" text={`${s.customerName} (${s.customerCode})`}>
        <CustomerLink code={s.customerCode}>{s.customerName}</CustomerLink>
      </OneLine>
    ),
    sort: (s) => s.customerName,
    csv: [
      { header: "Customer code", value: (s) => s.customerCode },
      { header: "Customer", value: (s) => s.customerName },
    ],
  },
  {
    header: "Description",
    cell: (s) => <OneLine fill>{s.description || s.customerRef}</OneLine>,
    className: fillColumn,
    sort: (s) => s.description || s.customerRef,
  },
  {
    header: "Created",
    cell: (s) => formatDate(s.createdAt),
    sort: (s) => s.createdAt,
  },
  {
    header: "Potential / yr",
    cell: (s) => money(s.potentialValue),
    numeric: true,
    sort: (s) => s.potentialValue,
    csv: (s) => cents(s.potentialValue),
  },
];

/**
 * "My unapproved specs" (OrderlineBOX's My CRM): the unapproved items the person whose tasks
 * are shown created, so they can chase them to approval.
 */
function UnapprovedSpecs({ email, showMoney }: { email: string; showMoney: boolean }) {
  return (
    <Section
      title="Unapproved items"
      description={`Items ${email} created that are waiting for approval.`}
    >
      <PagedView query={unapprovedSpecsCreatedByQuery(email)} noun="items">
        {(rows) => (
          <DataTable
            rows={rows}
            exportAs="unapproved-items"
            columns={
              showMoney ? specColumns : specColumns.filter((c) => c.header !== "Potential / yr")
            }
            rowKey={(s) => s.specNo}
            empty="No unapproved items."
          />
        )}
      </PagedView>
    </Section>
  );
}

/** The tasks, each with its comments, files and history, and Edit and Complete for who may. */
function TaskTable({
  rows,
  columns,
  empty,
}: {
  readonly rows: ReadonlyArray<CrmTask>;
  readonly columns: ReadonlyArray<Column<CrmTask>>;
  readonly empty: string;
}) {
  const comments = useCommentCounts(
    "crmTask",
    rows.map((t) => String(t.id)),
  );
  const actionsColumn: Column<CrmTask> = {
    header: <span className="sr-only">Actions</span>,
    cell: (t) => (
      <span className="inline-flex items-center">
        <RowRecordButtons
          kind="crmTask"
          recordKey={t.id}
          title={`CRM task for ${t.customerName}`}
          comments={comments(t.id)}
          anchor={`crm-task-${t.id}-`}
        />
        <CrmTaskActions task={t} />
      </span>
    ),
    className: "w-0 text-right",
  };
  return (
    <DataTable
      rows={rows}
      exportAs="crm-tasks"
      columns={[...columns, actionsColumn]}
      rowKey={(t) => t.id}
      empty={empty}
    />
  );
}

function CrmPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { can, canCall, user } = useAccess();
  // The potential value a year is a selling value: blank from the server without `prices.view`.
  const shown = columns.filter((c) => c.header !== "Potential / yr" || can("prices.view"));
  const listed = [
    ...shown,
    ...(search.status === "completed" || search.status === "all" ? completedColumns : []),
  ];
  // The unapproved items sit under the tasks, for staff who may see items.
  const seeItems = canCall("pageSpecs");
  const setSearch = (patch: Partial<typeof search>) =>
    // Changing a filter goes back to the list from the one task a link opened.
    navigate({ search: (prev) => ({ ...prev, task: undefined, ...patch }), replace: true });

  const me = user.email.toLowerCase();
  const assignedTo = search.assignedTo ?? (search.whose === "everyone" ? undefined : me);
  const whose =
    assignedTo === undefined ? "everyone" : assignedTo.toLowerCase() === me ? "mine" : null;
  const showTasksOf = (email: string | undefined) =>
    setSearch({
      assignedTo: email?.toLowerCase() === me ? undefined : email,
      whose: email === undefined ? "everyone" : undefined,
    });

  const list = pagedQuery(
    "pageCrmTasks",
    search.task === undefined
      ? {
          status: search.status ?? "open",
          ...(assignedTo ? { assignedTo } : {}),
          ...(search.dueTo ? { dueOnOrBefore: search.dueTo as IsoDate } : {}),
        }
      : { id: search.task },
    { reactivityKeys: [crmTasksKey], rowKey: (t) => t.id },
  );

  return (
    <Page
      title="CRM tasks"
      description="Follow-ups on accounts and items, most urgent first."
      actions={canCall("createCrmTask") ? <NewCrmTaskButton /> : undefined}
    >
      <Section
        title="Tasks"
        actions={
          <WhoseToggle
            label="Whose tasks"
            whose={whose}
            onChange={(v) => showTasksOf(v === "mine" ? me : undefined)}
          />
        }
      >
        <div className="space-y-4">
          {search.task !== undefined && (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              Showing one task.
              <Button variant="outline" size="sm" onClick={() => setSearch({})}>
                Show the list
              </Button>
            </p>
          )}
          <FilterBar>
            <SelectFilter
              label="Status"
              value={search.status === "all" ? undefined : (search.status ?? "open")}
              options={CrmTaskStatus.literals.filter((s) => s !== "all")}
              allLabel="All"
              onChange={(status) => setSearch({ status: status ?? "all" })}
            />
            <StaffFilter label="Assigned to" value={assignedTo} onChange={showTasksOf} />
            <DateFilter
              label="Due on or before"
              value={search.dueTo}
              onChange={(dueTo) => setSearch({ dueTo })}
            />
          </FilterBar>
          <PagedView query={list} noun="tasks" auto={!seeItems}>
            {(rows) => (
              <TaskTable
                rows={rows}
                columns={listed}
                empty={
                  whose === "mine" && search.task === undefined
                    ? "No CRM tasks match. Only yours are listed: Everyone shows the rest."
                    : "No CRM tasks match."
                }
              />
            )}
          </PagedView>
        </div>
      </Section>
      {seeItems && <UnapprovedSpecs email={assignedTo ?? me} showMoney={can("prices.view")} />}
    </Page>
  );
}
