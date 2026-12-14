import { useAtomValue } from "@effect/atom-react";
import type { WorksOrderSummary } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlarmClockIcon,
  CalendarRangeIcon,
  CircleDashedIcon,
  CogIcon,
  FileWarningIcon,
  PrinterIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useMemo } from "react";
import { EmptyMessage, Panel, StatCard } from "@/components/app/page";
import { DataTableSkeleton } from "@/components/data-table/data-table";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays, formatInteger, todayIso } from "@/lib/format";
import { worksOrdersAtom } from "@/rpc/production";
import { MAX_JOB_SHEETS } from "./job-sheet-search";
import { JobsTable } from "./jobs-table";
import { isOutstanding } from "./status";

/** The jobs list with its figures; `late` lists only outstanding jobs past their due date. */
export function JobsView({ late = false }: { readonly late?: boolean }) {
  const result = useAtomValue(worksOrdersAtom);
  return AsyncResult.builder(result)
    .onInitial(() => <JobsSkeleton />)
    .onFailure(() => (
      <Panel>
        <EmptyMessage
          icon={TriangleAlertIcon}
          title="Couldn't load jobs"
          description="The server didn't answer. Reload the page to try again."
        />
      </Panel>
    ))
    .onSuccess((rows) => (
      <div className="flex flex-col gap-6">
        <JobStats rows={rows} />
        {late ? (
          <>
            <p className="text-sm">
              Showing jobs past their due date only.{" "}
              <Link to="/production" className="text-brand font-medium hover:underline">
                Show every job
              </Link>
            </p>
            <JobsTable rows={lateJobs(rows)} />
          </>
        ) : (
          <JobsTable rows={rows} />
        )}
      </div>
    ))
    .render();
}

const lateJobs = (rows: ReadonlyArray<WorksOrderSummary>) => {
  const today = todayIso();
  return rows.filter((r) => isOutstanding(r.status) && r.dueOn < today);
};

function JobStats({ rows }: { readonly rows: ReadonlyArray<WorksOrderSummary> }) {
  const stats = useMemo(() => {
    const today = todayIso();
    const weekEnd = addDays(today, 7);
    const outstanding = rows.filter((r) => isOutstanding(r.status));
    return {
      inProgress: outstanding.filter((r) => r.status === "in_progress").length,
      open: outstanding.filter((r) => r.status === "open").length,
      dueThisWeek: outstanding.filter((r) => r.dueOn >= today && r.dueOn <= weekEnd).length,
      late: outstanding.filter((r) => r.dueOn < today).length,
      sheets: outstanding.filter((r) => r.jobSheetPrintedAt === null).length,
      // Outstanding job sheets, most urgent first, for one print run.
      toPrint: outstanding
        .filter((r) => r.jobSheetPrintedAt === null)
        .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.woNo - b.woNo)
        .slice(0, MAX_JOB_SHEETS)
        .map((r) => r.woNo),
    };
  }, [rows]);

  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
      <StatCard
        label="In progress"
        icon={CogIcon}
        value={formatInteger(stats.inProgress)}
        footer={<span>jobs with work booked</span>}
      />
      <StatCard
        label="Open"
        icon={CircleDashedIcon}
        value={formatInteger(stats.open)}
        footer={<span>not started yet</span>}
      />
      <StatCard
        label="Due this week"
        icon={CalendarRangeIcon}
        value={formatInteger(stats.dueThisWeek)}
        footer={<span>next 7 days</span>}
      />
      <StatCard
        label="Late"
        icon={AlarmClockIcon}
        value={
          <span className={stats.late > 0 ? "text-critical-ink" : undefined}>
            {formatInteger(stats.late)}
          </span>
        }
        footer={
          stats.late > 0 ? (
            <Link
              to="/production"
              search={{ late: true }}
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
        label="Job sheets to print"
        icon={FileWarningIcon}
        value={formatInteger(stats.sheets)}
        footer={
          stats.toPrint.length > 0 ? (
            <Link
              to="/production/print"
              search={{ wos: stats.toPrint.join(",") }}
              className="text-brand inline-flex items-center gap-1 font-medium hover:underline"
            >
              <PrinterIcon className="size-3.5" />
              Print{" "}
              {stats.toPrint.length === stats.sheets ? "all" : `first ${stats.toPrint.length}`}
            </Link>
          ) : (
            <span>outstanding jobs</span>
          )
        }
        className="col-span-2 md:col-span-1"
      />
    </div>
  );
}

export function JobsSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-[108px] rounded-xl" />
        ))}
      </div>
      <Panel>
        <DataTableSkeleton columns={7} />
      </Panel>
    </div>
  );
}
