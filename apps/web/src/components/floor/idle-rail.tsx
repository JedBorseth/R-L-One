import type { FloorJob, TimerKind } from "@rl-one/domain";
import { ArrowRightIcon, PackageOpenIcon, PauseIcon, PlayIcon, WrenchIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useBoardStatus } from "@/components/production/board-status";
import { stepSentence, stepWaits } from "@/components/production/job-step-text";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { BookingWarningNote } from "./job-flags";
import { kindSolid } from "./kinds";
import { minutesText } from "./pace";
import { BookedHours, Rail, RailButtons } from "./rail";
import { startProblems } from "./start-checks";
import { bigButton, ControlButton, card } from "./touch";

/** The controls while no timer runs: start one on the open job, or open the next job. */
export function IdleRail({
  job,
  nextJob,
  summary,
  disabled,
  starting,
  onOpen,
  onStart,
  onIssue,
}: {
  /** The job open beside the controls. */
  readonly job: FloorJob | null;
  /** How the machine's day is going, under the controls while no job is open. */
  readonly summary?: ReactNode;
  readonly nextJob: FloorJob | null;
  readonly disabled: boolean;
  /** The timer asked for, until it shows. */
  readonly starting: TimerKind | null;
  readonly onOpen: (job: FloorJob) => void;
  readonly onStart: (job: FloorJob, kind: TimerKind) => void;
  /** Opens Issue board for the job. */
  readonly onIssue: () => void;
}) {
  const { canCall } = useAccess();
  // Hooks before the early return: the board status of the open job, if any.
  const board = useBoardStatus(job?.woNo ?? 0);
  if (job === null) {
    return (
      <Rail>
        <section aria-label="Machine" className={cn(card, "flex flex-col gap-4 p-5")}>
          <div>
            <h2 className="flex items-center gap-2.5 text-2xl font-semibold tracking-[-0.02em]">
              <span className="bg-muted-foreground/50 size-3 rounded-full" aria-hidden />
              No timer is running
            </h2>
            <p className="text-muted-foreground mt-1 text-lg">
              {nextJob ? "Open a job to start its setup or run." : "Scan a job sheet to start."}
            </p>
          </div>
          {nextJob && (
            <Button
              className={cn(bigButton, "h-auto min-h-20 justify-between py-3 text-left")}
              onClick={() => onOpen(nextJob)}
            >
              <span className="min-w-0">
                <span className="block text-base font-normal opacity-80">Next job</span>
                <span className="line-clamp-2 block text-2xl whitespace-normal">
                  <span className="font-mono">{nextJob.woNo}</span>
                  {nextJob.customerName && (
                    <span className="text-xl font-medium"> · {nextJob.customerName}</span>
                  )}
                </span>
                {nextJob.step?.state === "later" && (
                  <span className="block text-base font-normal">{stepSentence(nextJob.step)}</span>
                )}
              </span>
              <ArrowRightIcon className="size-8" />
            </Button>
          )}
        </section>
        {/* Upright, the controls lie across the bottom: no room for the day there. */}
        {summary && <div className="contents upright:hidden">{summary}</div>}
      </Rail>
    );
  }
  // Every reason, with who puts it right (Trello card 102); some only warn.
  const problems = startProblems(job, {
    board,
    canBook: canCall("startTimer"),
    canIssue: canCall("issueMaterial"),
  });
  const stops = problems.filter((p) => p.stops);
  const blocked = stops.length > 0;
  // The booking warning has its own line; the rest (tooling, ink) are listed under it.
  const warnings = problems.filter((p) => !p.stops && p.key !== "sheet" && p.key !== "previous");
  const bookingWho = problems.find((p) => p.key === "sheet" || p.key === "previous")?.who;
  // Its job has an earlier step to run first. The planner's order is a guide, so it can start.
  const waits = job.step?.state === "later" ? job.step : null;
  const runMinutes = job.runSpeed > 0 ? (job.remainingQty / job.runSpeed) * 60 : null;
  return (
    <Rail>
      <section aria-label="Machine" className={cn(card, "flex flex-1 flex-col gap-4 p-5")}>
        <div className="flex-1">
          <h2 className="text-2xl font-semibold tracking-[-0.02em]">
            {blocked ? "Can't start this job" : waits ? "Not its turn yet" : "Ready to start"}
          </h2>
          <p className="text-muted-foreground text-lg">
            Job <span className="font-mono">{job.woNo}</span>
            {!blocked && waits && `. ${stepWaits(waits)} You can still start it.`}
          </p>
          {!blocked && (
            <BookingWarningNote job={job} what="start" who={bookingWho} className="mt-2" />
          )}
          {!blocked && warnings.length > 0 && (
            <ul data-testid="start-warnings" className="mt-2 space-y-1.5">
              {warnings.map((w) => (
                <li
                  key={w.key}
                  className="bg-warning-soft text-warning-ink rounded-lg px-3 py-1.5 text-base font-medium"
                >
                  {w.text} {w.who}
                </li>
              ))}
            </ul>
          )}
          {job.heldSetupSeconds + job.heldRunSeconds > 0 && (
            <p className="mt-2 text-lg font-medium">
              {minutesText((job.heldSetupSeconds + job.heldRunSeconds) / 60)} stopped for now
              earlier; it is booked with the next timer.
            </p>
          )}
        </div>
        <BookedHours job={job} />
      </section>
      {blocked ? (
        <div
          role="status"
          data-testid="cant-start"
          className="bg-critical-soft text-critical-ink space-y-3 rounded-2xl p-5 text-xl font-medium"
        >
          {stops.map((p) => (
            <p key={p.key}>
              {p.text} <span className="font-semibold">{p.who}</span>
            </p>
          ))}
          {stops.some((p) => p.issues) && (
            <Button className={cn(bigButton, "w-full")} onClick={onIssue}>
              <PackageOpenIcon />
              Issue board
            </Button>
          )}
        </div>
      ) : (
        <RailButtons className="wide:max-h-128 wide:min-h-72 wide:flex-[3] wide:grid-rows-[1fr_1fr_auto]">
          <ControlButton
            icon={WrenchIcon}
            label="Start setup"
            detail={job.setupMinutes > 0 ? `${minutesText(job.setupMinutes)} planned` : undefined}
            busy={starting === "setup"}
            disabled={disabled}
            className={cn(
              kindSolid.setup,
              "hover:bg-floor-setup/90 col-span-2 min-h-24 short:min-h-18",
            )}
            onClick={() => onStart(job, "setup")}
          />
          <ControlButton
            icon={PlayIcon}
            label="Start run"
            detail={runMinutes === null ? undefined : `${minutesText(runMinutes)} planned`}
            busy={starting === "run"}
            disabled={disabled}
            className={cn(
              kindSolid.run,
              "hover:bg-floor-run/90 col-span-2 min-h-24 short:min-h-18",
            )}
            onClick={() => onStart(job, "run")}
          />
          <ControlButton
            icon={PauseIcon}
            label="Start downtime"
            busy={starting === "down"}
            disabled={disabled}
            variant="outline"
            className="bg-card col-span-2 [&>svg]:text-floor-down dark:[&>svg]:text-critical-ink"
            onClick={() => onStart(job, "down")}
          />
        </RailButtons>
      )}
    </Rail>
  );
}
