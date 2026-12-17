import type { IsoDate } from "@rl-one/domain";
import { type CalendarView, nextNormalDay, previousNormalDay } from "./Calendar.ts";

/**
 * Changing the order of a job's steps (`reorderJobOperations`), worked out without the
 * database: the step numbers the new order takes, and what it does to the plan.
 */

/** A step of the job, as reordering sees it. */
export interface ReorderStep {
  readonly id: number;
  readonly seq: number;
  readonly machineCode: string;
  /** What the machine is planned on: the run order of a day is kept per planning resource. */
  readonly resourceCode: string;
  readonly complete: boolean;
  /** A supplier does it: it has no planned day, and is due back on `dueBackOn` once ordered. */
  readonly outside: boolean;
  readonly dueBackOn: string | null;
  readonly plannedOn: string | null;
  readonly sequenceOnDay: number | null;
  readonly dateLocked: boolean;
}

/**
 * The ids of the longest run of steps that are already in number order; of two as long, the one
 * with the lower numbers, so a step just added at the end is the one renumbered.
 */
const stayPut = (after: ReadonlyArray<ReorderStep>): ReadonlySet<number> => {
  const best: Array<ReadonlyArray<ReorderStep>> = [];
  for (const step of after) {
    const before = best.filter((run) => run[run.length - 1]!.seq < step.seq);
    const longest = before.reduce<ReadonlyArray<ReorderStep>>(
      (a, b) => (b.length > a.length ? b : a),
      [],
    );
    best.push([...longest, step]);
  }
  const end = (run: ReadonlyArray<ReorderStep>) => run[run.length - 1]?.seq ?? 0;
  const run = best.reduce(
    (a, b) => (b.length > a.length || (b.length === a.length && end(b) < end(a)) ? b : a),
    [],
  );
  return new Set(run.map((s) => s.id));
};

/**
 * The step numbers for the new order. Only the steps that moved are renumbered, as a step added
 * there would be, so the others keep the number on the printed job sheet; with no number free
 * between its neighbours, every step from the first change on takes a new one after the job's
 * highest. No step is given a number another one has now, so they can be saved one at a time
 * (`job_operations` is unique on job and number).
 */
export function reorderedSeqs(after: ReadonlyArray<ReorderStep>): ReadonlyMap<number, number> {
  const used = new Set(after.map((s) => s.seq));
  const highest = Math.max(0, ...used);
  const kept = stayPut(after);
  const seqs = new Map(after.map((s) => [s.id, s.seq]));
  for (let i = 0; i < after.length; i++) {
    if (kept.has(after[i]!.id)) continue;
    let end = i;
    while (end < after.length && !kept.has(after[end]!.id)) end++;
    const moved = after.slice(i, end);
    const from = i === 0 ? 0 : after[i - 1]!.seq;
    const next = after[end];
    if (next === undefined) {
      moved.forEach((s, j) => {
        seqs.set(s.id, highest + 10 * (j + 1));
      });
    } else {
      const free: Array<number> = [];
      // Enough to choose from; a number far away could leave millions.
      for (let n = from + 1; n < next.seq && free.length < 1000; n++)
        if (!used.has(n)) free.push(n);
      if (free.length < moved.length) {
        const old = [...after].sort((a, b) => a.seq - b.seq);
        const first = after.findIndex((s, j) => s.id !== old[j]!.id);
        return new Map(
          after.map((s, j) => [s.id, j < first ? s.seq : highest + 10 * (j - first + 1)]),
        );
      }
      moved.forEach((s, j) => {
        seqs.set(s.id, free[Math.floor(((j + 1) * free.length) / (moved.length + 1))]!);
      });
    }
    i = end;
  }
  return seqs;
}

export interface PlanSlot {
  readonly plannedOn: string | null;
  readonly sequenceOnDay: number | null;
}

export type ReorderedPlan =
  | { readonly _tag: "Planned"; readonly slots: ReadonlyMap<number, PlanSlot> }
  /** `step` would run after the locked day of `locked`, which it now comes before. */
  | {
      readonly _tag: "LockedDay";
      readonly step: ReorderStep;
      readonly day: string;
      readonly locked: ReorderStep;
    };

/**
 * The job's planned days and run-order places once its steps go in the order `after`.
 *
 * - The steps that changed place share out the days they already had, earliest first, so the job
 *   keeps its window on the plan; a day the machine does not work moves as planning by hand does.
 * - A locked day stays. A step now ahead of one is brought forward to before it, not before
 *   `today`; if that cannot be done the order is refused.
 * - A step now ahead of work due back from a supplier is brought forward the same way when it
 *   can be, and one now behind it waits for the day it is due back.
 * - No step is left before the one ahead of it: it goes to its machine's next working day, as the
 *   later steps do when one is planned (`pushLater`).
 * - A step with no planned day still has none.
 * - A step that changed day joins the end of that day's run order; two steps of the job on one
 *   resource and day swap places when they run the other way round.
 */
export function reorderedPlan(
  before: ReadonlyArray<ReorderStep>,
  after: ReadonlyArray<ReorderStep>,
  view: CalendarView,
  today: string,
): ReorderedPlan {
  const first = after.findIndex((s, i) => s.id !== before[i]!.id);
  const last = after.findLastIndex((s, i) => s.id !== before[i]!.id);
  const span = first < 0 ? [] : after.slice(first, last + 1);
  const days = new Map<number, string>();
  for (const s of after) {
    if (!s.complete && !s.outside && s.plannedOn !== null) days.set(s.id, s.plannedOn);
  }
  const movable = (s: ReorderStep) => days.has(s.id) && !s.dateLocked;
  const latestInSpan = () =>
    span.reduce((max, s) => {
      const day = days.get(s.id);
      return day !== undefined && day > max ? day : max;
    }, "");
  const latestBefore = latestInSpan();

  const shared = span.filter(movable);
  const pool = shared.map((s) => s.plannedOn!).sort();
  shared.forEach((s, i) => {
    const day = pool[i]!;
    const works = day === s.plannedOn || view.day(s.machineCode, day).hours > 0;
    days.set(s.id, works ? day : nextNormalDay(view, s.machineCode, day));
  });

  // Backwards: done by the locked day, or before the supplier's, of a step now after it.
  let by: { readonly day: string; readonly strict: boolean } | null = null;
  for (const s of span.toReversed()) {
    const day = days.get(s.id);
    if (s.outside) {
      if (!s.complete && s.dueBackOn !== null && (by === null || s.dueBackOn <= by.day)) {
        by = { day: s.dueBackOn, strict: true };
      }
    } else if (day !== undefined && !movable(s)) {
      if (by === null || day < by.day) by = { day, strict: false };
    } else if (day !== undefined && by !== null && (by.strict ? day >= by.day : day > by.day)) {
      const earlier: IsoDate = previousNormalDay(view, s.machineCode, by.day, true);
      if (earlier >= today) {
        days.set(s.id, earlier);
        by = { day: earlier, strict: false };
      }
    } else if (day !== undefined && by !== null) {
      by = { day, strict: false };
    }
  }

  // Forwards: never before the step ahead.
  let from: { readonly day: string; readonly strict: boolean } | null = null;
  const wait = (day: string, strict: boolean) => {
    if (from === null || day > from.day || (day === from.day && strict)) from = { day, strict };
  };
  const follow = (s: ReorderStep) => {
    const day = days.get(s.id);
    if (day === undefined) return;
    const ahead = from as { readonly day: string; readonly strict: boolean } | null;
    if (movable(s) && ahead !== null && (ahead.strict ? day <= ahead.day : day < ahead.day)) {
      days.set(s.id, nextNormalDay(view, s.machineCode, ahead.day, true));
    }
    wait(days.get(s.id)!, false);
  };
  for (const [i, s] of after.slice(0, last + 1).entries()) {
    if (s.outside) {
      if (!s.complete && s.dueBackOn !== null) wait(s.dueBackOn, true);
    } else if (i < first) {
      const day = days.get(s.id);
      if (day !== undefined) wait(day, false);
    } else {
      follow(s);
    }
  }
  // The steps after them move only if these now finish later than they did.
  const latest = latestInSpan();
  if (latest > latestBefore) {
    from = { day: latest, strict: false };
    for (const s of after.slice(last + 1)) if (movable(s)) follow(s);
  }

  const place = new Map(before.map((s, i) => [s.id, i]));
  for (const [j, locked] of after.entries()) {
    const lockedDay = days.get(locked.id);
    if (!locked.dateLocked || lockedDay === undefined) continue;
    for (const step of after.slice(0, j)) {
      const day = days.get(step.id);
      if (day === undefined || day <= lockedDay) continue;
      const already =
        place.get(step.id)! < place.get(locked.id)! && step.plannedOn! > locked.plannedOn!;
      if (!already) return { _tag: "LockedDay", step, day, locked };
    }
  }

  const slots = new Map<number, PlanSlot>();
  for (const s of after) {
    const day = days.get(s.id);
    if (day === undefined) continue;
    slots.set(s.id, {
      plannedOn: day,
      sequenceOnDay: day === s.plannedOn ? s.sequenceOnDay : null,
    });
  }
  // Steps of the job on one resource and day run in route order.
  const changed = new Set(span.map((s) => s.id));
  const groups = new Map<string, Array<ReorderStep>>();
  for (const s of after) {
    const day = days.get(s.id);
    if (day === undefined) continue;
    const key = `${day}|${s.resourceCode}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  for (const together of groups.values()) {
    if (together.length < 2 || !together.some((s) => changed.has(s.id))) continue;
    const places = together
      .map((s) => slots.get(s.id)!.sequenceOnDay)
      .sort((a, b) => (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER));
    together.forEach((s, i) => {
      slots.set(s.id, { plannedOn: days.get(s.id)!, sequenceOnDay: places[i]! });
    });
  }
  return { _tag: "Planned", slots };
}
