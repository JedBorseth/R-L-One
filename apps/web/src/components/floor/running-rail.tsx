import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type FloorJob,
  type PauseReason,
  ProductionTimer,
  type ReferenceCode,
  type TimerKind,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import {
  CirclePauseIcon,
  CoffeeIcon,
  LoaderCircleIcon,
  PackagePlusIcon,
  PauseIcon,
  PlayIcon,
  SquareIcon,
  UsersIcon,
  WrenchIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import {
  discardTimerAtom,
  holdTimerAtom,
  pauseTimerAtom,
  resumeTimerAtom,
  setTimerHelpersAtom,
  stopTimerAtom,
  timerKeys,
} from "@/rpc/floor";
import { worksOrderQuery } from "@/rpc/production";
import { bookedElsewhere } from "./booked-elsewhere";
import { kindLabel, kindSolid, pauseLabel, timerLabel } from "./kinds";
import { formatClock, lastKnown, serverNow, timerClock, useTimerClock } from "./live";
import { longClock } from "./long-clock";
import { minutesText, runPace, setupPace } from "./pace";
import { BookedHours, Rail, RailButtons } from "./rail";
import {
  AddCountDialog,
  ClockTimeDialog,
  DowntimeDialog,
  HandOverDialog,
  HelpersDialog,
  PauseDialog,
  type RunQuantities,
  StopRunDialog,
} from "./timer-dialogs";
import { Alert, bigButton, ControlButton, FloorDialog } from "./touch";

/** The server answered no: nothing was booked. Anything else may have gone through. */
const wasRefused = (exit: Exit.Failure<unknown, unknown>) => {
  const failure = Cause.squash(exit.cause);
  return (
    typeof failure === "object" &&
    failure !== null &&
    "_tag" in failure &&
    ["InvalidState", "ValidationFailed", "NotFound"].includes(String(failure._tag))
  );
};

/** At the top, clear of the buttons; with a button to press when there is one. */
const say = (message: string, action?: { readonly label: string; readonly onClick: () => void }) =>
  toast.success(message, {
    position: "top-center",
    className: "!text-lg !py-4",
    ...(action
      ? {
          action,
          duration: 30_000,
          classNames: { actionButton: "!h-14 !rounded-xl !px-6 !text-lg !font-semibold" },
        }
      : {}),
  });

/** A timer can be thrown away on the tablet for this long; after that the office does it. */
const MISTAKE_SECONDS = 300;

/** Something asked from outside the rail: the header's Hand over, a problem's Stopped. */
export type RailRequest = "handover" | "stopped";

interface Ask {
  readonly dialog:
    | "stop"
    | "count"
    | "down"
    | "stopped"
    | "handover"
    | "discard"
    | "pause"
    | "helpers"
    | "time";
  /** When the button was pressed: typing the quantities does not add run time. */
  readonly stoppedAt: Date;
  /** One per press: a retry after a lost answer stops and books once. */
  readonly idempotencyKey: string;
  /** The clock looked forgotten (`dialog: "time"`): what it says, and what was pressed. */
  readonly clock?: {
    readonly seconds: number;
    readonly plannedMinutes: number | null;
    /** The next question, the kind to start, or null to just stop. */
    readonly then:
      | { readonly dialog: "stop" | "count" | "down" | "stopped" | "handover" }
      | { readonly kind: TimerKind }
      | null;
  };
  /** The minutes it really ran, when the clock was put right. */
  readonly workedMinutes?: number;
}

type Counts = Omit<Ask, "dialog">;

/** What a button did, for the spinner on it while the server answers. */
type Action = TimerKind | "stop" | "handover" | "pause" | "resume" | "hold";

/** The time kept from earlier on the step for this kind of timer, by timers stopped for now. */
const heldSeconds = (timer: ProductionTimer, job: FloorJob | null) =>
  job === null
    ? 0
    : timer.kind === "setup"
      ? job.heldSetupSeconds
      : timer.kind === "run"
        ? job.heldRunSeconds
        : 0;

/** The clock on the machine, and what can be done with it. */
export function RunningRail({
  timer,
  current,
  job,
  fetchedAt,
  locked,
  request = null,
  onRequestTaken,
  takers,
  everyone,
  onHandedOver,
  onChanged,
  onPaused,
  onOfferTag,
  onAsking,
}: {
  /** With a dialog open, the timer it was opened on. */
  readonly timer: ProductionTimer;
  /** The step's timer now: another one, or none, once another screen has changed it. */
  readonly current: ProductionTimer | null;
  readonly job: FloorJob | null;
  readonly fetchedAt: number;
  /** An action was taken and its result is not on the screen yet. */
  readonly locked: boolean;
  /** Opens its dialog, once: `onRequestTaken` clears it. */
  readonly request?: RailRequest | null;
  readonly onRequestTaken: () => void;
  /** Who can take the machine over. */
  readonly takers: ReadonlyArray<ReferenceCode>;
  /** Who can be put on the run beside its operator. */
  readonly everyone: ReadonlyArray<ReferenceCode>;
  readonly onHandedOver: (operator: ReferenceCode) => void;
  /**
   * The timer was stopped; `left` says whether the machine is done with the job, `booked` the
   * good quantity it booked.
   */
  readonly onChanged: (left: boolean, booked: number) => void;
  /** It was paused or resumed: still on the machine. */
  readonly onPaused: () => void;
  /** A count was booked: offer production tags for it (Trello card 103). */
  readonly onOfferTag?: ((quantity: number) => void) | undefined;
  /** A dialog opened or closed: what is typed in it outlives a change from another screen. */
  readonly onAsking: (open: boolean) => void;
}) {
  const stop = useAtomSet(stopTimerAtom, { mode: "promiseExit" });
  const discard = useAtomSet(discardTimerAtom, { mode: "promiseExit" });
  const pauseTimer = useAtomSet(pauseTimerAtom, { mode: "promiseExit" });
  const resumeTimer = useAtomSet(resumeTimerAtom, { mode: "promiseExit" });
  const setHelpers = useAtomSet(setTimerHelpersAtom, { mode: "promiseExit" });
  const holdTimer = useAtomSet(holdTimerAtom, { mode: "promiseExit" });
  const [ask, setShown] = useState<Ask | null>(null);
  const setAsk = (next: Ask | null) => {
    setShown(next);
    onAsking(next !== null);
  };
  const [busy, setBusy] = useState(false);
  const [pressed, setPressed] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The last press got no answer: it may be booked, so the same press is sent again as it was. */
  const [unanswered, setUnanswered] = useState(false);
  const { canCall } = useAccess();
  const disabled = busy || locked || !canCall("stopTimer");
  const paused = timer.pausedAt !== null;

  // While a count was being typed another screen booked, paused or stopped the run.
  const moved = ask !== null && !busy && !unanswered && current?.id !== timer.id;
  /** What a typed count can still be booked on: the same run, on its new timer. */
  const bookable = !moved ? timer : current?.kind === timer.kind ? current : null;
  const ended = moved && bookable === null;
  const record = lastKnown(
    useAtomValue(queryIf(ended && canCall("getWorksOrder"), () => worksOrderQuery(timer.woNo))),
  )?.value;
  const movedText = !moved
    ? null
    : bookable
      ? `This run was changed from another screen: ${formatInteger(bookable.bookedQty)} are booked now, and what is typed here is not. Check it, then press again to book it.`
      : bookedElsewhere(
          timer,
          record?.bookings ?? null,
          (code) => everyone.find((o) => o.code === code)?.description || code,
        );
  /** The timer the dialogs show; ended, with what is booked on the step now. */
  const shown =
    bookable ??
    new ProductionTimer({
      ...timer,
      bookedQty:
        record?.operations.find((o) => o.id === timer.operationId)?.bookedQty ?? timer.bookedQty,
    });
  /** What the dialogs say went wrong: that the run is over matters more than a refused press. */
  const problem = ended ? movedText : (error ?? movedText);

  const press = (): Counts => ({
    stoppedAt: serverNow(timer, fetchedAt),
    idempotencyKey: crypto.randomUUID(),
  });
  /** A press that books the clock's time: a clock that looks forgotten is asked about first. */
  const pressBooking = (then: NonNullable<Ask["clock"]>["then"]) => {
    setError(null);
    const at = press();
    const { seconds, pausedFor } = timerClock(timer, fetchedAt);
    const long = longClock({ timer, job, seconds, pausedFor, now: at.stoppedAt });
    if (long) setAsk({ dialog: "time", ...at, clock: { ...long, seconds, then } });
    else if (then !== null && "dialog" in then) setAsk({ dialog: then.dialog, ...at });
    else void send(at, then ? { next: { kind: then.kind } } : {});
  };
  const open = (dialog: Ask["dialog"]) => {
    if (
      dialog === "stop" ||
      dialog === "count" ||
      dialog === "down" ||
      dialog === "stopped" ||
      dialog === "handover"
    ) {
      return pressBooking({ dialog });
    }
    setError(null);
    setAsk({ dialog, ...press() });
  };

  useEffect(() => {
    if (request === null) return;
    onRequestTaken();
    if (canCall("stopTimer") && !busy) open(request);
  }, [request]);

  const send = async (
    at: Counts,
    options: {
      readonly quantities?: RunQuantities | null;
      readonly finished?: boolean;
      readonly next?: {
        readonly kind: TimerKind;
        readonly reason?: string | null;
        /** Who takes over; the same operator when left out. */
        readonly operator?: ReferenceCode;
      };
    },
  ) => {
    if (bookable === null) return setError(movedText);
    setBusy(true);
    setPressed(options.next?.operator ? "handover" : (options.next?.kind ?? "stop"));
    setError(null);
    const q = options.quantities;
    const exit = await stop({
      payload: {
        timerId: bookable.id,
        stoppedAt: moved ? serverNow(bookable, fetchedAt) : at.stoppedAt,
        idempotencyKey: at.idempotencyKey,
        // Said of the clock it was asked about, not of one another screen started since.
        ...(at.workedMinutes !== undefined && !moved ? { workedMinutes: at.workedMinutes } : {}),
        ...(q?.note ? { notes: q.note } : {}),
        ...(q ? { goodQty: q.goodQty } : {}),
        ...(q && q.scrapQty > 0 ? { scrapQty: q.scrapQty } : {}),
        ...(q?.wasteReasonCode ? { wasteReasonCode: q.wasteReasonCode } : {}),
        ...(options.finished !== undefined ? { completeOperation: options.finished } : {}),
        ...(options.next
          ? {
              next: {
                kind: options.next.kind,
                ...(options.next.reason ? { downtimeReasonCode: options.next.reason } : {}),
                ...(options.next.operator ? { operatorCode: options.next.operator.code } : {}),
              },
            }
          : {}),
      },
      reactivityKeys: timerKeys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setUnanswered(!wasRefused(exit));
      setError(describeFailure(exit));
      return;
    }
    setUnanswered(false);
    setAsk(null);
    // As the server has it: a press sent again returns the first one's figures.
    const booked = exit.value.booking?.goodQty ?? q?.goodQty ?? 0;
    if (options.next?.operator) {
      onHandedOver(options.next.operator);
      say(
        `${options.next.operator.description || options.next.operator.code} has taken over job ${timer.woNo}`,
      );
    }
    onChanged(exit.value.next === null && options.finished === true, booked);
    if (q && q.goodQty + q.scrapQty > 0) {
      // Offers the production tags for what came off, with the quantity in (Trello card 103).
      say(
        `Booked ${formatInteger(booked)} good on job ${timer.woNo}`,
        booked > 0 && onOfferTag
          ? { label: "Print tag", onClick: () => onOfferTag(booked) }
          : undefined,
      );
    } else if (!options.next) {
      say(`${kindLabel[timer.kind]} stopped on job ${timer.woNo}`);
    }
  };

  /** Pause, resume or stop for now: the timer stays the same record, nothing is booked. */
  const change = async (
    action: "pause" | "resume" | "hold",
    call: () => Promise<Exit.Exit<ProductionTimer, unknown>>,
  ) => {
    setBusy(true);
    setPressed(action);
    setError(null);
    const exit = await call();
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    setAsk(null);
    if (action === "hold") {
      onChanged(false, 0);
      say(`${kindLabel[timer.kind]} stopped for now on job ${timer.woNo}; its time is kept`);
    } else onPaused();
  };
  const pause = (reason: PauseReason | null) =>
    change("pause", () =>
      pauseTimer({
        payload: { timerId: timer.id, ...(reason ? { reason } : {}) },
        reactivityKeys: timerKeys,
      }),
    );
  const resume = () =>
    change("resume", () =>
      resumeTimer({ payload: { timerId: timer.id }, reactivityKeys: timerKeys }),
    );
  /** At the press of Pause when it was asked there, or now. */
  const hold = (at: Counts = press()) => {
    return change("hold", () =>
      holdTimer({
        payload: { timerId: timer.id, stoppedAt: at.stoppedAt, idempotencyKey: at.idempotencyKey },
        reactivityKeys: timerKeys,
      }),
    );
  };

  const saveHelpers = async (operatorCodes: ReadonlyArray<ReferenceCode["code"]>) => {
    setBusy(true);
    setError(null);
    const exit = await setHelpers({
      payload: { timerId: (current ?? timer).id, operatorCodes },
      reactivityKeys: timerKeys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeFailure(exit));
    setAsk(null);
    onPaused();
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
    onChanged(false, 0);
  };

  const spinning = busy || locked ? pressed : null;
  const carryOn = (kind: TimerKind) => pressBooking({ kind });
  const stopNow = () => pressBooking(timer.kind === "run" ? { dialog: "stop" } : null);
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
      onClick={stopNow}
    />
  );

  const clock = ask?.dialog === "time" ? (ask.clock ?? null) : null;

  return (
    <Rail>
      <TimerPanel
        timer={timer}
        job={job}
        fetchedAt={fetchedAt}
        onHelpers={disabled ? null : () => open("helpers")}
        pause={
          // Downtime counts for as long as the machine is down.
          timer.kind === "down" || paused
            ? null
            : { busy: spinning === "pause", disabled, onPress: () => open("pause") }
        }
      />
      <div className="flex shrink-0 flex-col justify-end gap-3 short:wide:gap-1 sm:upright:w-[54%]">
        {error && ask === null && <Alert onDismiss={() => setError(null)}>{error}</Alert>}
        <Mistake
          timer={timer}
          fetchedAt={fetchedAt}
          disabled={disabled}
          onPress={() => open("discard")}
        />
        <RailButtons className="sm:upright:w-full sm:upright:flex-1">
          {paused ? (
            <>
              <ControlButton
                icon={PlayIcon}
                label="Resume"
                detail={`Carry on the ${kindLabel[timer.kind].toLowerCase()}`}
                busy={spinning === "resume"}
                disabled={disabled}
                className={cn(
                  kindSolid[timer.kind],
                  "col-span-2 min-h-24 short:min-h-18 hover:opacity-90",
                )}
                onClick={() => void resume()}
              />
              <ControlButton
                icon={SquareIcon}
                label="Stop & book"
                detail={timer.kind === "run" ? "Count and book the run" : "Book the time"}
                busy={spinning === "stop"}
                disabled={disabled}
                onClick={stopNow}
              />
              <ControlButton
                icon={CirclePauseIcon}
                label="Stop for now"
                detail="Book the time later"
                busy={spinning === "hold"}
                disabled={disabled}
                variant="outline"
                className="bg-card"
                onClick={() => void hold()}
              />
            </>
          ) : timer.kind === "run" ? (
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

      {ask !== null && clock !== null && (
        <ClockTimeDialog
          timer={timer}
          seconds={clock.seconds}
          plannedMinutes={clock.plannedMinutes}
          goesOn={clock.then !== null && "dialog" in clock.then}
          busy={busy}
          ended={moved}
          error={
            ended
              ? movedText
              : moved
                ? "This clock was changed from another screen. Close this to see what is running now."
                : error
          }
          onClose={() => setAsk(null)}
          onAnswer={(minutes) => {
            const { clock: _, dialog: __, ...at } = ask;
            const answered = minutes === null ? at : { ...at, workedMinutes: minutes };
            const { then } = clock;
            if (then !== null && "dialog" in then) setAsk({ dialog: then.dialog, ...answered });
            else void send(answered, then ? { next: { kind: then.kind } } : {});
          }}
        />
      )}
      {ask?.dialog === "stop" && (
        <StopRunDialog
          timer={shown}
          job={job}
          busy={busy}
          error={problem}
          ended={ended}
          onClose={() => setAsk(null)}
          onStop={(quantities, finished) => send(ask, { quantities, finished })}
        />
      )}
      {ask?.dialog === "count" && (
        <AddCountDialog
          timer={shown}
          job={job}
          busy={busy}
          error={problem}
          ended={ended}
          onClose={() => setAsk(null)}
          onAdd={(quantities) => send(ask, { quantities, next: { kind: "run" } })}
        />
      )}
      {ask?.dialog === "helpers" && (
        <HelpersDialog
          timer={timer}
          operators={everyone.filter((o) => o.code !== timer.operatorCode)}
          busy={busy}
          error={error}
          onClose={() => setAsk(null)}
          onSave={(codes) => void saveHelpers(codes)}
        />
      )}
      {ask?.dialog === "handover" && (
        <HandOverDialog
          timer={shown}
          job={job}
          operators={takers.filter((o) => o.code !== shown.operatorCode)}
          busy={busy}
          error={problem}
          ended={ended}
          onClose={() => setAsk(null)}
          onHandOver={(operator, quantities) =>
            send(ask, {
              // A run has to say what it made; what is not counted now is counted at its end.
              quantities:
                timer.kind === "run"
                  ? (quantities ?? {
                      goodQty: 0,
                      scrapQty: 0,
                      wasteReasonCode: null,
                      note: null,
                    })
                  : null,
              next: { kind: timer.kind, reason: timer.downtimeReasonCode, operator },
            })
          }
        />
      )}
      {(ask?.dialog === "down" || ask?.dialog === "stopped") && (
        <DowntimeDialog
          reported={ask.dialog === "stopped"}
          timer={shown}
          job={job}
          busy={busy}
          error={problem}
          ended={ended}
          onClose={() => setAsk(null)}
          onStart={(reason, quantities) =>
            send(ask, { quantities, next: { kind: "down", reason } })
          }
        />
      )}
      {ask?.dialog === "pause" && (
        <PauseDialog
          timer={timer}
          busy={busy}
          error={error}
          onClose={() => setAsk(null)}
          onPause={(reason) => void pause(reason)}
          onHold={() => void hold(ask)}
        />
      )}
      {ask?.dialog === "discard" && (
        <FloorDialog
          title="Throw this timer away?"
          description={`Its time is not booked to job ${timer.woNo}.`}
          onClose={() => setAsk(null)}
          busy={busy}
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
function TimerPanel({
  timer,
  job,
  fetchedAt,
  onHelpers,
  pause,
}: RunningTimer & {
  readonly job: FloorJob | null;
  /** Says who else is on it; null where that can't be changed. */
  readonly onHelpers: (() => void) | null;
  /** The Pause button on the clock; null where the timer can't be paused. */
  readonly pause: {
    readonly busy: boolean;
    readonly disabled: boolean;
    readonly onPress: () => void;
  } | null;
}) {
  const { seconds, pausedFor } = useTimerClock(timer, fetchedAt);
  const paused = timer.pausedAt !== null;
  const held = heldSeconds(timer, job);
  const clock = formatClock(seconds);
  const share = timer.plannedQty > 0 ? Math.min(1, timer.bookedQty / timer.plannedQty) : 0;
  return (
    <section
      aria-label={paused ? "Paused timer" : "Running timer"}
      className={cn(
        "@container flex min-h-fit flex-1 flex-col justify-between gap-3 rounded-2xl p-5 short:wide:gap-1 short:wide:p-4",
        paused
          ? "bg-warning-soft text-warning-ink ring-warning ring-4 ring-inset"
          : kindSolid[timer.kind],
      )}
    >
      <div>
        <div className="flex items-center gap-3">
          {paused ? (
            <PauseIcon className="size-7 shrink-0 stroke-[2.5]" />
          ) : (
            <span className="size-4 shrink-0 animate-pulse rounded-full bg-white motion-reduce:animate-none" />
          )}
          <h2 className="min-w-0 flex-1 text-2xl leading-tight font-semibold">
            {paused ? pauseLabel(timer) : timerLabel(timer)}
          </h2>
          {paused && (
            <p className="shrink-0 text-2xl font-semibold tabular">
              <span className="font-medium">for </span>
              <span role="timer" aria-label="Paused for">
                {formatClock(pausedFor)}
              </span>
            </p>
          )}
          {pause && (
            <Button
              variant="outline"
              disabled={pause.disabled}
              onClick={pause.onPress}
              className={cn(
                bigButton,
                // Its height overlaps the clock's margin, so the clock keeps its size.
                "-my-4 h-14 shrink-0 border-white/50 bg-white/15 px-5 text-current hover:bg-white/25 hover:text-current dark:bg-white/15",
              )}
            >
              {pause.busy ? <LoaderCircleIcon className="animate-spin" /> : <CoffeeIcon />}
              Pause
            </Button>
          )}
        </div>
        <div
          role="timer"
          aria-label={`${kindLabel[timer.kind]} time`}
          className={cn(
            "my-2 short:my-1 leading-none font-semibold tracking-[-0.05em] tabular",
            paused && "opacity-60",
            clock.length > 5
              ? "text-[25cqw] short:wide:text-[22cqw]"
              : "text-[33cqw] short:wide:text-[27cqw]",
          )}
        >
          {clock}
        </div>
        {held > 0 && (
          <p className="text-lg font-medium">
            + {minutesText(held / 60)} kept from earlier, booked with this timer
          </p>
        )}
        {paused ? (
          <p className="text-lg font-medium">Not counting while paused</p>
        ) : (
          <Pace timer={timer} job={job} seconds={seconds + held} />
        )}
      </div>
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1 max-sm:flex max-sm:flex-wrap max-sm:items-baseline max-sm:gap-x-3 short:wide:flex short:wide:flex-wrap short:wide:items-baseline short:wide:gap-x-3">
            <p className="text-xl font-semibold whitespace-nowrap">
              Job <span className="font-mono">{timer.woNo}</span>
            </p>
            {/* Under the job where the button leaves too little room beside it for a name. */}
            <p className="line-clamp-2 max-w-full min-w-0 text-lg leading-tight opacity-90">
              {[timer.operatorName, ...timer.helpers.map((h) => h.name)].join(" + ")}
            </p>
          </div>
          {onHelpers && (
            <Button
              variant="outline"
              onClick={onHelpers}
              className={cn(
                bigButton,
                // Its height overlaps the space around it, so the clock keeps its size.
                "-my-3 h-14 shrink-0 border-white/50 bg-white/15 px-4 text-current hover:bg-white/25 hover:text-current dark:bg-white/15",
              )}
            >
              <UsersIcon />
              {timer.helpers.length === 0 ? "Add person" : "Who's on it"}
            </Button>
          )}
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
  if (useTimerClock(timer, fetchedAt).seconds > MISTAKE_SECONDS) return null;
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
