import type { IsoDate } from "@rl-one/domain";
import * as Arr from "effect/Array";
import { type CalendarView, nextNormalDay } from "./Calendar.ts";

/**
 * Moving steps on the plan, worked out without the database. The steps the moves can touch are
 * read and locked once, the moves are made here one after another, and what changed is saved in
 * a few statements: a day of 200 cards costs no more round trips than a day of one.
 */

/** A step as the plan sees it, and what it takes from a machine it moves to. */
export interface PlanStep {
  readonly id: number;
  readonly woNo: number;
  readonly seq: number;
  readonly machineCode: string;
  /** What the machine is planned on: the run order of a day is kept per planning resource. */
  readonly resourceCode: string;
  readonly operationCode: string | null;
  readonly plannedOn: string | null;
  readonly sequenceOnDay: number | null;
  readonly dateLocked: boolean;
  readonly complete: boolean;
  /** Its job's order has all shipped, so it is off the plan and holds no place in a day. */
  readonly shippedOut: boolean;
  /** A supplier does it. */
  readonly outside: boolean;
  /** Set once it has changed machine: the standards it takes from the new one. */
  readonly standards?: StepStandards;
}

export interface StepStandards {
  readonly setupMinutes: number;
  readonly runSpeed: number;
  readonly operators: number;
}

/** The machine a step moves to, as the step takes it on. */
export type NewMachine = Pick<PlanStep, "machineCode" | "resourceCode" | "operationCode"> & {
  readonly standards: StepStandards;
};

const placeOf = (step: PlanStep) => step.sequenceOnDay ?? Number.POSITIVE_INFINITY;
/** Run order: the place on the day, those without one last, then by job and step. */
const byRunOrder = (a: PlanStep, b: PlanStep) =>
  placeOf(a) === placeOf(b) ? a.woNo - b.woNo || a.seq - b.seq : placeOf(a) - placeOf(b);

/**
 * The steps that move so none of a job's runs before the one planned on `plannedOn`: each goes
 * to its machine's next working day after the step before it. `later` is the job's later steps
 * still to do, in order; a locked or unplanned one stays as it is.
 */
export function pushedLater(
  later: ReadonlyArray<Pick<PlanStep, "id" | "machineCode" | "plannedOn" | "dateLocked">>,
  plannedOn: string,
  view: CalendarView,
): ReadonlyArray<{ readonly id: number; readonly plannedOn: IsoDate }> {
  const pushed: Array<{ id: number; plannedOn: IsoDate }> = [];
  let previous = plannedOn;
  for (const next of later) {
    if (next.dateLocked || next.plannedOn === null) continue;
    if (next.plannedOn < previous) {
      const day = nextNormalDay(view, next.machineCode, previous, true);
      pushed.push({ id: next.id, plannedOn: day });
      previous = day;
    } else {
      previous = next.plannedOn;
    }
  }
  return pushed;
}

/**
 * The steps that move when a job's later steps follow on from the one planned on `plannedOn`:
 * each goes to its machine's next working day after the step before it, when that is sooner than
 * its day now (or it would run before that step). A locked step stays and the ones after follow
 * it. Nothing is brought past a step with no day, or one a supplier does: when those are done is
 * not the plan's to say.
 */
function broughtForward(
  later: ReadonlyArray<
    Pick<PlanStep, "id" | "machineCode" | "plannedOn" | "dateLocked" | "outside">
  >,
  plannedOn: string,
  view: CalendarView,
): ReadonlyArray<{ readonly id: number; readonly plannedOn: IsoDate }> {
  const moved: Array<{ id: number; plannedOn: IsoDate }> = [];
  let previous = plannedOn;
  for (const [i, next] of later.entries()) {
    if (next.plannedOn === null || next.outside) {
      // The rest only follow as any move has them follow.
      return [...moved, ...pushedLater(later.slice(i), previous, view)];
    }
    if (next.dateLocked) {
      if (next.plannedOn > previous) previous = next.plannedOn;
      continue;
    }
    const day = nextNormalDay(view, next.machineCode, previous, true);
    if (day < next.plannedOn || next.plannedOn < previous) {
      moved.push({ id: next.id, plannedOn: day });
      previous = day;
    } else {
      previous = next.plannedOn;
    }
  }
  return moved;
}

export type PlanBoard = ReturnType<typeof planBoard>;

/** What a move can change of a step. */
const MOVES = ["plannedOn", "sequenceOnDay", "dateLocked", "machineCode"] as const;

/** The plan as `steps` have it, to make moves on. */
export function planBoard(steps: ReadonlyArray<PlanStep>, view: CalendarView) {
  const before = new Map(steps.map((s) => [s.id, s]));
  const now = new Map(before);
  const timesChanged = new Map<number, number>();
  const sets: Array<Array<PlanStep>> = [];
  const ofJob = Arr.groupBy(
    steps.toSorted((a, b) => a.seq - b.seq),
    (s) => String(s.woNo),
  );

  const change = (id: number, patch: Partial<PlanStep>) => {
    const last = now.get(id)!;
    const after = { ...last, ...patch };
    if (MOVES.every((field) => after[field] === last[field])) return;
    now.set(id, after);
    const n = timesChanged.get(id) ?? 0;
    timesChanged.set(id, n + 1);
    if (n === sets.length) sets.push([]);
    sets[n]!.push(after);
  };

  const pushAfter = (id: number, day: IsoDate, bringLater = false) => {
    const { woNo, seq } = now.get(id)!;
    const later = ofJob[woNo]!.map((other) => now.get(other.id)!).filter(
      (s) => s.seq > seq && !s.complete,
    );
    const follow = bringLater ? broughtForward : pushedLater;
    for (const pushed of follow(later, day, view)) {
      change(pushed.id, { plannedOn: pushed.plannedOn });
    }
  };

  return {
    step: (id: number) => now.get(id),
    /**
     * Puts a step on a day at a place in its resource's run order (last when none is given),
     * renumbers the others around it and pushes the job's later steps after it (or, with
     * `bringLater`, has them follow on from it).
     */
    place: (
      id: number,
      {
        day,
        position,
        machine,
        bringLater,
      }: {
        readonly day: IsoDate;
        readonly position?: number;
        readonly machine?: NewMachine;
        readonly bringLater?: boolean;
      },
    ) => {
      const resource = machine?.resourceCode ?? now.get(id)!.resourceCode;
      const others = [...now.values()]
        .filter(
          (s) =>
            s.id !== id &&
            s.plannedOn === day &&
            s.resourceCode === resource &&
            !s.complete &&
            !s.shippedOut,
        )
        .sort(byRunOrder);
      const at = Math.min(position ?? others.length, others.length);
      change(id, { ...machine, plannedOn: day, sequenceOnDay: at + 1 });
      others.forEach((s, i) => {
        change(s.id, { sequenceOnDay: i < at ? i + 1 : i + 2 });
      });
      pushAfter(id, day, bringLater);
    },
    /** Puts a step on a day with no place in its run order, and pushes the job's later steps. */
    reschedule: (id: number, day: IsoDate) => {
      change(id, { plannedOn: day, sequenceOnDay: null });
      pushAfter(id, day);
    },
    clear: (id: number) => change(id, { plannedOn: null, sequenceOnDay: null, dateLocked: false }),
    /**
     * What to save, as sets to save one after another. Each step is at most once in a set, and in
     * the n-th as it was after its n-th change, so its change history reads as if every move had
     * been saved on its own.
     */
    changes: (): ReadonlyArray<ReadonlyArray<PlanStep>> => sets,
    /** Only where each changed step ended up. */
    outcome: () => [...timesChanged.keys()].map((id) => now.get(id)!),
    /** The steps now on another day than they started on, with each as it started. */
    shifted: () =>
      [...timesChanged.keys()]
        .map((id) => ({ step: now.get(id)!, was: before.get(id)! }))
        .filter(({ step, was }) => step.plannedOn !== was.plannedOn),
  };
}
