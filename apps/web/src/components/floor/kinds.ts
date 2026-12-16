import type { PauseReason, ProductionTimer, TimerKind } from "@rl-one/domain";
import type { Tone } from "@/components/app/page";

export const kindLabel: Record<TimerKind, string> = {
  setup: "Setup",
  run: "Run",
  down: "Downtime",
};

export const kindTone: Record<TimerKind, Tone> = {
  setup: "info",
  run: "success",
  down: "critical",
};

/** Quiet panels for a timer among other things: the office's lists, the machine picker. */
export const kindPanel: Record<TimerKind, string> = {
  setup: "bg-info-soft text-info-ink border-info",
  run: "bg-success-soft text-success-ink border-success",
  down: "bg-critical-soft text-critical-ink border-critical",
};

/** Solid fills for the tablet's clock and its start buttons, so a colour always means a kind. */
export const kindSolid: Record<TimerKind, string> = {
  setup: "bg-floor-setup text-white",
  run: "bg-floor-run text-white",
  down: "bg-floor-down text-white",
};

/** "Downtime: Forklift" */
export const timerLabel = (timer: Pick<ProductionTimer, "kind" | "downtimeReason">) =>
  timer.kind === "down" && timer.downtimeReason
    ? `${kindLabel.down}: ${timer.downtimeReason}`
    : kindLabel[timer.kind];

export const pauseReasonLabel: Record<PauseReason, string> = {
  break: "Break",
  lunch: "Lunch",
  other_job: "Another job",
  waiting: "Waiting",
  other: "Other",
};

/** "Paused: Lunch" */
export const pauseLabel = (timer: Pick<ProductionTimer, "pauseReason">) =>
  timer.pauseReason ? `Paused: ${pauseReasonLabel[timer.pauseReason]}` : "Paused";
