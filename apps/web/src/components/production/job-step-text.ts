import type { JobStep } from "@rl-one/domain";

/**
 * A job's step in words, for every screen and printed list that shows one. The server decides
 * which step is current (domain `JobStep`); this only says it. All of them say nothing for a
 * job of one step, which is always the one to run.
 */

/** The step, when its job has more than one. */
export const shownStep = (step: JobStep | undefined): JobStep | null =>
  step !== undefined && step.of > 1 ? step : null;

/** "2/3" */
export const stepCount = (step: JobStep): string => `${step.no}/${step.of}`;

/** The step it waits for: "step 1, JLP". */
const waitedFor = (step: JobStep): string =>
  step.waitsFor === null ? "" : `step ${step.waitsFor.no}, ${step.waitsFor.machineCode}`;

/** What the step is at, short: "Current step", "After step 1, JLP". */
export const stepStatus = (step: JobStep): string => {
  switch (step.state) {
    case "current":
      return "Current step";
    case "started":
      return "In progress";
    case "later":
      return `After ${waitedFor(step)}`;
    case "done":
      return "All booked";
  }
};

/**
 * `stepStatus` for a narrow column, beside a tooltip that says it whole: "Current", "After JLP".
 * The number of the step it waits for is left to the tooltip.
 */
export const stepStatusShort = (step: JobStep): string => {
  if (step.state === "current") return "Current";
  return step.state === "later" && step.waitsFor !== null
    ? `After ${step.waitsFor.machineCode}`
    : stepStatus(step);
};

/** A line for a printed list or an export: "Step 2/3, after step 1, JLP". Empty for one step. */
export const stepLine = (step: JobStep | undefined): string => {
  const shown = shownStep(step);
  if (shown === null) return "";
  const status = stepStatus(shown);
  return `Step ${stepCount(shown)}, ${status[0]!.toLowerCase()}${status.slice(1)}`;
};

/** The whole of it, for a tooltip and a screen reader. Empty for one step. */
export const stepSentence = (step: JobStep | undefined): string => {
  const shown = shownStep(step);
  if (shown === null) return "";
  const place = `Step ${shown.no} of ${shown.of}`;
  switch (shown.state) {
    case "current":
      return `${place}, the current step`;
    case "started":
      return `${place}, in progress; ${waitedFor(shown)} is not finished`;
    case "later":
      return `${place}, after ${waitedFor(shown)}`;
    case "done":
      return `${place}, all booked`;
  }
};

/** Why a later step is not the one to run: "Step 1, JLP runs first." */
export const stepWaits = (step: JobStep): string => {
  const first = waitedFor(step);
  return first === "" ? "" : `${first[0]!.toUpperCase()}${first.slice(1)} runs first.`;
};
