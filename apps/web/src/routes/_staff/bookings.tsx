import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, MachineJob, ProductionBooking } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { DownloadIcon, ListChecksIcon, PrinterIcon } from "lucide-react";
import { StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter } from "@/components/filters";
import { JobLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { PeriodFilter } from "@/components/period-filter";
import { bookedBy } from "@/components/production/booked-by";
import { StepLine } from "@/components/production/job-step";
import { stepSentence } from "@/components/production/job-step-text";
import {
  bookableText,
  isOverdue,
  machineJobsCsv,
} from "@/components/production/machine-jobs-export";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { downloadCsv } from "@/lib/csv";
import { date, dateTime, qty, text } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { day, searchParams, string } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { machineJobsQuery } from "@/rpc/production";

const bookingsSearch = searchParams({
  machine: string,
  job: string,
  from: day,
  to: day,
  /** A machine's outstanding jobs planned on or before this day (default today). */
  through: day,
});

export const Route = createFileRoute("/_staff/bookings")({
  validateSearch: bookingsSearch,
  component: BookingsPage,
});

/** Why the machine stood and why sheets were scrapped, as the job's page says them. */
const reasonsOf = (b: ProductionBooking) =>
  [
    b.downtimeReasonCode && `Down: ${b.downtimeReasonCode}`,
    b.wasteReasonCode && `Waste: ${b.wasteReasonCode}`,
    b.reasonCode,
  ]
    .filter(Boolean)
    .join(" · ");

const notesOf = (b: ProductionBooking) =>
  b.correctsId ? `Corrects #${b.correctsId}. ${b.notes}` : b.notes;

const columns: ReadonlyArray<Column<ProductionBooking>> = [
  {
    header: "Booked at",
    sort: (b) => b.bookedAt,
    cell: (b) => <span data-whole="">{dateTime(b.bookedAt)}</span>,
  },
  { header: "Job", sort: (b) => b.woNo, cell: (b) => <JobLink woNo={b.woNo} /> },
  { header: "Seq", priority: 3, sort: (b) => b.seq, cell: (b) => b.seq, numeric: true },
  { header: "Machine", sort: (b) => b.machineCode, cell: (b) => b.machineCode },
  { header: "Op", priority: 3, sort: (b) => b.operationCode, cell: (b) => text(b.operationCode) },
  { header: "Good", sort: (b) => b.goodQty, cell: (b) => qty(b.goodQty), numeric: true },
  { header: "Scrap", sort: (b) => b.scrapQty, cell: (b) => qty(b.scrapQty), numeric: true },
  { header: "Setup h", sort: (b) => b.setupHours, cell: (b) => qty(b.setupHours), numeric: true },
  { header: "Run h", sort: (b) => b.runHours, cell: (b) => qty(b.runHours), numeric: true },
  { header: "Down h", sort: (b) => b.downHours, cell: (b) => qty(b.downHours), numeric: true },
  {
    header: "Operator",
    sort: (b) => bookedBy(b),
    cell: (b) => text(bookedBy(b)),
    csv: (b) => bookedBy(b),
  },
  {
    header: "Crew",
    priority: 3,
    sort: (b) => b.crewSize,
    cell: (b) => b.crewSize ?? "—",
    numeric: true,
  },
  {
    header: "Reason",
    priority: 1,
    sort: reasonsOf,
    cell: (b) => <OneLine className="max-w-40">{reasonsOf(b)}</OneLine>,
  },
  {
    header: "Notes",
    priority: 2,
    cell: (b) => <OneLine className="max-w-64">{notesOf(b)}</OneLine>,
    csv: notesOf,
  },
];

const machineJobColumns = (today: string): ReadonlyArray<Column<MachineJob>> => [
  {
    header: "Planned",
    sort: (j) => j.plannedOn,
    cell: (j) => (
      <span
        className={isOverdue(j, today) ? "text-critical-ink font-medium" : undefined}
        title={isOverdue(j, today) ? "Overdue" : undefined}
      >
        {date(j.plannedOn)}
      </span>
    ),
  },
  { header: "Due", sort: (j) => j.jobDueOn, cell: (j) => date(j.jobDueOn) },
  { header: "Job", sort: (j) => j.woNo, cell: (j) => <JobLink woNo={j.woNo} /> },
  { header: "Seq", priority: 3, sort: (j) => j.seq, cell: (j) => j.seq, numeric: true },
  {
    header: "Step",
    cell: (j) => (
      <div data-whole="" className="max-w-40">
        <StepLine step={j.step} title={stepSentence(j.step)} className="text-xs" />
      </div>
    ),
  },
  {
    header: "Customer",
    priority: 1,
    sort: (j) => j.customerName,
    cell: (j) => <OneLine className="max-w-40">{j.customerName}</OneLine>,
  },
  {
    header: "Customer PO",
    sort: (j) => j.customerPo,
    cell: (j) => <OneLine className="max-w-32">{j.customerPo}</OneLine>,
  },
  {
    header: "Customer ref",
    sort: (j) => j.customerRef,
    cell: (j) => <OneLine className="max-w-32">{j.customerRef}</OneLine>,
  },
  {
    header: "Item",
    priority: 2,
    sort: (j) => j.partNo,
    cell: (j) => <OneLine className="max-w-40">{j.partNo}</OneLine>,
  },
  {
    header: "Order qty",
    priority: 2,
    sort: (j) => j.orderQty,
    cell: (j) => qty(j.orderQty),
    numeric: true,
  },
  {
    header: "Planned qty",
    sort: (j) => j.plannedQty,
    cell: (j) => qty(j.plannedQty),
    numeric: true,
  },
  {
    header: "Loaded",
    priority: 2,
    sort: (j) => j.loadedQty,
    cell: (j) => qty(j.loadedQty),
    numeric: true,
  },
  {
    header: "Booked",
    priority: 2,
    sort: (j) => j.bookedQty,
    cell: (j) => qty(j.bookedQty),
    numeric: true,
  },
  {
    header: "Bookable",
    sort: (j) => bookableText(j),
    cell: (j) => (
      <StatusBadge tone={j.bookable ? "success" : "warning"}>{bookableText(j)}</StatusBadge>
    ),
  },
  {
    header: "Labels",
    cell: (j) => (
      <Link
        to="/production/$woNo/labels"
        params={{ woNo: String(j.woNo) }}
        search={{ ahead: true }}
        className="text-primary underline-offset-4 hover:underline"
      >
        Labels
      </Link>
    ),
  },
];

/**
 * Bookings By Machine / Jobs By Machine: what is still to run on one machine, planned on or
 * before a day, arrears included, in plan order. Print opens the list as a sheet and Export
 * CSV saves it (OrderlineBOX's `Print`).
 */
function MachineJobs({
  machineCode,
  through,
  onThroughChange,
}: {
  readonly machineCode: string;
  readonly through: string | undefined;
  readonly onThroughChange: (through: string | undefined) => void;
}) {
  const today = useToday();
  const day = through ?? today;
  const atom = machineJobsQuery(machineCode, day as IsoDate);
  const result = useAtomValue(atom);
  const rows = AsyncResult.isSuccess(result) ? result.value : undefined;
  return (
    <Section
      title={`Outstanding on ${machineCode}`}
      description="Operations planned on or before the day, late ones included, not yet fully booked or ticked complete."
      actions={
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={rows === undefined || rows.length === 0}
            onClick={() => {
              if (rows === undefined) return;
              downloadCsv(
                `machine-jobs-${machineCode}-through-${day}.csv`,
                machineJobsCsv(rows, today),
              );
            }}
          >
            <DownloadIcon />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/bookings/print" search={{ machine: machineCode, through: day }}>
              <PrinterIcon />
              Print
            </Link>
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FilterBar>
          <DateFilter label="Planned through" value={day} onChange={onThroughChange} />
        </FilterBar>
        <QueryView atom={atom}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={machineJobColumns(today)}
              rowKey={(j) => j.operationId}
              empty={`Nothing outstanding on ${machineCode} through ${date(day)}.`}
            />
          )}
        </QueryView>
      </div>
    </Section>
  );
}

/** The biggest number the database keeps a job number in. */
const MAX_JOB_NO = 2_147_483_647;

function BookingsPage() {
  const { canCall } = useAccess();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const job = Number((search.job ?? "").replaceAll(",", ""));
  /** What the filters can't be, in words: no list then, rather than every booking. */
  const unreadable =
    search.job && !(Number.isInteger(job) && job > 0 && job <= MAX_JOB_NO)
      ? `“${search.job}” is not a job number.`
      : search.machine && !/^[A-Z0-9]{1,6}$/.test(search.machine)
        ? `No machine has the code “${search.machine}”.`
        : null;
  const list = pagedQuery(
    "pageBookings",
    {
      ...(search.machine && !unreadable ? { machineCode: search.machine } : {}),
      ...(search.job && !unreadable ? { woNo: job } : {}),
      ...(search.from ? { from: search.from as IsoDate } : {}),
      ...(search.to ? { to: search.to as IsoDate } : {}),
    },
    { rowKey: (b) => b.id },
  );

  return (
    <Page
      title="Production bookings"
      description="Good, scrap and time booked against job operations; pick a machine for its outstanding jobs."
      actions={
        canCall("bookProductionBatch") ? (
          <Button variant="outline" size="sm" asChild>
            <Link to="/bookings/batch">
              <ListChecksIcon />
              Batch bookings
            </Link>
          </Button>
        ) : undefined
      }
    >
      {search.machine && /^[A-Z0-9]{1,6}$/.test(search.machine) && (
        <MachineJobs
          machineCode={search.machine}
          through={search.through}
          onThroughChange={(through) => setSearch({ through })}
        />
      )}
      <Section title="Bookings">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Machine"
              className="grid w-28 gap-1.5"
              value={search.machine ?? ""}
              onChange={(v) => setSearch({ machine: v.trim().toUpperCase() || undefined })}
            />
            <SearchFilter
              label="Job no."
              className="grid w-32 gap-1.5"
              value={search.job ?? ""}
              onChange={(v) => setSearch({ job: v.trim() || undefined })}
            />
            <DateFilter label="From" value={search.from} onChange={(from) => setSearch({ from })} />
            <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
            <PeriodFilter
              from={search.from}
              to={search.to}
              onChange={setSearch}
              onClear={() => setSearch({ from: undefined, to: undefined })}
            />
          </FilterBar>
          {unreadable ? (
            <p role="status" className="text-muted-foreground text-sm">
              {unreadable}
            </p>
          ) : (
            <PagedView query={list} noun="bookings">
              {(rows) => (
                <DataTable
                  rows={rows}
                  exportAs="bookings"
                  columns={columns}
                  rowKey={(b) => b.id}
                  empty="No bookings match."
                />
              )}
            </PagedView>
          )}
        </div>
      </Section>
    </Page>
  );
}
