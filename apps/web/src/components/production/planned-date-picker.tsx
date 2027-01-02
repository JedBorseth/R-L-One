import type { JobOperation, WorksOrder } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { CalendarDaysIcon, LockIcon } from "lucide-react";
import { useState } from "react";
import { mondayOf } from "@/components/planning/model";
import { Popover, PopoverAnchor, PopoverTrigger } from "@/components/ui/popover";
import { useOnScreenAnchor } from "@/hooks/use-on-screen-anchor";
import { formatDate } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { cn } from "@/lib/utils";

const PlanStepPopover = openedLater(() =>
  import("./plan-step-form").then((m) => m.PlanStepPopover),
);

/** Where Open in Planning goes: the step's machine and day, the job picked out. */
export const planningLink = (woNo: number, op: Pick<JobOperation, "machineCode" | "plannedOn">) =>
  op.plannedOn === null
    ? { job: woNo, machine: op.machineCode }
    : {
        job: woNo,
        machine: op.machineCode,
        day: op.plannedOn,
        week: mondayOf(op.plannedOn),
        layout: "calendar" as const,
      };

/** Later steps planned before `day` that planning would move after it, and locked ones it won't. */
export const laterSteps = (ops: ReadonlyArray<JobOperation>, op: JobOperation, day: string) => {
  const later = ops.filter(
    (o) =>
      o.seq > op.seq &&
      o.completedAt === null &&
      o.outsideProcessCode === null &&
      o.plannedOn !== null &&
      o.plannedOn < day,
  );
  return { toMove: later.filter((o) => !o.dateLocked), locked: later.filter((o) => o.dateLocked) };
};

/**
 * A step's Planned cell on the job page: the date, which opens a small calendar for staff who
 * can plan. Pick or type a day, lock it, or clear it; it saves through `planOperation` and
 * `unplanOperation`, the same as the planning board, so both show the change at once.
 */
export function PlannedDateCell({
  job,
  op,
  ops,
  canPlan,
}: {
  readonly job: WorksOrder;
  readonly op: JobOperation;
  /** The job's steps in order. */
  readonly ops: ReadonlyArray<JobOperation>;
  /** The user can plan this step now. */
  readonly canPlan: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { trigger, virtualRef } = useOnScreenAnchor<HTMLButtonElement>();
  const label = op.plannedOn ? formatDate(op.plannedOn) : "No date yet";
  const lock = op.dateLocked && <LockIcon className="size-3" aria-label="Date locked" />;
  if (!canPlan) {
    return (
      <span className="inline-flex items-center gap-1 tabular">
        {op.plannedOn ? (
          <Link
            to="/planning"
            search={planningLink(job.woNo, op)}
            className="underline-offset-4 hover:underline"
            aria-label={`Step ${op.seq} on the planning board`}
          >
            {label}
          </Link>
        ) : (
          <span className="text-muted-foreground">{label}</span>
        )}
        {lock}
      </span>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor virtualRef={virtualRef} />
      <PopoverTrigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label={`Planned date for step ${op.seq} (${op.machineCode}): ${label}`}
          className={cn(
            "hover:border-input focus-visible:ring-ring/50 -mx-1.5 inline-flex items-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 tabular outline-none focus-visible:ring-[3px]",
            op.plannedOn === null && "text-muted-foreground",
          )}
        >
          <CalendarDaysIcon className="text-muted-foreground size-3.5" aria-hidden />
          {label}
          {lock}
        </button>
      </PopoverTrigger>
      <PlanStepPopover job={job} op={op} ops={ops} open={open} onDone={() => setOpen(false)} />
    </Popover>
  );
}
