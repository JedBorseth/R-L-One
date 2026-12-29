import { useAtomValue } from "@effect/atom-react";
import { type FloorJob, PauseReason, type ProductionTimer } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CirclePauseIcon, PackagePlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { bookingWarningText } from "@/components/production/booking-warning";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { downtimeReasonsAtom, jobSheetQuery, wasteReasonsAtom } from "@/rpc/production";
import { countDoubt } from "./count-check";
import { floorBookingWarning } from "./job-flags";
import { kindLabel, pauseReasonLabel } from "./kinds";
import { lastKnown } from "./live";
import { Alert, bigButton, ChoiceButtons, digits, FloorDialog, Keypad, NumberField } from "./touch";

export interface RunQuantities {
  readonly goodQty: number;
  readonly scrapQty: number;
  readonly wasteReasonCode: string | null;
}

/** Good and scrap typed on the tablet, with the second look at a count that looks wrong. */
const useQuantities = (timer: ProductionTimer) => {
  const [good, setGood] = useState("");
  const [scrap, setScrap] = useState("");
  const [wasteReason, setWasteReason] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const goodQty = Number(good || 0);
  const scrapQty = Number(scrap || 0);
  const typed = `${goodQty}/${scrapQty}`;
  const doubt = countDoubt({
    woNo: timer.woNo,
    plannedQty: timer.plannedQty,
    bookedQty: timer.bookedQty,
    goodQty,
    scrapQty,
  });
  return {
    good,
    setGood,
    scrap,
    setScrap,
    wasteReason,
    setWasteReason,
    goodQty,
    scrapQty,
    typed: good !== "" || scrap !== "",
    quantities: {
      goodQty,
      scrapQty,
      wasteReasonCode: scrapQty > 0 ? wasteReason : null,
    } satisfies RunQuantities,
    /** False the first time a quantity that looks wrong is sent. */
    check: () => {
      if (doubt === null || confirmed === typed) return true;
      setConfirmed(typed);
      return false;
    },
    warning:
      doubt !== null && confirmed === typed
        ? `${doubt} Check the numbers, then press again if they are right.`
        : null,
  };
};

type Quantities = ReturnType<typeof useQuantities>;

/**
 * Good and scrap beside a keypad, with the counts people actually book one press away: what is
 * left of the job, and one more full pallet.
 */
function CountForm({
  timer,
  left,
  q,
  children,
}: {
  readonly timer: ProductionTimer;
  readonly left: number;
  readonly q: Quantities;
  /** Under the quantities: what happens next, and the buttons. */
  readonly children: ReactNode;
}) {
  const wasteReasons = AsyncResult.getOrElse(useAtomValue(wasteReasonsAtom), () => []);
  const sheet = lastKnown(useAtomValue(jobSheetQuery(timer.woNo)))?.value;
  const [field, setField] = useState<"good" | "scrap">("good");
  const pallet = sheet?.palletQty ?? 0;
  const typing = field === "good" ? q.good : q.scrap;
  const type = field === "good" ? q.setGood : q.setScrap;
  return (
    <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)] sm:gap-6">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            id="floor-good"
            label="Good"
            value={q.good}
            active={field === "good"}
            autoFocus
            onChange={q.setGood}
            onFocus={() => setField("good")}
          />
          <NumberField
            id="floor-scrap"
            label="Scrap"
            value={q.scrap}
            active={field === "scrap"}
            onChange={q.setScrap}
            onFocus={() => setField("scrap")}
          />
        </div>
        {(left > 0 || pallet > 0) && (
          <div className="flex flex-wrap gap-3">
            {left > 0 && (
              <Button
                type="button"
                variant="secondary"
                className={cn(bigButton, "h-14 flex-1 px-4")}
                onClick={() => q.setGood(String(left))}
              >
                All {formatInteger(left)} left
              </Button>
            )}
            {pallet > 0 && pallet !== left && (
              <Button
                type="button"
                variant="secondary"
                className={cn(bigButton, "h-14 flex-1 px-4")}
                onClick={() => q.setGood(digits(String(q.goodQty + pallet)))}
              >
                <PackagePlusIcon />
                Pallet of {formatInteger(pallet)}
              </Button>
            )}
          </div>
        )}
        {q.scrapQty > 0 && wasteReasons.length > 0 && (
          <ChoiceButtons
            label="Why was it scrapped? (optional)"
            codes={wasteReasons}
            value={q.wasteReason}
            onChange={q.setWasteReason}
          />
        )}
        {children}
      </div>
      <Keypad value={typing} onChange={type} className="content-start not-sm:order-first" />
    </div>
  );
}

/** Still to run, as the job shows it: what is planned less the good and the scrap booked. */
const leftToRun = (timer: ProductionTimer, job: FloorJob | null) =>
  job?.remainingQty ?? Math.max(0, timer.plannedQty - timer.bookedQty);

const soFar = (timer: ProductionTimer) =>
  `Job ${timer.woNo} · ${formatInteger(timer.bookedQty)} of ${formatInteger(timer.plannedQty)} booked before this`;

/** Stopping a run: what it made, and whether the machine is finished with the job. */
export function StopRunDialog({
  timer,
  job,
  busy,
  error,
  onClose,
  onStop,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onStop: (quantities: RunQuantities, finished: boolean) => void;
}) {
  const q = useQuantities(timer);
  const sheet = lastKnown(useAtomValue(jobSheetQuery(timer.woNo)))?.value;
  const next = sheet?.operations.find((o) => o.seq > timer.seq && o.completedAt === null);
  const left = leftToRun(timer, job);
  const reached =
    timer.bookedQty + q.goodQty >= timer.plannedQty || (left > 0 && q.goodQty >= left);
  // Follows the quantity until somebody says otherwise.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const finished = chosen ?? reached;
  // Said in the dialog's own line, so the keypad and Stop and book keep their room.
  const warning = job === null ? null : floorBookingWarning(job);
  return (
    <FloorDialog
      title="What did the run make?"
      description={
        <>
          {soFar(timer)}. The clock stopped when you pressed Stop.
          {warning && (
            <span data-testid="booking-warning" className="text-warning-ink font-medium">
              {" "}
              {bookingWarningText(warning, "book")}
            </span>
          )}
        </>
      }
      onClose={onClose}
      busy={busy}
      dirty={q.typed}
      className="sm:max-w-4xl"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (q.good === "" || busy || !q.check()) return;
          onStop(q.quantities, finished);
        }}
      >
        <CountForm timer={timer} left={left} q={q}>
          <RadioGroup
            aria-label="Is the machine finished with the job?"
            value={finished ? "finished" : "more"}
            onValueChange={(value) => setChosen(value === "finished")}
            className="grid grid-cols-2 gap-3"
          >
            {/* Booking to the next machine (Trello card 102): said as where the work goes. */}
            <Outcome
              value="finished"
              chosen={finished}
              label={
                job?.lastOperation
                  ? "Done: the last step"
                  : next
                    ? `Done, send to ${next.outsideProcess ? "outwork" : next.machineCode}`
                    : "Done here"
              }
              detail={
                job?.lastOperation
                  ? "Completes the job"
                  : next
                    ? `Off this machine's list; ${next.outsideProcess ?? next.machineCode} takes it on`
                    : "Off this machine's list"
              }
            />
            <Outcome
              value="more"
              chosen={!finished}
              label="Part done"
              detail={
                next && !job?.lastOperation
                  ? `More to run here; ${next.outsideProcess ? "outwork" : next.machineCode} can start on what's booked`
                  : "More to run here; stays on the list"
              }
            />
          </RadioGroup>
          {q.warning && <Alert>{q.warning}</Alert>}
          {error && <Alert>{error}</Alert>}
          <div className="mt-auto grid grid-cols-2 gap-3">
            <Button
              type="button"
              variant="outline"
              className={bigButton}
              disabled={busy}
              onClick={onClose}
            >
              Keep running
            </Button>
            <Button type="submit" className={bigButton} disabled={q.good === "" || busy}>
              Stop and book
            </Button>
          </div>
        </CountForm>
      </form>
    </FloorDialog>
  );
}

function Outcome({
  value,
  chosen,
  label,
  detail,
}: {
  readonly value: string;
  readonly chosen: boolean;
  readonly label: string;
  readonly detail: string;
}) {
  const id = `floor-outcome-${value}`;
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex min-h-20 items-center gap-3 rounded-xl border-2 px-4 py-3",
        chosen ? "border-primary bg-muted" : "border-border",
      )}
    >
      <RadioGroupItem id={id} value={value} aria-label={label} className="size-6" />
      <span className="min-w-0">
        <span className="block text-lg font-semibold">{label}</span>
        <span className="text-muted-foreground block text-base">{detail}</span>
      </span>
    </label>
  );
}

/** Books what has come off so far, a pallet at a time, while the machine keeps running. */
export function AddCountDialog({
  timer,
  job,
  busy,
  error,
  onClose,
  onAdd,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onAdd: (quantities: RunQuantities) => void;
}) {
  const q = useQuantities(timer);
  const empty = q.goodQty + q.scrapQty === 0;
  return (
    <FloorDialog
      title="Add a count"
      description={`${soFar(timer)}. The run keeps going.`}
      onClose={onClose}
      busy={busy}
      dirty={q.typed}
      className="sm:max-w-4xl"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (empty || busy || !q.check()) return;
          onAdd(q.quantities);
        }}
      >
        <CountForm timer={timer} left={leftToRun(timer, job)} q={q}>
          {q.warning && <Alert>{q.warning}</Alert>}
          {error && <Alert>{error}</Alert>}
          <div className="mt-auto grid grid-cols-2 gap-3">
            <Button
              type="button"
              variant="outline"
              className={bigButton}
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" className={bigButton} disabled={empty || busy}>
              Book and keep running
            </Button>
          </div>
        </CountForm>
      </form>
    </FloorDialog>
  );
}

/**
 * Starting downtime: one press on the reason. From a run it can take the count so far first;
 * left out, everything is counted when the run stops.
 */
export function DowntimeDialog({
  timer,
  job,
  busy,
  error,
  onClose,
  onStart,
}: {
  /** The timer it takes over from; null when the machine is idle. */
  readonly timer: ProductionTimer | null;
  readonly job: FloorJob | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onStart: (reason: string | null, quantities: RunQuantities | null) => void;
}) {
  return timer?.kind === "run" ? (
    <DowntimeFromRun
      timer={timer}
      job={job}
      busy={busy}
      error={error}
      onClose={onClose}
      onStart={onStart}
    />
  ) : (
    <FloorDialog
      title="Why is the machine down?"
      description="Press the reason to start the downtime clock."
      onClose={onClose}
      busy={busy}
    >
      {error && <Alert>{error}</Alert>}
      <Reasons busy={busy} onPick={(reason) => onStart(reason, null)} />
    </FloorDialog>
  );
}

function Reasons({
  busy,
  onPick,
}: {
  readonly busy: boolean;
  readonly onPick: (reason: string | null) => void;
}) {
  const reasons = AsyncResult.getOrElse(useAtomValue(downtimeReasonsAtom), () => []);
  return (
    <div className="grid grid-cols-2 gap-3">
      {reasons.map((r) => (
        <Button
          key={r.code}
          type="button"
          variant="outline"
          disabled={busy}
          className={cn(bigButton, "h-auto min-h-20 py-3 text-xl whitespace-normal")}
          onClick={() => onPick(r.code)}
        >
          {r.description || r.code}
        </Button>
      ))}
      <Button
        type="button"
        variant="ghost"
        disabled={busy}
        className={cn(bigButton, "text-muted-foreground min-h-20 text-xl")}
        onClick={() => onPick(null)}
      >
        No reason
      </Button>
    </div>
  );
}

function DowntimeFromRun({
  timer,
  job,
  busy,
  error,
  onClose,
  onStart,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onStart: (reason: string | null, quantities: RunQuantities) => void;
}) {
  const q = useQuantities(timer);
  const [counting, setCounting] = useState(false);
  const counted = q.goodQty + q.scrapQty > 0;
  if (counting) {
    return (
      <FloorDialog
        title="What has the run made so far?"
        description={`${soFar(timer)}. The clock stopped when you pressed Downtime.`}
        onClose={onClose}
        busy={busy}
        dirty={q.typed}
        className="sm:max-w-4xl"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (q.check()) setCounting(false);
          }}
        >
          <CountForm timer={timer} left={leftToRun(timer, job)} q={q}>
            {q.warning && <Alert>{q.warning}</Alert>}
            <Button type="submit" className={cn(bigButton, "mt-auto")}>
              Next: the reason
            </Button>
          </CountForm>
        </form>
      </FloorDialog>
    );
  }
  return (
    <FloorDialog
      title="Why is the machine down?"
      description="Press the reason to start the downtime clock."
      onClose={onClose}
      busy={busy}
      dirty={q.typed}
    >
      {error && <Alert>{error}</Alert>}
      <Reasons busy={busy} onPick={(reason) => onStart(reason, q.quantities)} />
      <Button
        type="button"
        variant="secondary"
        className={cn(bigButton, "w-full")}
        onClick={() => setCounting(true)}
      >
        <PackagePlusIcon />
        {counted
          ? `Booking ${formatInteger(q.goodQty)} good, ${formatInteger(q.scrapQty)} scrap`
          : "Add the count so far first"}
      </Button>
    </FloorDialog>
  );
}

/**
 * Pausing: a reason (optional) pauses the clock, which waits on the machine to be resumed.
 * Stop for now instead frees the machine and keeps the time for the job, unbooked.
 */
export function PauseDialog({
  timer,
  busy,
  error,
  onClose,
  onPause,
  onHold,
}: {
  readonly timer: ProductionTimer;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onPause: (reason: PauseReason | null) => void;
  readonly onHold: () => void;
}) {
  return (
    <FloorDialog
      title="Pause the clock?"
      description="Paused time is not booked. Press Resume when you are back."
      onClose={onClose}
      busy={busy}
    >
      {error && <Alert>{error}</Alert>}
      <div className="grid grid-cols-2 gap-3">
        {PauseReason.literals.map((reason) => (
          <Button
            key={reason}
            type="button"
            variant="outline"
            disabled={busy}
            className={cn(bigButton, "h-auto min-h-20 py-3 text-xl whitespace-normal")}
            onClick={() => onPause(reason)}
          >
            {pauseReasonLabel[reason]}
          </Button>
        ))}
        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          className={cn(bigButton, "text-muted-foreground min-h-20 text-xl")}
          onClick={() => onPause(null)}
        >
          No reason
        </Button>
      </div>
      <div className="space-y-2 border-t pt-4">
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          className={cn(bigButton, "w-full")}
          onClick={onHold}
        >
          <CirclePauseIcon />
          Stop for now
        </Button>
        <p className="text-muted-foreground text-base">
          Frees the machine for other work. The {kindLabel[timer.kind].toLowerCase()} time so far is
          kept for job {timer.woNo}, not booked, and is booked with its next timer.
        </p>
      </div>
    </FloorDialog>
  );
}
