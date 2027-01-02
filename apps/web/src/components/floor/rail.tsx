import type { FloorJob, TimerKind } from "@rl-one/domain";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { kindLabel } from "./kinds";
import { minutesText } from "./pace";

/**
 * The machine's controls. On a tablet on its side they stand at the right, under the thumb;
 * upright, they lie across the bottom with the clock at the left. They never scroll away.
 */
export function Rail({ children }: { readonly children: ReactNode }) {
  return (
    <aside
      aria-label="Controls"
      className="flex min-h-0 flex-col gap-3 overflow-y-auto p-1 pb-4 upright:border-t upright:p-4 sm:upright:flex-row"
    >
      {children}
    </aside>
  );
}

export function RailButtons({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid shrink-0 grid-cols-2 gap-3 sm:upright:w-[54%] sm:upright:auto-rows-fr",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** The one most likely to be pressed next. */
export const wideButton = "col-span-2 min-h-24 short:min-h-18";

/**
 * Time on the step so far, by kind: booked, kept by timers stopped for now, and the running
 * timer's.
 */
export function BookedHours({
  job,
  running,
}: {
  readonly job: FloorJob;
  readonly running?: { readonly kind: TimerKind; readonly seconds: number };
}) {
  const booked: Record<TimerKind, number> = {
    setup: job.setupHours + job.heldSetupSeconds / 3600,
    run: job.runHours + job.heldRunSeconds / 3600,
    down: job.downHours,
  };
  return (
    <dl
      aria-label="Time on this job"
      className="max-sm:hidden short:wide:hidden grid grid-cols-3 gap-2 border-t border-current/15 pt-3"
    >
      {(["setup", "run", "down"] as const).map((kind) => (
        <div key={kind}>
          <dt className="text-base opacity-75">{kindLabel[kind]}</dt>
          <dd className="text-lg font-semibold tabular">
            {minutesText(booked[kind] * 60 + (running?.kind === kind ? running.seconds / 60 : 0))}
          </dd>
        </div>
      ))}
    </dl>
  );
}
