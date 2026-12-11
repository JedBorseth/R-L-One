import { useAtomValue } from "@effect/atom-react";
import type { WorksOrderSummary } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlarmClockIcon,
  CalendarRangeIcon,
  CircleDashedIcon,
  CogIcon,
  FileWarningIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useMemo } from "react";
import { EmptyMessage, Panel, StatCard } from "@/components/app/page";
import { DataTableSkeleton } from "@/components/data-table/data-table";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays, formatInteger, todayIso } from "@/lib/format";
import { worksOrdersAtom } from "@/rpc/production";
import { JobsTable } from "./jobs-table";
import { isOutstanding } from "./status";

export function JobsView() {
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
        <JobsTable rows={rows} />
      </div>
    ))
    .render();
}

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
        footer={<span>{stats.late > 0 ? "past their due date" : "nothing overdue"}</span>}
      />
      <StatCard
        label="Job sheets to print"
        icon={FileWarningIcon}
        value={formatInteger(stats.sheets)}
        footer={<span>outstanding jobs</span>}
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
