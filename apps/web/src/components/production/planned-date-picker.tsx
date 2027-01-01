import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, JobBoardStatus, JobOperation, WorksOrder } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalendarDaysIcon, ExternalLinkIcon, LockIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { landsOn, mondayOf } from "@/components/planning/model";
import { ShiftList, shiftsOf, usePlanSaved } from "@/components/planning/plan-shifts";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useOnScreenAnchor } from "@/hooks/use-on-screen-anchor";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addDays, formatDate, formatNumber, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import {
  machineDaysQuery,
  planMovesPreviewQuery,
  planOperationAtom,
  productionKey,
  unplanOperationAtom,
} from "@/rpc/production";
import { jobBoardStatusQuery } from "@/rpc/queues";

/** "2026-12-28" from a date typed as staff write it: 12/28/26, 12/28/2026 or 2026-12-28. */
export const parseTypedDate = (text: string): string | null => {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  const us = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  const [y, m, d] = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : us
      ? [us[3]!.length === 2 ? 2000 + Number(us[3]) : Number(us[3]), Number(us[1]), Number(us[2])]
      : [Number.NaN, Number.NaN, Number.NaN];
  if (!Number.isInteger(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return date.toISOString().slice(0, 10);
};

/** The calendar works in local dates; the plan in ISO days. */
const toLocal = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
};
const toIso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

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

const stepList = (ops: ReadonlyArray<JobOperation>) =>
  ops.map((o) => `step ${o.seq} (${o.machineCode}, ${formatDate(o.plannedOn)})`).join(", ");

/** What is worth knowing about a day before planning the step on it; none of it stops it. */
const dayWarnings = ({
  job,
  op,
  day,
  today,
  load,
  lands,
  board,
}: {
  readonly job: WorksOrder;
  readonly op: JobOperation;
  readonly day: string;
  readonly today: string;
  readonly load: { readonly plannedHours: number; readonly capacityHours: number } | undefined;
  /** The day it goes on instead when its machine is closed; null when not known. */
  readonly lands: string | null;
  readonly board: JobBoardStatus | undefined;
}): ReadonlyArray<string> => {
  const notes: Array<string> = [];
  if (load?.capacityHours === 0) {
    notes.push(
      `${op.machineCode} is closed on ${formatDate(day)}: the step goes ${lands === null ? "on its next working day" : `to ${formatDate(lands)}`}.`,
    );
  } else if (load !== undefined) {
    const after = load.plannedHours + (op.plannedOn === day ? 0 : op.estimatedHours);
    if (after > load.capacityHours) {
      notes.push(
        `${op.machineCode} is full that day: ${formatNumber(Math.round(after * 10) / 10)} of ${formatNumber(load.capacityHours)} hours planned with this step.`,
      );
    }
  }
  if (day < today) notes.push("That day has passed.");
  if (day > job.dueOn) notes.push(`That is after the job is due (${formatDate(job.dueOn)}).`);
  if (board !== undefined && job.needsBoard && job.boardIssuedQty <= 0) {
    if (board.state === "to_order") notes.push("The board isn't ordered yet.");
    else if (board.state === "late") {
      notes.push(
        board.dueOn
          ? `The board is late (due ${formatDate(board.dueOn)}) and isn't in yet.`
          : "The board is late and isn't in yet.",
      );
    } else if (board.state === "ordered" && board.dueOn !== null && board.dueOn > day) {
      notes.push(`The board isn't due in until ${formatDate(board.dueOn)}.`);
    }
  }
  return notes;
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
      {/* Taller than the room above or below the cell on a short screen, or with the cell
          mid-screen: it scrolls in that room, so Save is never off the screen, nor when a notice loads and pushes the cell off it
          (`useOnScreenAnchor`). */}
      <PopoverContent
        align="start"
        className="max-h-(--radix-popover-content-available-height) w-auto overflow-x-hidden overflow-y-auto p-0"
      >
        {open && <PlanForm job={job} op={op} ops={ops} onDone={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}

function PlanForm({
  job,
  op,
  ops,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly op: JobOperation;
  readonly ops: ReadonlyArray<JobOperation>;
  readonly onDone: () => void;
}) {
  const today = todayIso();
  const { canCall } = useAccess();
  const plan = useAtomSet(planOperationAtom, { mode: "promiseExit" });
  const saved = usePlanSaved();
  const unplan = useAtomSet(unplanOperationAtom, { mode: "promiseExit" });
  const [day, setDay] = useState<string | null>(op.plannedOn);
  const [typed, setTyped] = useState(op.plannedOn ? formatDate(op.plannedOn) : "");
  const [month, setMonth] = useState(() => toLocal(op.plannedOn ?? today));
  const [locked, setLocked] = useState(op.dateLocked);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Where the step was when the picker opened, or when the planner last looked. */
  const [seen, setSeen] = useState({ plannedOn: op.plannedOn, machineCode: op.machineCode });
  const movedSince = seen.plannedOn !== op.plannedOn || seen.machineCode !== op.machineCode;

  // The machine's days around the month shown: closed and full days, and the day picked.
  const first = toIso(new Date(month.getFullYear(), month.getMonth(), 1));
  const from = addDays(first, -7) as IsoDate;
  const to = addDays(first, 44) as IsoDate;
  const loadResult = useAtomValue(machineDaysQuery(op.machineCode, from, to));
  const loads = AsyncResult.isSuccess(loadResult) ? loadResult.value.days : [];
  const loadOf = new Map<string, (typeof loads)[number]>(loads.map((d) => [d.day, d]));
  const closed = loads.filter((d) => d.capacityHours <= 0).map((d) => toLocal(d.day));
  const full = loads
    .filter((d) => d.capacityHours > 0 && d.plannedHours >= d.capacityHours)
    .map((d) => toLocal(d.day));
  const boardResult = useAtomValue(
    queryIf(canCall("jobBoardStatus"), () => jobBoardStatusQuery(today, job.woNo)),
  );
  const board =
    AsyncResult.isSuccess(boardResult) && boardResult.value ? boardResult.value[0] : undefined;

  const pick = (iso: string | null) => {
    setDay(iso);
    setAsking(false);
    if (iso !== null) {
      setTyped(formatDate(iso));
      setMonth(toLocal(iso));
    }
  };
  const typedDay = parseTypedDate(typed);
  const typedBad = typed.trim() !== "" && typedDay === null;
  const onTyped = (text: string) => {
    setTyped(text);
    const parsed = parseTypedDate(text);
    if (parsed !== null) {
      setDay(parsed);
      setAsking(false);
      setMonth(toLocal(parsed));
    }
  };

  const changed = !movedSince && day !== null && (day !== op.plannedOn || locked !== op.dateLocked);
  const later = day === null ? { toMove: [], locked: [] } : laterSteps(ops, op, day);
  const warnings =
    day === null
      ? []
      : dayWarnings({
          job,
          op,
          day,
          today,
          load: loadOf.get(day),
          lands: landsOn(loadOf, day),
          board,
        });

  // Where they would go, said before anything is saved.
  const preview = useAtomValue(
    queryIf(asking && day !== null && canCall("previewPlanMoves"), () =>
      planMovesPreviewQuery([{ operationId: op.id, plannedOn: day as IsoDate }]),
    ),
  );
  const pushed = AsyncResult.isSuccess(preview)
    ? (preview.value ?? []).filter((s) => !s.asked)
    : [];

  const save = async (pushLater: boolean) => {
    if (day === null) return;
    setSaving(true);
    const exit = await plan({
      payload: {
        operationId: op.id,
        plannedOn: day as IsoDate,
        lock: locked,
        pushLater,
        was: seen,
      },
      reactivityKeys: [productionKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      const landed = exit.value.find((o) => o.id === op.id)?.plannedOn ?? day;
      const moved = shiftsOf(ops, exit.value, job.dueOn);
      saved(`Step ${op.seq} planned on ${op.machineCode}, ${formatDate(landed)}`, {
        followed: moved.filter((s) => s.operationId !== op.id),
        undo: moved,
        note:
          landed !== day
            ? `${formatDate(day)} is closed, so it went on the next working day.`
            : undefined,
      });
      onDone();
    } else {
      toast.error("Couldn't plan the step", { description: describeExit(exit) ?? undefined });
    }
  };

  const onSave = () => {
    if (later.toMove.length > 0 && day !== op.plannedOn) setAsking(true);
    else void save(true);
  };

  const onClear = async () => {
    setSaving(true);
    const exit = await unplan({
      payload: { operationId: op.id, was: seen },
      reactivityKeys: [productionKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Step ${op.seq} has no date now`);
      onDone();
    } else {
      toast.error("Couldn't clear the date", { description: describeExit(exit) ?? undefined });
    }
  };

  return (
    <div className="flex w-[18rem] flex-col">
      <div className="flex flex-col gap-1.5 border-b p-3">
        <Label htmlFor={`planned-${op.id}`} className="text-xs">
          Step {op.seq} on {op.machineCode}
        </Label>
        <Input
          reads="text"
          id={`planned-${op.id}`}
          value={typed}
          placeholder="MM/DD/YY"
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={typedBad || undefined}
          onChange={(e) => onTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && typedDay !== null && changed) {
              e.preventDefault();
              onSave();
            }
          }}
          className="h-8"
        />
        {typedBad && <span className="text-critical-ink text-xs">Type a date as MM/DD/YY.</span>}
      </div>
      <Calendar
        mode="single"
        today={toLocal(todayIso())}
        selected={day === null ? undefined : toLocal(day)}
        onSelect={(date) => pick(date ? toIso(date) : null)}
        month={month}
        onMonthChange={setMonth}
        modifiers={{ closed, full }}
        modifiersClassNames={{
          closed: "text-muted-foreground line-through",
          full: "[&_button]:text-critical-ink [&_button]:font-semibold",
        }}
        className="mx-auto"
      />
      <div className="text-muted-foreground flex gap-3 px-3 pb-2 text-[11px]">
        <span>
          <span className="line-through">12</span> closed
        </span>
        <span>
          <span className="text-critical-ink font-semibold">12</span> full
        </span>
      </div>
      <div className="flex flex-col gap-2 border-t p-3">
        <label
          htmlFor={`planned-lock-${op.id}`}
          className="flex items-center gap-2 text-xs font-medium"
        >
          <Checkbox
            id={`planned-lock-${op.id}`}
            checked={locked}
            onCheckedChange={(v) => setLocked(v === true)}
          />
          Lock this date
          <span className="text-muted-foreground font-normal">
            (earlier steps moving won't move it)
          </span>
        </label>
        {movedSince && (
          <div
            role="alert"
            className="bg-warning-soft text-warning-ink flex flex-col gap-2 rounded-md p-2.5 text-xs"
          >
            <p>
              Someone else moved this step while you had this open: it is now on {op.machineCode},{" "}
              {op.plannedOn ? formatDate(op.plannedOn) : "with no day"}.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => setSeen({ plannedOn: op.plannedOn, machineCode: op.machineCode })}
              >
                Keep what I picked
              </Button>
              <Button size="sm" variant="outline" className="h-7" onClick={onDone}>
                Leave it there
              </Button>
            </div>
          </div>
        )}
        {warnings.length > 0 && (
          <ul aria-label="Warnings" className="flex flex-col gap-1">
            {warnings.map((w) => (
              <Note key={w}>{w}</Note>
            ))}
          </ul>
        )}
        {later.locked.length > 0 && (
          <ul className="flex flex-col gap-1">
            <Note>
              {stepList(later.locked)} {later.locked.length === 1 ? "is" : "are"} locked before that
              day and will stay put.
            </Note>
          </ul>
        )}
        {asking && !movedSince ? (
          <div
            role="alertdialog"
            aria-label="Move later steps?"
            className="bg-warning-soft text-warning-ink flex flex-col gap-2 rounded-md p-2.5 text-xs"
          >
            <p>
              {stepList(later.toMove)} {later.toMove.length === 1 ? "is" : "are"} planned before{" "}
              {formatDate(day)}. Move {later.toMove.length === 1 ? "it" : "them"} to follow on?
            </p>
            {pushed.length > 0 && <ShiftList shifts={pushed} />}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" className="h-7" disabled={saving} onClick={() => void save(true)}>
                Move later steps
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                disabled={saving}
                onClick={() => void save(false)}
              >
                Only this step
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7"
                disabled={saving}
                onClick={() => setAsking(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="h-8" disabled={!changed || saving} onClick={onSave}>
              Save
            </Button>
            {op.plannedOn !== null && canCall("unplanOperation") && (
              <Button
                size="sm"
                variant="outline"
                className="h-8"
                disabled={saving || movedSince}
                onClick={() => void onClear()}
              >
                Clear date
              </Button>
            )}
            <Button size="sm" variant="ghost" className="ml-auto h-8 px-2" asChild>
              <Link to="/planning" search={planningLink(job.woNo, op)}>
                <ExternalLinkIcon />
                Open in Planning
              </Link>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function Note({ children }: { readonly children: ReactNode }) {
  return (
    <li className="text-warning-ink flex items-start gap-1.5 text-xs">
      <TriangleAlertIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span>{children}</span>
    </li>
  );
}
