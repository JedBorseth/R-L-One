import type { JobStep } from "@rl-one/domain";
import { CheckIcon, HourglassIcon, PlayIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { shownStep, stepCount, stepStatus, stepStatusShort } from "./job-step-text";

const stepIcon = {
  current: PlayIcon,
  started: PlayIcon,
  later: HourglassIcon,
  done: CheckIcon,
} as const;

/** The step's own colours: solid green to run now, blue once started, a dashed outline to wait. */
export const stepChip: Record<JobStep["state"], string> = {
  current: "border-success-ink bg-success-ink text-background font-semibold",
  started: "border-info-ink text-info-ink bg-info-soft font-semibold",
  later: "border-muted-foreground/60 text-muted-foreground border-dashed font-medium",
  done: "border-border text-success-ink bg-success-soft font-medium",
};

export function StepIcon({
  state,
  className,
}: {
  readonly state: JobStep["state"];
  readonly className?: string;
}) {
  const Icon = stepIcon[state];
  return (
    <Icon
      aria-hidden
      className={cn("shrink-0", state === "current" && "fill-current", className)}
    />
  );
}

/**
 * Which of the job's steps this is and whether it is the one to run, on one line: "▶ 1/3
 * Current step", "2/3 After step 1, JLP". Nothing for a job of one step.
 */
export function StepLine({
  step,
  detail,
  title,
  short = false,
  className,
}: {
  readonly step: JobStep | undefined;
  /** Said after the step it waits for, such as when that is planned. */
  readonly detail?: string | undefined;
  /** Where no tooltip of its own says it in full. */
  readonly title?: string;
  /** In a narrow column: "Current", "After JLP", on two lines rather than cut. Give it a `title`. */
  readonly short?: boolean;
  readonly className?: string;
}) {
  const shown = shownStep(step);
  if (shown === null) return null;
  return (
    <span
      data-step={shown.state}
      title={title}
      className={cn("flex min-w-0 items-center gap-1 text-[10px] leading-tight", className)}
    >
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-0.5 rounded border px-1 py-px tabular",
          stepChip[shown.state],
        )}
      >
        <StepIcon state={shown.state} className="size-[0.85em]" />
        {stepCount(shown)}
      </span>
      <span
        className={cn(
          short ? "min-w-0 wrap-break-word whitespace-normal" : "truncate",
          shown.state === "current"
            ? "text-success-ink font-semibold"
            : shown.state === "started"
              ? "text-info-ink font-medium"
              : "text-muted-foreground",
        )}
      >
        {short ? stepStatusShort(shown) : stepStatus(shown)}
        {shown.state === "later" && detail}
      </span>
    </span>
  );
}
