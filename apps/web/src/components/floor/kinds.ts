import type { ProductionTimer, TimerKind } from "@rl-one/domain";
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

/** The running screen's colours, readable from across the machine. */
export const kindPanel: Record<TimerKind, string> = {
  setup: "bg-info-soft text-info-ink border-info",
  run: "bg-success-soft text-success-ink border-success",
  down: "bg-critical-soft text-critical-ink border-critical",
};

/** "Downtime: Forklift" */
export const timerLabel = (timer: Pick<ProductionTimer, "kind" | "downtimeReason">) =>
  timer.kind === "down" && timer.downtimeReason
    ? `${kindLabel.down}: ${timer.downtimeReason}`
    : kindLabel[timer.kind];
