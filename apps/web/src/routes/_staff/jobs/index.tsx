import { type IsoDate, WorksOrderStatus, type WorksOrderSummary } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import {
  CheckboxFilter,
  DateFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "@/components/filters";
import { CustomerLink, JobLink, OrderLink, SpecLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, dateTime, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const JobsSearch = Schema.Struct({
  status: Schema.optional(WorksOrderStatus),
  /** Outstanding only is the default; `all: true` lifts it. */
  all: Schema.optional(Schema.Boolean),
  customer: Schema.optional(Schema.String),
  machine: Schema.optional(Schema.String),
  sheetsToPrint: Schema.optional(Schema.Boolean),
  dueFrom: Schema.optional(Schema.String),
  dueTo: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/jobs/")({
  validateSearch: Schema.toStandardSchemaV1(JobsSearch),
  component: JobsPage,
});

const columns: ReadonlyArray<Column<WorksOrderSummary>> = [
  { header: "Job", cell: (j) => <JobLink woNo={j.woNo} /> },
  {
    header: "Order / line",
    cell: (j) =>
      j.orderNo == null ? (
        "Stock"
      ) : (
        <OrderLink orderNo={j.orderNo}>
          {j.orderNo}/{j.lineNo}
        </OrderLink>
      ),
  },
  {
    header: "Customer",
    cell: (j) => (j.customerCode ? <CustomerLink code={j.customerCode} /> : "—"),
  },
  { header: "Part", cell: (j) => <span className="font-mono text-xs">{j.partNo}</span> },
  {
    header: "Spec",
    cell: (j) => (j.specNo ? <SpecLink specNo={j.specNo} versionNo={j.versionNo} /> : "—"),
  },
  { header: "Description", cell: (j) => text(j.description), className: "max-w-xs truncate" },
  { header: "Qty", cell: (j) => qty(j.quantity), numeric: true },
  { header: "Booked to stock", cell: (j) => qty(j.bookedToStockQty), numeric: true },
  { header: "Due", cell: (j) => date(j.dueOn) },
  { header: "Planned", cell: (j) => date(j.plannedOn) },
  { header: "Next machine", cell: (j) => text(j.nextMachineCode) },
  {
    header: "Sheet printed",
    cell: (j) => (j.jobSheetPrintedAt ? dateTime(j.jobSheetPrintedAt) : "No"),
  },
  { header: "Status", cell: (j) => <StatusBadge status={j.status} /> },
];

function JobsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listWorksOrders", {
    ...(search.status ? { status: search.status } : {}),
    ...(search.all || search.status ? {} : { outstandingOnly: true }),
    ...(search.customer ? { customerCode: search.customer } : {}),
    ...(search.machine ? { machineCode: search.machine } : {}),
    ...(search.sheetsToPrint ? { jobSheetPrinted: false } : {}),
    ...(search.dueFrom ? { dueFrom: search.dueFrom as IsoDate } : {}),
    ...(search.dueTo ? { dueTo: search.dueTo as IsoDate } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Works orders"
      description="Job status, outstanding job sheets and jobs by machine (PCKt024, PCKe002, PCKt036)."
    >
      <Section title="Jobs">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Status"
              value={search.status}
              options={WorksOrderStatus.literals}
              onChange={(status) => setSearch({ status })}
            />
            <SearchFilter
              label="Customer code"
              className="grid w-36 gap-1.5"
              value={search.customer ?? ""}
              onChange={(v) => setSearch({ customer: v.trim().toUpperCase() || undefined })}
            />
            <SearchFilter
              label="Machine"
              className="grid w-28 gap-1.5"
              value={search.machine ?? ""}
              onChange={(v) => setSearch({ machine: v.trim().toUpperCase() || undefined })}
            />
            <DateFilter
              label="Due from"
              value={search.dueFrom}
              onChange={(dueFrom) => setSearch({ dueFrom })}
            />
            <DateFilter
              label="Due to"
              value={search.dueTo}
              onChange={(dueTo) => setSearch({ dueTo })}
            />
            <CheckboxFilter
              label="Outstanding only"
              checked={!search.all}
              onChange={(checked) => setSearch({ all: checked ? undefined : true })}
            />
            <CheckboxFilter
              label="Outstanding job sheets"
              checked={search.sheetsToPrint ?? false}
              onChange={(checked) => setSearch({ sheetsToPrint: checked || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(j) => j.woNo}
                limit={LIMIT}
                empty="No works orders match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
