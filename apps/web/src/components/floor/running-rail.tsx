import { useAtomSet } from "@effect/atom-react";
import type { FloorJob, ProductionTimer, TimerKind } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { PackagePlusIcon, PauseIcon, PlayIcon, SquareIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { discardTimerAtom, stopTimerAtom, timerKeys } from "@/rpc/floor";
import { kindLabel, kindSolid, timerLabel } from "./kinds";
import { formatClock, secondsNow, useSeconds } from "./live";
import { minutesText, runPace, setupPace } from "./pace";
import { BookedHours, Rail, RailButtons } from "./rail";
import { AddCountDialog, DowntimeDialog, type RunQuantities, StopRunDialog } from "./timer-dialogs";
import { Alert, bigButton, ControlButton, FloorDialog } from "./touch";

/** At the top, clear of the buttons. */
const say = (message: string) =>
  toast.success(message, { position: "top-center", className: "!text-lg !py-4" });

/** A timer can be thrown away on the tablet for this long; after that the office does it. */
const MISTAKE_SECONDS = 300;

interface Ask {
  readonly dialog: "stop" | "count" | "down" | "discard";
  /** When the button was pressed: typing the quantities does not add run time. */
  readonly stoppedAt: Date;
  /** One per press: a retry after a lost answer stops and books once. */
  readonly idempotencyKey: string;
}

/** What a button did, for the spinner on it while the server answers. */
type Action = TimerKind | "stop";

/** The clock on the machine, and what can be done with it. */
export function RunningRail({
  timer,
  job,
  fetchedAt,
  locked,
  onChanged,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly fetchedAt: number;
  /** An action was taken and its result is not on the screen yet. */
  readonly locked: boolean;
  /** The timer was stopped; `left` says whether the machine is done with the job. */
  readonly onChanged: (left: boolean) => void;
}) {
  const stop = useAtomSet(stopTimerAtom, { mode: "promiseExit" });
  const discard = useAtomSet(discardTimerAtom, { mode: "promiseExit" });
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [pressed, setPressed] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { canCall } = useAccess();
  const disabled = busy || locked || !canCall("stopTimer");

  const press = (): Omit<Ask, "dialog"> => ({
    stoppedAt: new Date(
      timer.startedAt.getTime() + secondsNow(timer.elapsedSeconds, fetchedAt) * 1000,
    ),
    idempotencyKey: crypto.randomUUID(),
  });
  const open = (dialog: Ask["dialog"]) => {
    setError(null);
    setAsk({ dialog, ...press() });
  };

  const send = async (
    at: Omit<Ask, "dialog">,
    options: {
      readonly quantities?: RunQuantities | null;
      readonly finished?: boolean;
      readonly next?: { readonly kind: TimerKind; readonly reason?: string | null };
    },
  ) => {
    setBusy(true);
    setPressed(options.next?.kind ?? "stop");
    setError(null);
    const q = options.quantities;
    const exit = await stop({
      payload: {
        timerId: timer.id,
        stoppedAt: at.stoppedAt,
        idempotencyKey: at.idempotencyKey,
        ...(q ? { goodQty: q.goodQty } : {}),
        ...(q && q.scrapQty > 0 ? { scrapQty: q.scrapQty } : {}),
        ...(q?.wasteReasonCode ? { wasteReasonCode: q.wasteReasonCode } : {}),
        ...(options.finished !== undefined ? { completeOperation: options.finished } : {}),
        ...(options.next
          ? {
              next: {
                kind: options.next.kind,
                ...(options.next.reason ? { downtimeReasonCode: options.next.reason } : {}),
              },
            }
          : {}),
      },
      reactivityKeys: timerKeys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    setAsk(null);
    onChanged(exit.value.next === null && options.finished === true);
    if (q && q.goodQty + q.scrapQty > 0) {
      say(`Booked ${formatInteger(q.goodQty)} good on job ${timer.woNo}`);
    } else if (!options.next) {
      say(`${kindLabel[timer.kind]} stopped on job ${timer.woNo}`);
    }
  };

  const throwAway = async () => {
    setBusy(true);
    setError(null);
    const exit = await discard({ payload: { timerId: timer.id }, reactivityKeys: timerKeys });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    setAsk(null);
    onChanged(false);
  };

  const spinning = busy || locked ? pressed : null;
  const carryOn = (kind: TimerKind) => void send(press(), { next: { kind } });
  const downtime = (
    <ControlButton
      icon={PauseIcon}
      label="Downtime"
      busy={spinning === "down"}
      disabled={disabled}
      variant="outline"
      className="bg-card [&>svg]:text-floor-down dark:[&>svg]:text-critical-ink"
      onClick={() => open("down")}
    />
  );
  const stopButton = (
    <ControlButton
      icon={SquareIcon}
      label="Stop"
      detail={timer.kind === "run" ? "Count and book the run" : undefined}
      busy={spinning === "stop"}
      disabled={disabled}
      className={cn(timer.kind === "run" && "col-span-2 min-h-24 short:min-h-18")}
      onClick={() => (timer.kind === "run" ? open("stop") : void send(press(), {}))}
    />
  );

  return (
    <Rail>
      <TimerPanel timer={timer} job={job} fetchedAt={fetchedAt} />
      <div className="flex shrink-0 flex-col justify-end gap-3 short:wide:gap-1 sm:upright:w-[54%]">
        {error && ask === null && <Alert onDismiss={() => setError(null)}>{error}</Alert>}
        <Mistake
          timer={timer}
          fetchedAt={fetchedAt}
          disabled={disabled}
          onPress={() => open("discard")}
        />
        <RailButtons className="sm:upright:w-full sm:upright:flex-1">
          {timer.kind === "run" ? (
            <>
              <ControlButton
                icon={PackagePlusIcon}
                label="Add count"
                busy={spinning === "run"}
                disabled={disabled}
                variant="outline"
                className="bg-card [&>svg]:text-floor-run dark:[&>svg]:text-success-ink"
                onClick={() => open("count")}
              />
              {downtime}
              {stopButton}
            </>
          ) : (
            <>
              <ControlButton
                icon={PlayIcon}
                label={timer.kind === "down" ? "Back to run" : "Start run"}
                busy={spinning === "run"}
                disabled={disabled}
                className={cn(
                  kindSolid.run,
                  "hover:bg-floor-run/90 col-span-2 min-h-24 short:min-h-18",
                )}
                onClick={() => carryOn("run")}
              />
              {timer.kind === "down" ? (
                <ControlButton
                  icon={WrenchIcon}
                  label="Back to setup"
                  busy={spinning === "setup"}
                  disabled={disabled}
                  variant="outline"
                  className="bg-card [&>svg]:text-floor-setup dark:[&>svg]:text-info-ink"
                  onClick={() => carryOn("setup")}
                />
              ) : (
                downtime
              )}
              {stopButton}
            </>
          )}
        </RailButtons>
      </div>

      {ask?.dialog === "stop" && (
        <StopRunDialog
          timer={timer}
          job={job}
          busy={busy}
          error={error}
          onClose={() => setAsk(null)}
          onStop={(quantities, finished) => send(ask, { quantities, finished })}
        />
      )}
      {ask?.dialog === "count" && (
        <AddCountDialog
          timer={timer}
          job={job}
          busy={busy}
          error={error}
          onClose={() => setAsk(null)}
          onAdd={(quantities) => send(ask, { quantities, next: { kind: "run" } })}
        />
      )}
      {ask?.dialog === "down" && (
        <DowntimeDialog
          timer={timer}
          job={job}
          busy={busy}
          error={error}
          onClose={() => setAsk(null)}
          onStart={(reason, quantities) =>
            send(ask, { quantities, next: { kind: "down", reason } })
          }
        />
      )}
      {ask?.dialog === "discard" && (
        <FloorDialog
          title="Throw this timer away?"
          description={`Its time is not booked to job ${timer.woNo}.`}
          onClose={() => setAsk(null)}
          className="sm:max-w-lg"
        >
          {error && <Alert>{error}</Alert>}
          <div className="grid grid-cols-2 gap-4">
            <Button variant="outline" className={bigButton} onClick={() => setAsk(null)}>
              Keep it
            </Button>
            <Button variant="destructive" className={bigButton} disabled={busy} onClick={throwAway}>
              Throw away
            </Button>
          </div>
        </FloorDialog>
      )}
    </Rail>
  );
}

interface RunningTimer {
  readonly timer: ProductionTimer;
  readonly fetchedAt: number;
}

/** What the machine is doing, in one colour with the clock as large as it fits. */
function TimerPanel({ timer, job, fetchedAt }: RunningTimer & { readonly job: FloorJob | null }) {
  const seconds = useSeconds(timer.elapsedSeconds, fetchedAt);
  const clock = formatClock(seconds);
  const share = timer.plannedQty > 0 ? Math.min(1, timer.bookedQty / timer.plannedQty) : 0;
  return (
    <section
      aria-label="Running timer"
      className={cn(
        "@container flex min-h-fit flex-1 flex-col justify-between gap-3 rounded-2xl p-5 short:wide:gap-1 short:wide:p-4",
        kindSolid[timer.kind],
      )}
    >
      <div>
        <div className="flex items-center gap-3">
          <span className="size-4 shrink-0 animate-pulse rounded-full bg-white motion-reduce:animate-none" />
          <h2 className="text-2xl leading-tight font-semibold">{timerLabel(timer)}</h2>
        </div>
        <div
          role="timer"
          aria-label={`${kindLabel[timer.kind]} time`}
          className={cn(
            "my-2 short:my-1 leading-none font-semibold tracking-[-0.05em] tabular",
            clock.length > 5
              ? "text-[25cqw] short:wide:text-[22cqw]"
              : "text-[33cqw] short:wide:text-[27cqw]",
          )}
        >
          {clock}
        </div>
        <Pace timer={timer} job={job} seconds={seconds} />
      </div>
      <div className="space-y-3">
        <div className="max-sm:flex max-sm:items-baseline max-sm:gap-3 short:wide:flex short:wide:items-baseline short:wide:gap-3">
          <p className="text-xl font-semibold whitespace-nowrap">
            Job <span className="font-mono">{timer.woNo}</span>
          </p>
          <p className="min-w-0 truncate text-lg opacity-90">{timer.operatorName}</p>
        </div>
        {/* Where there is no room for it, the open job shows the same. */}
        <div className="space-y-2 max-sm:hidden short:wide:hidden">
          <p className="text-lg tabular">
            {formatInteger(timer.bookedQty)} of {formatInteger(timer.plannedQty)} booked
          </p>
          <div
            role="progressbar"
            aria-label="Quantity booked"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
            className="h-3 overflow-hidden rounded-full bg-white/25"
          >
            <div className="h-full rounded-full bg-white" style={{ width: `${share * 100}%` }} />
          </div>
        </div>
        {job && <BookedHours job={job} running={{ kind: timer.kind, seconds }} />}
      </div>
    </section>
  );
}

/** The clock against the plan. Says nothing when the route has no times to compare with. */
function Pace({
  timer,
  job,
  seconds,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly seconds: number;
}) {
  if (job === null || timer.kind === "down") return null;
  if (timer.kind === "setup") {
    const pace = setupPace({
      elapsedSeconds: seconds,
      bookedHours: job.setupHours,
      plannedMinutes: job.setupMinutes,
    });
    if (pace === null) return null;
    return (
      <p className="text-lg font-medium">
        {pace.minutesLeft >= 0
          ? `${minutesText(pace.minutesLeft)} left of ${minutesText(job.setupMinutes)}`
          : `${minutesText(-pace.minutesLeft)} over the ${minutesText(job.setupMinutes)} planned`}
      </p>
    );
  }
  const pace = runPace({
    elapsedSeconds: seconds,
    runSpeed: job.runSpeed,
    remainingQty: job.remainingQty,
  });
  if (pace === null) return null;
  return (
    <p className="text-lg font-medium tabular">
      {pace.minutesLeft > 0
        ? `Plan: ${formatInteger(pace.expected)} made by now, ${minutesText(pace.minutesLeft)} left`
        : "Past the planned run time"}
    </p>
  );
}

function Mistake({
  timer,
  fetchedAt,
  disabled,
  onPress,
}: RunningTimer & { readonly disabled: boolean; readonly onPress: () => void }) {
  if (useSeconds(timer.elapsedSeconds, fetchedAt) > MISTAKE_SECONDS) return null;
  return (
    <Button
      variant="ghost"
      className="text-muted-foreground h-12 self-center text-base"
      disabled={disabled}
      onClick={onPress}
    >
      Started by mistake?
    </Button>
  );
}
