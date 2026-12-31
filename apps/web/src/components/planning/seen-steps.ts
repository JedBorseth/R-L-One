import { useState } from "react";

/**
 * Which steps a planner has ticked in a list that other people keep adding to and moving. A step
 * that comes in, or is moved, while the list is open is shown unticked and marked: nobody has
 * looked at it, so nothing moves it until somebody ticks it.
 */

export interface ListedStep {
  readonly operationId: number;
  readonly plannedOn: string | null;
  readonly machineCode: string;
}

/** `new`: not there when the list opened. `moved`: there, on another day or machine. */
export type SeenAs = "seen" | "new" | "moved";

interface Span {
  readonly from: string;
  readonly to: string;
}

export interface SeenSteps {
  /** The days looked at so far. */
  readonly spans: ReadonlyArray<Span>;
  /** Where each step was when it was first shown. */
  readonly steps: ReadonlyMap<number, string>;
}

const place = (step: ListedStep) => `${step.plannedOn}|${step.machineCode}`;

export const nothingSeen: SeenSteps = { spans: [], steps: new Map() };

/**
 * The steps of `span` as looked at now. Days already looked at keep what was seen on them then,
 * so asking for more days never makes a step that came in meanwhile look like an old one.
 */
export const addSeen = (
  seen: SeenSteps,
  span: Span,
  steps: ReadonlyArray<ListedStep>,
): SeenSteps => {
  const looked = (day: string | null) =>
    day !== null && seen.spans.some((s) => day >= s.from && day <= s.to);
  const next = new Map(seen.steps);
  for (const step of steps) {
    if (!next.has(step.operationId) && !looked(step.plannedOn)) {
      next.set(step.operationId, place(step));
    }
  }
  return { spans: [...seen.spans, span], steps: next };
};

export const seenAs = (seen: SeenSteps, step: ListedStep): SeenAs => {
  const was = seen.steps.get(step.operationId);
  return was === undefined ? "new" : was === place(step) ? "seen" : "moved";
};

/** Ticked by hand, else as the list starts, and never for a step nobody has looked at there. */
export const isTicked = (
  seen: SeenSteps,
  touched: ReadonlyMap<string, boolean>,
  step: ListedStep,
  start: boolean,
): boolean =>
  touched.get(`${step.operationId}|${place(step)}`) ?? (seenAs(seen, step) === "seen" && start);

export function useSeenSteps(span: Span, steps: ReadonlyArray<ListedStep> | undefined) {
  const [seen, setSeen] = useState(nothingSeen);
  const [touched, setTouched] = useState<ReadonlyMap<string, boolean>>(new Map());
  const asked = seen.spans.some((s) => s.from === span.from && s.to === span.to);
  if (!asked && steps !== undefined) setSeen(addSeen(seen, span, steps));
  return {
    seenAs: (step: ListedStep) => seenAs(seen, step),
    /** `start`: whether a step nobody has touched starts ticked. */
    ticked: (step: ListedStep, start = true) => isTicked(seen, touched, step, start),
    tick: (changed: ReadonlyArray<ListedStep>, on: boolean) =>
      setTouched(
        (prev) =>
          new Map([...prev, ...changed.map((s) => [`${s.operationId}|${place(s)}`, on] as const)]),
      ),
  };
}
