import { useAtomSet } from "@effect/atom-react";
import type { FloorJob, FloorMachine, ProductionTimer, TimerKind } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { PauseIcon, PlayIcon, SquareIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { describeFailure, Meter } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { discardTimerAtom, stopTimerAtom, timerKeys } from "@/rpc/floor";
import { kindLabel, kindPanel, timerLabel } from "./kinds";
import { formatClock, secondsNow, useSeconds } from "./live";
import { DowntimeDialog, type RunQuantities, StopRunDialog } from "./timer-dialogs";
import { Alert, bigButton } from "./touch";

/** A timer can be thrown away on the tablet for this long; after that the office does it. */
const MISTAKE_SECONDS = 300;

interface Ask {
  readonly dialog: "stop" | "down" | "discard";
  /** When the button was pressed: typing the quantities does not add run time. */
  readonly stoppedAt: Date;
  /** One per press: a retry after a lost answer stops and books once. */
  readonly idempotencyKey: string;
}

/** The clock on the machine, and what can be done with it. */
export function RunningView({
  timer,
  job,
  fetchedAt,
  locked,
  onChanged,
  children,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly fetchedAt: number;
  /** An action was taken and its result is not on the screen yet. */
  readonly locked: boolean;
  readonly onChanged: () => void;
  readonly children?: ReactNode;
}) {
  const stop = useAtomSet(stopTimerAtom, { mode: "promiseExit" });
  const discard = useAtomSet(discardTimerAtom, { mode: "promiseExit" });
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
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
    onChanged();
    if (!options.next) {
      toast.success(
        q
          ? `Booked ${formatInteger(q.goodQty)} good on job ${timer.woNo}`
          : `${kindLabel[timer.kind]} stopped on job ${timer.woNo}`,
      );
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
    onChanged();
  };

  const stopNow = () => (timer.kind === "run" ? open("stop") : send(press(), {}));

  return (
    <div className="flex flex-1 flex-col gap-4">
      <section
        aria-label="Running timer"
        className={cn(
          "flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border-l-8 p-6 text-center",
          kindPanel[timer.kind],
        )}
      >
        <h2 className="text-3xl font-semibold">{timerLabel(timer)}</h2>
        <Clock timer={timer} fetchedAt={fetchedAt} />
        <p className="text-foreground text-2xl font-semibold">
          Job <span className="font-mono">{timer.woNo}</span>
          {timer.customerName && <> · {timer.customerName}</>}
        </p>
        <p className="text-foreground/80 text-lg">
          <span className="font-mono">{timer.partNo}</span>
          {job?.description && <> · {job.description}</>}
        </p>
        <div className="w-full max-w-lg">
          <Meter
            value={timer.plannedQty > 0 ? timer.bookedQty / timer.plannedQty : 0}
            tone={timer.kind === "run" ? "success" : "muted"}
            label="Quantity booked"
            className="h-3"
          />
          <p className="text-foreground/80 mt-2 text-lg tabular">
            {formatInteger(timer.bookedQty)} of {formatInteger(timer.plannedQty)} booked ·{" "}
            {timer.operatorName}
          </p>
        </div>
      </section>

      {error && ask === null && <Alert onDismiss={() => setError(null)}>{error}</Alert>}

      <div className={cn("grid gap-4", timer.kind === "setup" ? "grid-cols-3" : "grid-cols-2")}>
        {timer.kind !== "run" && (
          <Button
            className={cn(
              bigButton,
              "bg-success hover:bg-success/90 h-24 px-3 text-xl text-black lg:text-2xl",
            )}
            disabled={disabled}
            onClick={() => send(press(), { next: { kind: "run" } })}
          >
            <PlayIcon />
            {timer.kind === "down" ? "Back to run" : "Start run"}
          </Button>
        )}
        {timer.kind !== "down" && (
          <Button
            variant="outline"
            className={cn(bigButton, "h-24 px-3 text-xl lg:text-2xl")}
            disabled={disabled}
            onClick={() => open("down")}
          >
            <PauseIcon />
            Start downtime
          </Button>
        )}
        <Button
          variant="destructive"
          className={cn(bigButton, "h-24 px-3 text-xl lg:text-2xl")}
          disabled={disabled}
          onClick={stopNow}
        >
          <SquareIcon />
          Stop
        </Button>
      </div>
      <Mistake
        timer={timer}
        fetchedAt={fetchedAt}
        disabled={disabled}
        onPress={() => open("discard")}
      />
      {children}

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
      {ask?.dialog === "down" && (
        <DowntimeDialog
          timer={timer}
          busy={busy}
          error={error}
          onClose={() => setAsk(null)}
          onStart={(reason, quantities) =>
            send(ask, { quantities, next: { kind: "down", reason } })
          }
        />
      )}
      {ask?.dialog === "discard" && (
        <Dialog open onOpenChange={(isOpen) => !isOpen && setAsk(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="text-2xl">Throw this timer away?</DialogTitle>
              <DialogDescription className="text-base">
                Its time is not booked to job {timer.woNo}.
              </DialogDescription>
            </DialogHeader>
            {error && <Alert>{error}</Alert>}
            <div className="grid grid-cols-2 gap-4">
              <Button variant="outline" className={bigButton} onClick={() => setAsk(null)}>
                Keep it
              </Button>
              <Button
                variant="destructive"
                className={bigButton}
                disabled={busy}
                onClick={throwAway}
              >
                Throw away
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function Clock({ timer, fetchedAt }: Pick<FloorMachineClock, "timer" | "fetchedAt">) {
  const seconds = useSeconds(timer.elapsedSeconds, fetchedAt);
  return (
    <div
      role="timer"
      aria-label={`${kindLabel[timer.kind]} time`}
      className="text-[clamp(5rem,18vw,13rem)] leading-none font-semibold tracking-[-0.04em] tabular"
    >
      {formatClock(seconds)}
    </div>
  );
}

interface FloorMachineClock {
  readonly timer: NonNullable<FloorMachine["timer"]>;
  readonly fetchedAt: number;
}

function Mistake({
  timer,
  fetchedAt,
  disabled,
  onPress,
}: FloorMachineClock & { readonly disabled: boolean; readonly onPress: () => void }) {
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
