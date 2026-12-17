import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, ListWorksOrdersInput, WorksOrderCounts } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlarmClockIcon,
  CalendarRangeIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  CogIcon,
  FileWarningIcon,
  PackageCheckIcon,
  PrinterIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { EmptyMessage, Panel, StatCard } from "@/components/app/page";
import { PageFigures } from "@/components/app/page-figures";
import { DataTableSkeleton } from "@/components/data-table/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays, formatInteger, todayIso } from "@/lib/format";
import { worksOrderCountsQuery, worksOrdersQuery } from "@/rpc/production";
import { MAX_JOB_SHEETS } from "./job-sheet-search";
import { JobsTable } from "./jobs-table";

/** Which jobs the Production list shows. */
export const jobListViews = [
  "outstanding",
  "to-print",
  "to-stock",
  "late",
  "open",
  "in_progress",
  "complete",
  "cancelled",
  "all",
] as const;
export type JobListView = (typeof jobListViews)[number];

const viewLabel: Record<JobListView, string> = {
  outstanding: "Outstanding",
  "to-print": "Job sheets to print",
  "to-stock": "To book to stock",
  late: "Late",
  open: "Open",
  in_progress: "In progress",
  complete: "Complete",
  cancelled: "Cancelled",
  all: "All jobs",
};

/** Jobs on one page of the list. */
export const JOB_PAGE_SIZE = 50;

/** What the server is asked for a view; finished jobs come newest first. */
const viewFilter = (view: JobListView, today: string): ListWorksOrdersInput => {
  switch (view) {
    case "outstanding":
      return { outstandingOnly: true };
    case "to-print":
      return { outstandingOnly: true, jobSheetPrinted: false };
    case "to-stock":
      return { toBookToStock: true };
    case "late":
      return { outstandingOnly: true, dueTo: addDays(today, -1) as IsoDate };
    case "open":
    case "in_progress":
      return { status: view };
    case "complete":
    case "cancelled":
      return { status: view, newestFirst: true };
    case "all":
      return { newestFirst: true };
  }
};

export interface JobListState {
  readonly view: JobListView;
  readonly search: string;
  /** From 0. */
  readonly page: number;
}

/**
 * The Production list: figures over every job, then one page of jobs that the server
 * searches, filters and pages. Outstanding jobs, earliest due first, unless the view says.
 */
export function JobsView({
  state,
  onChange,
}: {
  readonly state: JobListState;
  readonly onChange: (next: JobListState) => void;
}) {
  const today = todayIso();
  return (
    <div className="flex flex-col gap-6">
      <PageFigures page="/production">
        <JobStats today={today} />
      </PageFigures>
      <Panel contentClassName="space-y-4">
        <JobListToolbar state={state} onChange={onChange} />
        <JobPage state={state} today={today} onChange={onChange} />
      </Panel>
    </div>
  );
}

function JobListToolbar({
  state,
  onChange,
}: {
  readonly state: JobListState;
  readonly onChange: (next: JobListState) => void;
}) {
  // The URL follows the box after a pause, so each key press is not a request.
  const [text, setText] = useState(state.search);
  useEffect(() => setText(state.search), [state.search]);
  useEffect(() => {
    if (text.trim() === state.search) return;
    const timer = setTimeout(() => onChange({ ...state, search: text.trim(), page: 0 }), 300);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-72">
        <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search jobs, orders, customers, parts…"
          aria-label="Search"
          className="h-8 pl-8"
        />
      </div>
      <Select
        value={state.view}
        onValueChange={(view) => onChange({ ...state, view: view as JobListView, page: 0 })}
      >
        <SelectTrigger size="sm" className="h-8 w-48" aria-label="Show">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {jobListViews.map((view) => (
            <SelectItem key={view} value={view}>
              {viewLabel[view]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function JobPage({
  state,
  today,
  onChange,
}: {
  readonly state: JobListState;
  readonly today: string;
  readonly onChange: (next: JobListState) => void;
}) {
  // Jobs picked for one print run, kept while paging through the list.
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  // One row more than a page says whether there is a next page.
  const result = useAtomValue(
    worksOrdersQuery({
      ...viewFilter(state.view, today),
      ...(state.search ? { search: state.search } : {}),
      limit: JOB_PAGE_SIZE + 1,
      offset: state.page * JOB_PAGE_SIZE,
    }),
  );
  return AsyncResult.builder(result)
    .onInitial(() => <DataTableSkeleton columns={7} />)
    .onFailure(() => (
      <EmptyMessage
        icon={TriangleAlertIcon}
        title="Couldn't load jobs"
        description="The server didn't answer. Reload the page to try again."
      />
    ))
    .onSuccess((rows) => {
      const shown = rows.slice(0, JOB_PAGE_SIZE);
      const first = state.page * JOB_PAGE_SIZE;
      const hasNext = rows.length > JOB_PAGE_SIZE;
      return (
        <>
          {state.view === "late" && (
            <p className="text-sm">
              Showing jobs past their due date only.{" "}
              <button
                type="button"
                className="text-brand font-medium hover:underline"
                onClick={() => onChange({ ...state, view: "outstanding", page: 0 })}
              >
                Show every job
              </button>
            </p>
          )}
          {state.view === "to-stock" && shown.length > 0 && (
            <p className="text-muted-foreground text-sm">
              Jobs with goods made but not booked to stock, and finished jobs with nothing in stock.
              Open one to book its stock.
            </p>
          )}
          {state.view === "to-print" && shown.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-muted-foreground text-sm">
                Outstanding jobs whose job sheet is not printed, due first. Pick the ones to print
                (up to {MAX_JOB_SHEETS} at a time).
              </p>
              <div className="flex items-center gap-2">
                {picked.size > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>
                    Clear
                  </Button>
                )}
                {picked.size > 0 ? (
                  <Button size="sm" asChild>
                    <Link to="/production/print" search={{ wos: [...picked].join(",") }}>
                      <PrinterIcon />
                      Print {picked.size} picked
                    </Link>
                  </Button>
                ) : (
                  <Button size="sm" disabled>
                    <PrinterIcon />
                    Print picked
                  </Button>
                )}
              </div>
            </div>
          )}
          <JobsTable
            rows={shown}
            emptyTitle={state.search ? "No jobs match" : `No jobs: ${viewLabel[state.view]}`}
            {...(state.view === "to-print"
              ? { picking: { picked, onChange: setPicked, max: MAX_JOB_SHEETS } }
              : {})}
          />
          <nav
            aria-label="Pages"
            className="text-muted-foreground flex flex-wrap items-center justify-between gap-3 text-sm"
          >
            <span className="tabular">
              {shown.length === 0
                ? "No jobs"
                : `Jobs ${formatInteger(first + 1)}–${formatInteger(first + shown.length)}`}
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                disabled={state.page === 0}
                onClick={() => onChange({ ...state, page: state.page - 1 })}
              >
                <ChevronLeftIcon />
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!hasNext}
                onClick={() => onChange({ ...state, page: state.page + 1 })}
              >
                Next
                <ChevronRightIcon />
              </Button>
            </div>
          </nav>
        </>
      );
    })
    .render();
}

function JobStats({ today }: { readonly today: string }) {
  const counts = useAtomValue(worksOrderCountsQuery(today));
  // The most urgent job sheets still to print, for one print run.
  const toPrint = useAtomValue(
    worksOrdersQuery({ outstandingOnly: true, jobSheetPrinted: false, limit: MAX_JOB_SHEETS }),
  );
  return AsyncResult.builder(counts)
    .onInitial(() => <StatsSkeleton />)
    .onFailure(() => null)
    .onSuccess((c) => (
      <Stats
        counts={c}
        toPrint={AsyncResult.isSuccess(toPrint) ? toPrint.value.map((r) => r.woNo) : []}
      />
    ))
    .render();
}

function Stats({
  counts,
  toPrint,
}: {
  readonly counts: WorksOrderCounts;
  readonly toPrint: ReadonlyArray<number>;
}) {
  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
      <StatCard
        label="In progress"
        icon={CogIcon}
        value={formatInteger(counts.inProgress)}
        footer={<span>jobs with work booked</span>}
      />
      <StatCard
        label="Open"
        icon={CircleDashedIcon}
        value={formatInteger(counts.open)}
        footer={<span>not started yet</span>}
      />
      <StatCard
        label="Due this week"
        icon={CalendarRangeIcon}
        value={formatInteger(counts.dueThisWeek)}
        footer={<span>next 7 days</span>}
      />
      <StatCard
        label="Late"
        icon={AlarmClockIcon}
        value={
          <span className={counts.late > 0 ? "text-critical-ink" : undefined}>
            {formatInteger(counts.late)}
          </span>
        }
        footer={
          counts.late > 0 ? (
            <Link
              to="/production"
              search={{ list: "late" }}
              className="text-brand font-medium hover:underline"
            >
              past their due date
            </Link>
          ) : (
            <span>nothing overdue</span>
          )
        }
      />
      <StatCard
        label="To book to stock"
        icon={PackageCheckIcon}
        value={
          <span className={counts.toBookToStock > 0 ? "text-warning-ink" : undefined}>
            {formatInteger(counts.toBookToStock)}
          </span>
        }
        footer={
          counts.toBookToStock > 0 ? (
            <Link
              to="/production"
              search={{ list: "to-stock" }}
              className="text-brand font-medium hover:underline"
            >
              made, not in stock
            </Link>
          ) : (
            <span>nothing waiting</span>
          )
        }
      />
      <StatCard
        label="Job sheets to print"
        icon={FileWarningIcon}
        value={formatInteger(counts.sheetsToPrint)}
        footer={
          toPrint.length > 0 ? (
            <span className="inline-flex flex-wrap items-center gap-x-2">
              <Link
                to="/production/print"
                search={{ wos: toPrint.join(",") }}
                className="text-brand inline-flex items-center gap-1 font-medium hover:underline"
              >
                <PrinterIcon className="size-3.5" />
                Print {toPrint.length === counts.sheetsToPrint ? "all" : `first ${toPrint.length}`}
              </Link>
              <Link
                to="/production"
                search={{ list: "to-print" }}
                className="text-brand font-medium hover:underline"
              >
                or pick
              </Link>
            </span>
          ) : (
            <span>outstanding jobs</span>
          )
        }
      />
    </div>
  );
}

function StatsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-[108px] rounded-xl" />
      ))}
    </div>
  );
}

export function JobsSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <PageFigures page="/production">
        <StatsSkeleton />
      </PageFigures>
      <Panel>
        <DataTableSkeleton columns={7} />
      </Panel>
    </div>
  );
}
