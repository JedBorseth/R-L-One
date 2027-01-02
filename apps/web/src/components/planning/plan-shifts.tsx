import { useAtomSet } from "@effect/atom-react";
import type {
  IsoDate,
  JobOperation,
  JobStep,
  PlanMove,
  PlanShift,
  PlanUndoStep,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { toast } from "sonner";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { applyPlanMovesAtom, productionKey, undoPlanMovesAtom } from "@/rpc/production";

/**
 * What a change to the plan moves besides what was asked for: moving a step later pushes its
 * job's later steps after it. These say which steps go where before it is saved, which of them
 * would run after the job is due, and put them all back afterwards.
 */

/** A step whose day changes. */
export type Shift = Pick<
  PlanShift,
  "operationId" | "woNo" | "seq" | "machineCode" | "from" | "fromPosition" | "to" | "jobDueOn"
>;

export const afterDue = (shift: Pick<Shift, "to" | "jobDueOn">) =>
  shift.to !== null && shift.to > shift.jobDueOn;

const day = (iso: string | null) => (iso === null ? "no day" : formatDate(iso));

/** "Step 30 (GL1) 01/14/27 → 01/19/27, after it is due (01/15/27)" */
const shiftText = (shift: Shift) =>
  `Step ${shift.seq} (${shift.machineCode}) ${day(shift.from)} → ${day(shift.to)}${
    afterDue(shift) ? `, after it is due (${formatDate(shift.jobDueOn)})` : ""
  }`;

/** The steps that move, a line each, the ones past their job's due date in red. */
export function ShiftList({
  shifts,
  showJob = false,
  className,
}: {
  readonly shifts: ReadonlyArray<Shift>;
  /** Name each step's job, when they are of more than one. */
  readonly showJob?: boolean;
  readonly className?: string;
}) {
  return (
    <ul className={cn("flex flex-col gap-0.5 tabular", className)}>
      {shifts.map((s) => (
        <li
          key={s.operationId}
          className={afterDue(s) ? "text-critical-ink font-medium" : undefined}
        >
          {showJob && `Job ${s.woNo}: `}
          {shiftText(s)}
        </li>
      ))}
    </ul>
  );
}

/** The steps of a job whose day a save changed, from its steps before and after. */
export const shiftsOf = (
  before: ReadonlyArray<Pick<JobOperation, "id" | "machineCode" | "plannedOn" | "sequenceOnDay">>,
  after: ReadonlyArray<Pick<JobOperation, "id" | "woNo" | "seq" | "machineCode" | "plannedOn">>,
  jobDueOn: IsoDate,
): ReadonlyArray<Shift> =>
  after.flatMap((now) => {
    const was = before.find((o) => o.id === now.id);
    return was === undefined || was.plannedOn === now.plannedOn
      ? []
      : [
          {
            operationId: now.id,
            woNo: now.woNo,
            seq: now.seq,
            machineCode: now.machineCode,
            from: was.plannedOn,
            fromPosition: was.sequenceOnDay === null ? null : Math.max(0, was.sequenceOnDay - 1),
            to: now.plannedOn,
            jobDueOn,
          },
        ];
  });

/**
 * The moves that put steps back on the days they came from, refused if somebody has moved one
 * since. A job's steps go back in order: putting an early one back later would push the ones
 * after it, which are then put back too.
 */
const movesBack = (shifts: ReadonlyArray<Shift>): ReadonlyArray<PlanMove> =>
  [...shifts]
    .sort((a, b) => a.woNo - b.woNo || a.seq - b.seq)
    .map((s) => ({
      operationId: s.operationId,
      plannedOn: s.from,
      ...(s.from !== null && s.fromPosition !== null ? { position: s.fromPosition } : {}),
      was: { plannedOn: s.to, machineCode: s.machineCode },
    }));

/** The job has steps after this one, which a move of it can push. */
export const hasLaterSteps = (item: { readonly step?: JobStep | undefined }) =>
  item.step === undefined || item.step.no < item.step.of;

/** How long "Undo" stays up: long enough to look at the board and see what else moved. */
const UNDO_MS = 15_000;
/** After many steps at once there is more to look over. */
const BULK_UNDO_MS = 60_000;

/** Says something was refused, and why. */
export const refusedToast = (title: string, exit: Exit.Exit<unknown, unknown>) =>
  toast.error(title, { description: describeExit(exit) ?? undefined });

/** Says whether `count` steps are back where they were. */
const sayPutBack = (exit: Exit.Exit<unknown, unknown>, count: number) =>
  Exit.isFailure(exit)
    ? refusedToast("Couldn't put them back", exit)
    : toast.success(
        count === 1
          ? "The step is back where it was"
          : `${formatInteger(count)} steps are back where they were`,
      );

/**
 * Says steps were moved together, and offers to put every one back as it was, the ones that
 * followed included: its day, its place, its machine and that machine's setup and speed.
 */
export function useBulkPlanSaved() {
  const undoMoves = useAtomSet(undoPlanMovesAtom, { mode: "promiseExit" });
  return (title: string, [first, ...rest]: ReadonlyArray<PlanUndoStep>) => {
    if (first === undefined) return toast.success(title);
    const steps = [first, ...rest] as const;
    const undo = async () =>
      sayPutBack(
        await undoMoves({ payload: { steps }, reactivityKeys: [productionKey] }),
        steps.length,
      );
    return toast.success(title, {
      duration: BULK_UNDO_MS,
      closeButton: true,
      action: { label: "Undo", onClick: () => void undo() },
    });
  };
}

/**
 * Says a plan change was saved, which other steps it moved, and offers to put every one of them
 * back. Leave a step that changed machine out of `shifts` by passing none: it took the new
 * machine's speed and crew, which going back would not undo.
 */
export function usePlanSaved() {
  const apply = useAtomSet(applyPlanMovesAtom, { mode: "promiseExit" });
  const undo = async (shifts: ReadonlyArray<Shift>) => {
    const [first, ...rest] = movesBack(shifts);
    if (first === undefined) return;
    const moves = [first, ...rest] as const;
    sayPutBack(await apply({ payload: { moves }, reactivityKeys: [productionKey] }), moves.length);
  };
  return (
    title: string,
    options: {
      /** Steps that moved besides the one asked for. */
      readonly followed: ReadonlyArray<Shift>;
      /** Every step to put back with Undo; none for no Undo. */
      readonly undo: ReadonlyArray<Shift>;
      readonly note?: string | undefined;
    },
  ) => {
    const { followed, note } = options;
    toast.success(title, {
      ...(note || followed.length > 0
        ? {
            description: (
              <div className="grid gap-1">
                {note && <p>{note}</p>}
                {followed.length > 0 && (
                  <div>
                    <p>Moved with it:</p>
                    <ShiftList shifts={followed} />
                  </div>
                )}
              </div>
            ),
          }
        : {}),
      ...(options.undo.length > 0
        ? {
            duration: UNDO_MS,
            action: { label: "Undo", onClick: () => void undo(options.undo) },
          }
        : {}),
    });
  };
}
