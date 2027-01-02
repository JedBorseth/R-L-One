import { useAtomValue } from "@effect/atom-react";
import type { IsoDate } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlarmClockIcon,
  CalendarRangeIcon,
  CircleDashedIcon,
  CogIcon,
  FileWarningIcon,
  type LucideIcon,
  PackageCheckIcon,
  PrinterIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { EmptyMessage, Panel, StatCard } from "@/components/app/page";
import { PageFigures } from "@/components/app/page-figures";
import { Choice } from "@/components/choice";
import { DataTableSkeleton } from "@/components/data-table/data-table";
import { ExportRowsButton } from "@/components/data-table/export-csv-button";
import { ListHead } from "@/components/data-table/frozen";
import { DataTableLoadMore } from "@/components/data-table/infinite";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  FollowFilterControls,
  type FollowSearch,
  followPayload,
  isFollowing,
} from "@/components/watching/follow-filters";
import { describeCause } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { useToday } from "@/lib/today";
import { jobListPaging, worksOrderCountsQuery, worksOrdersQuery } from "@/rpc/production";
import { BoardStatusProvider } from "./board-status";
import { CurrentMachineSelect } from "./current-machine";
import { MAX_JOB_SHEETS } from "./job-sheet-search";
import { JobsTable } from "./jobs-table";

type Asked = PagedPayload<"pageWorksOrders">;

/** Which jobs the Production list shows, in order, and what the server is asked for each; finished jobs come newest first. */
const views = {
  outstanding: ["Outstanding", { outstandingOnly: true }],
  "to-print": ["Job sheets to print", { outstandingOnly: true, jobSheetPrinted: false }],
  "to-stock": ["To book to stock", { toBookToStock: true }],
  late: ["Late", (today: string) => ({ outstandingOnly: true, lateOn: today as IsoDate })],
  open: ["Open", { status: "open" }],
  in_progress: ["In progress", { status: "in_progress" }],
  complete: ["Complete", { status: "complete", newestFirst: true }],
  cancelled: ["Cancelled", { status: "cancelled", newestFirst: true }],
  all: ["All jobs", { newestFirst: true }],
} satisfies Record<string, readonly [label: string, Asked | ((today: string) => Asked)]>;
export type JobListView = keyof typeof views;
const jobListViews = Object.keys(views) as ReadonlyArray<JobListView>;

const viewFilter = (view: JobListView, today: string): Asked => {
  const asked = views[view][1];
  return typeof asked === "function" ? asked(today) : asked;
};

export interface JobListState {
  readonly view: JobListView;
  readonly search: string;
  /** Only jobs whose current machine is this one ("outwork": at a supplier). */
  readonly machine?: string | undefined;
  readonly follow: FollowSearch;
}

/**
 * The Production list: figures over every job, then the jobs, which the server
 * searches and filters and sends as the user scrolls. Outstanding jobs, earliest due first, unless the view says.
 */
export function JobsView({
  state,
  onChange,
}: {
  readonly state: JobListState;
  readonly onChange: (next: JobListState) => void;
}) {
  const today = useToday();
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
    const timer = setTimeout(() => onChange({ ...state, search: text.trim() }), 300);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <ListHead className="flex flex-wrap items-center gap-2">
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
      <Choice
        value={state.view}
        onChange={(view) => onChange({ ...state, view })}
        options={jobListViews.map((view) => [view, views[view][0]])}
        size="sm"
        className="h-8 w-48"
        aria-label="Show"
      />
      <CurrentMachineSelect
        value={state.machine}
        onChange={(machine) => onChange({ ...state, machine })}
      />
      <FollowFilterControls
        search={state.follow}
        onChange={(patch) => onChange({ ...state, follow: { ...state.follow, ...patch } })}
      />
    </ListHead>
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
  // Jobs picked for one print run, kept while scrolling and searching the list.
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const payload = useMemo(
    () => ({
      ...viewFilter(state.view, today),
      ...(state.search ? { search: state.search } : {}),
      ...(state.machine ? { currentMachineCode: state.machine } : {}),
      ...followPayload({ rep: state.follow.rep, starred: state.follow.starred }),
    }),
    [state.view, state.search, state.machine, state.follow.rep, state.follow.starred, today],
  );
  const list = useInfiniteList("pageWorksOrders", payload, jobListPaging);
  return AsyncResult.builder(list.result)
    .onInitial(() => <DataTableSkeleton columns={7} />)
    .onFailure((cause) => (
      <EmptyMessage
        icon={TriangleAlertIcon}
        title="Couldn't load jobs"
        description={describeCause(cause)}
      />
    ))
    .onSuccess(({ rows: shown }) => (
      <>
        {state.view === "late" && (
          <p className="text-sm">
            Showing jobs past their due date only.{" "}
            <button
              type="button"
              className="text-brand font-medium hover:underline"
              onClick={() => onChange({ ...state, view: "outstanding" })}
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
              Outstanding jobs whose job sheet is not printed, due first. Pick the ones to print (up
              to {MAX_JOB_SHEETS} at a time).
            </p>
            <div className="flex items-center gap-2">
              {picked.size > 0 ? (
                <>
                  <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>
                    Clear
                  </Button>
                  <Button size="sm" asChild>
                    <Link to="/production/print" search={{ wos: [...picked].join(",") }}>
                      <PrinterIcon />
                      Print {picked.size} picked
                    </Link>
                  </Button>
                </>
              ) : (
                <Button size="sm" disabled>
                  <PrinterIcon />
                  Print picked
                </Button>
              )}
            </div>
          </div>
        )}
        {shown.length > 0 && (
          <div className="flex justify-end">
            <ExportRowsButton
              rows={shown}
              columns={async () =>
                (await import("@/components/exports/list-columns")).jobCsvColumns
              }
              filename="jobs"
              fetchAll={list.fetchAll}
            />
          </div>
        )}
        {/* The dies, plates and inks jobs wait for have a column of their own. */}
        <BoardStatusProvider>
          <JobsTable
            rows={shown}
            list={list}
            emptyTitle={
              state.search || state.machine || isFollowing(state.follow)
                ? "No jobs match"
                : `No jobs: ${views[state.view][0]}`
            }
            picking={
              state.view === "to-print"
                ? { picked, onChange: setPicked, max: MAX_JOB_SHEETS }
                : undefined
            }
          />
        </BoardStatusProvider>
        <DataTableLoadMore list={list} noun="jobs" />
      </>
    ))
    .render();
}

/** One of the lists a figure counts, in the line under it. */
const ListLink = ({
  list,
  children,
}: {
  readonly list: JobListView;
  readonly children: ReactNode;
}) => (
  <Link to="/production" search={{ list }} className="text-brand font-medium hover:underline">
    {children}
  </Link>
);

const statsGrid = "grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6";

function JobStats({ today }: { readonly today: string }) {
  const counts = useAtomValue(worksOrderCountsQuery(today));
  // The most urgent job sheets still to print, for one print run.
  const sheets = useAtomValue(
    worksOrdersQuery({ outstandingOnly: true, jobSheetPrinted: false, limit: MAX_JOB_SHEETS }),
  );
  if (AsyncResult.isInitial(counts)) return <StatsSkeleton />;
  if (AsyncResult.isFailure(counts)) return null;
  const c = counts.value;
  const toPrint = AsyncResult.isSuccess(sheets) ? sheets.value.map((r) => r.woNo) : [];
  const flagged = (n: number, ink: string) => (
    <span className={n > 0 ? ink : undefined}>{formatInteger(n)}</span>
  );
  const stats: ReadonlyArray<[string, LucideIcon, ReactNode, ReactNode]> = [
    ["In progress", CogIcon, formatInteger(c.inProgress), <span>jobs with work booked</span>],
    ["Open", CircleDashedIcon, formatInteger(c.open), <span>not started yet</span>],
    ["Due this week", CalendarRangeIcon, formatInteger(c.dueThisWeek), <span>next 7 days</span>],
    [
      "Late",
      AlarmClockIcon,
      flagged(c.late, "text-critical-ink"),
      c.late > 0 ? (
        <ListLink list="late">past their due date</ListLink>
      ) : (
        <span>nothing overdue</span>
      ),
    ],
    [
      "To book to stock",
      PackageCheckIcon,
      flagged(c.toBookToStock, "text-warning-ink"),
      c.toBookToStock > 0 ? (
        <ListLink list="to-stock">made, not in stock</ListLink>
      ) : (
        <span>nothing waiting</span>
      ),
    ],
    [
      "Job sheets to print",
      FileWarningIcon,
      formatInteger(c.sheetsToPrint),
      toPrint.length > 0 ? (
        <span className="inline-flex flex-wrap items-center gap-x-2">
          <Link
            to="/production/print"
            search={{ wos: toPrint.join(",") }}
            className="text-brand inline-flex items-center gap-1 font-medium hover:underline"
          >
            <PrinterIcon className="size-3.5" />
            Print {toPrint.length === c.sheetsToPrint ? "all" : `first ${toPrint.length}`}
          </Link>
          <ListLink list="to-print">or pick</ListLink>
        </span>
      ) : (
        <span>outstanding jobs</span>
      ),
    ],
  ];
  return (
    <div className={statsGrid}>
      {stats.map(([label, icon, value, footer]) => (
        <StatCard key={label} label={label} icon={icon} value={value} footer={footer} />
      ))}
    </div>
  );
}

function StatsSkeleton() {
  return (
    <div className={statsGrid}>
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
