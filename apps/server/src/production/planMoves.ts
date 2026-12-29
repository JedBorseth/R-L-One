import type { IsoDate } from "@rl-one/domain";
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

/** Run order: the place on the day, those without one last, then by job and step. */
const byRunOrder = (a: PlanStep, b: PlanStep) =>
  (a.sequenceOnDay ?? Number.POSITIVE_INFINITY) === (b.sequenceOnDay ?? Number.POSITIVE_INFINITY)
    ? a.woNo - b.woNo || a.seq - b.seq
    : (a.sequenceOnDay ?? Number.POSITIVE_INFINITY) - (b.sequenceOnDay ?? Number.POSITIVE_INFINITY);

/**
 * The steps that move so none of a job's runs before the one planned on `plannedOn`: each goes
 * to its machine's next working day after the step before it. `later` is the job's later steps
 * still to do, in order; a locked or unplanned one stays as it is.
 */
export function pushedLater(
  later: ReadonlyArray<{
    readonly id: number;
    readonly machineCode: string;
    readonly plannedOn: string | null;
    readonly dateLocked: boolean;
  }>,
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

export interface PlanBoard {
  readonly step: (id: number) => PlanStep | undefined;
  /**
   * Puts a step on a day at a place in its resource's run order (last when none is given),
   * renumbers the others around it and pushes the job's later steps after it.
   */
  readonly place: (
    id: number,
    to: { readonly day: IsoDate; readonly position?: number; readonly machine?: NewMachine },
  ) => void;
  /** Puts a step on a day with no place in its run order, and pushes the job's later steps. */
  readonly reschedule: (id: number, day: IsoDate) => void;
  /** Takes a step off the plan. */
  readonly clear: (id: number) => void;
  /**
   * What to save, as sets to save one after another. Each step is at most once in a set, and in
   * the n-th as it was after its n-th change, so its change history reads as if every move had
   * been saved on its own.
   */
  readonly changes: () => ReadonlyArray<ReadonlyArray<PlanStep>>;
  /** Only where each changed step ended up. */
  readonly outcome: () => ReadonlyArray<PlanStep>;
}

/** The plan as `steps` have it, to make moves on. */
export function planBoard(steps: ReadonlyArray<PlanStep>, view: CalendarView): PlanBoard {
  const now = new Map(steps.map((s) => [s.id, s]));
  const timesChanged = new Map<number, number>();
  const sets: Array<Array<PlanStep>> = [];
  const ofJob = new Map<number, Array<number>>();
  for (const s of [...steps].sort((a, b) => a.seq - b.seq)) {
    const ids = ofJob.get(s.woNo);
    if (ids === undefined) ofJob.set(s.woNo, [s.id]);
    else ids.push(s.id);
  }

  const change = (id: number, patch: Partial<PlanStep>) => {
    const before = now.get(id)!;
    const after = { ...before, ...patch };
    if (
      after.plannedOn === before.plannedOn &&
      after.sequenceOnDay === before.sequenceOnDay &&
      after.dateLocked === before.dateLocked &&
      after.machineCode === before.machineCode
    ) {
      return;
    }
    now.set(id, after);
    const n = timesChanged.get(id) ?? 0;
    timesChanged.set(id, n + 1);
    const set = sets[n];
    if (set === undefined) sets.push([after]);
    else set.push(after);
  };

  const pushAfter = (id: number, day: IsoDate) => {
    const { woNo, seq } = now.get(id)!;
    const later = ofJob
      .get(woNo)!
      .map((other) => now.get(other)!)
      .filter((s) => s.seq > seq && !s.complete);
    for (const pushed of pushedLater(later, day, view)) {
      change(pushed.id, { plannedOn: pushed.plannedOn });
    }
  };

  return {
    step: (id) => now.get(id),
    place: (id, { day, position, machine }) => {
      const resource = machine?.resourceCode ?? now.get(id)!.resourceCode;
      const others = [...now.values()]
        .filter(
          (s) => s.id !== id && s.plannedOn === day && s.resourceCode === resource && !s.complete,
        )
        .sort(byRunOrder);
      const at = Math.min(position ?? others.length, others.length);
      change(id, { ...machine, plannedOn: day, sequenceOnDay: at + 1 });
      others.forEach((s, i) => {
        change(s.id, { sequenceOnDay: i < at ? i + 1 : i + 2 });
      });
      pushAfter(id, day);
    },
    reschedule: (id, day) => {
      change(id, { plannedOn: day, sequenceOnDay: null });
      pushAfter(id, day);
    },
    clear: (id) => change(id, { plannedOn: null, sequenceOnDay: null, dateLocked: false }),
    changes: () => sets,
    outcome: () => [...timesChanged.keys()].map((id) => now.get(id)!),
  };
}
