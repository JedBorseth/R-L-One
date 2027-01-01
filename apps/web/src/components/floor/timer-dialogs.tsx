import { useAtomValue } from "@effect/atom-react";
import {
  type FloorJob,
  type JobSheet,
  LIMITS,
  MAX_TIMER_HELPERS,
  PauseReason,
  type ProductionTimer,
  type ReferenceCode,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CirclePauseIcon, PackagePlusIcon } from "lucide-react";
import { type FocusEvent, type ReactNode, useRef, useState } from "react";
import { bookingWarningText } from "@/components/production/booking-warning";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useAccess } from "@/lib/access";
import { dateTime, formatInteger } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { jobCheckFactsQuery } from "@/rpc/close-out";
import { downtimeReasonsAtom, jobSheetQuery, wasteReasonsAtom } from "@/rpc/production";
import { shortArrival } from "./arrived";
import { countDoubt, countOver, OVER_REASONS, overReasonText } from "./count-check";
import { floorBookingWarning } from "./job-flags";
import { kindLabel, pauseReasonLabel } from "./kinds";
import { lastKnown } from "./live";
import { FORGOTTEN_SECONDS } from "./long-clock";
import { minutesText } from "./pace";
import { Alert, bigButton, ChoiceButtons, FloorDialog, Keypad, NumberField } from "./touch";

export interface RunQuantities {
  readonly goodQty: number;
  readonly scrapQty: number;
  readonly wasteReasonCode: string | null;
  /** Why a count past what is possible is right, for the office; null when it needs none. */
  readonly note: string | null;
}

/** Good and scrap typed on the tablet, with the second look at a count that looks wrong. */
const useQuantities = (timer: ProductionTimer, job: FloorJob | null) => {
  const [good, setGood] = useState("");
  const [scrap, setScrap] = useState("");
  const [wasteReason, setWasteReason] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  // The reason is for the count it was given with: another count is asked about again.
  const [given, setGiven] = useState<{ typed: string; why: string | null } | null>(null);
  const [overAsked, setOverAsked] = useState(false);
  const { canCall } = useAccess();
  const sheet = lastKnown(useAtomValue(jobSheetQuery(timer.woNo)))?.value;
  const facts = lastKnown(
    useAtomValue(queryIf(canCall("jobCheckFacts"), () => jobCheckFactsQuery(timer.woNo))),
  )?.value;
  const goodQty = Number(good || 0);
  const scrapQty = Number(scrap || 0);
  const typed = `${goodQty}/${scrapQty}`;
  const why = given?.typed === typed ? given.why : null;
  const doubt = countDoubt({
    woNo: timer.woNo,
    plannedQty: timer.plannedQty,
    bookedQty: timer.bookedQty,
    goodQty,
    scrapQty,
  });
  const over = countOver({
    step: {
      seq: timer.seq,
      plannedQty: timer.plannedQty,
      bookedQty: timer.bookedQty,
      scrappedQty: job?.scrappedQty ?? 0,
    },
    route: sheet?.operations ?? [],
    facts: facts ?? null,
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
      note: over !== null && why !== null ? `${over} ${overReasonText(why)}.` : null,
    } satisfies RunQuantities,
    /** Why the count can't be right, once it was sent; with the reasons it may be anyway. */
    over: overAsked ? over : null,
    why,
    setWhy: (code: string | null) => setGiven({ typed, why: code }),
    /**
     * False the first time a quantity that looks wrong is sent, and until a count past what is
     * possible has its reason.
     */
    check: () => {
      if (doubt !== null && confirmed !== typed) {
        setConfirmed(typed);
        return false;
      }
      if (over === null || (overAsked && why !== null)) return true;
      setOverAsked(true);
      return false;
    },
    warning:
      doubt !== null && confirmed === typed
        ? `${doubt} Check the numbers, then press again if they are right.`
        : null,
  };
};

type Quantities = ReturnType<typeof useQuantities>;

/** A question that came up under the numbers, on a small tablet below the fold of the dialog. */
const intoView = (element: HTMLElement | null) => element?.scrollIntoView({ block: "nearest" });

/**
 * Good and scrap beside a keypad, with the counts people actually book one press away: what is
 * left of the job, and one more full pallet.
 */
function CountForm({
  timer,
  job,
  q,
  children,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly q: Quantities;
  /** Under the quantities: what happens next, and the buttons. */
  readonly children: ReactNode;
}) {
  const wasteReasons = AsyncResult.getOrElse(useAtomValue(wasteReasonsAtom), () => []);
  const sheet = lastKnown(useAtomValue(jobSheetQuery(timer.woNo)))?.value;
  const [field, setField] = useState<"good" | "scrap">("good");
  const pallet = sheet?.palletQty ?? 0;
  const { left, short } = toCount(timer, job, sheet ?? null);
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
                All {formatInteger(left)} {short ? "that came" : "left"}
              </Button>
            )}
            {pallet > 0 && pallet !== left && (
              <Button
                type="button"
                variant="secondary"
                className={cn(bigButton, "h-14 flex-1 px-4")}
                onClick={() => q.setGood(String((q.goodQty || 0) + pallet))}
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
        {q.over !== null && (
          <div ref={intoView} className="space-y-3">
            <Alert>{q.over} Is it right?</Alert>
            <ChoiceButtons
              label="Why is it right? The office sees this. Or type the count again."
              codes={OVER_REASONS}
              value={q.why}
              onChange={q.setWhy}
            />
          </div>
        )}
        {children}
      </div>
      <Keypad value={typing} onChange={type} className="content-start not-sm:order-first" />
    </div>
  );
}

/**
 * What a run can still make: what is planned less the good and the scrap booked, as the job
 * shows it, or less when the step before is finished and sent fewer.
 */
const toCount = (timer: ProductionTimer, job: FloorJob | null, sheet: JobSheet | null) => {
  const left = job?.remainingQty ?? Math.max(0, timer.plannedQty - timer.bookedQty);
  const came = job === null ? null : shortArrival(job, sheet);
  return came !== null && came.left < left
    ? { left: came.left, short: true }
    : { left, short: false };
};

const soFar = (timer: ProductionTimer, ended = false) =>
  `Job ${timer.woNo} · ${formatInteger(timer.bookedQty)} of ${formatInteger(timer.plannedQty)} booked${ended ? "" : " before this"}`;

/** Stopping a run: what it made, and whether the machine is finished with the job. */
export function StopRunDialog({
  timer,
  job,
  busy,
  error,
  ended = false,
  onClose,
  onStop,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly busy: boolean;
  readonly error: string | null;
  /** Another screen ended the run: nothing more is booked on it here. */
  readonly ended?: boolean;
  readonly onClose: () => void;
  readonly onStop: (quantities: RunQuantities, finished: boolean) => void;
}) {
  const q = useQuantities(timer, job);
  const sheet = lastKnown(useAtomValue(jobSheetQuery(timer.woNo)))?.value;
  const next = sheet?.operations.find((o) => o.seq > timer.seq && o.completedAt === null);
  const { left } = toCount(timer, job, sheet ?? null);
  // Asked once, so a blank count is never booked as nothing by a stray press.
  const [blankAsked, setBlankAsked] = useState(false);
  const blank = q.good === "";
  // Scrap uses up what there is to run, the same as good boxes do.
  const reached =
    timer.bookedQty + q.goodQty >= timer.plannedQty || (left > 0 && q.goodQty + q.scrapQty >= left);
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
          {soFar(timer, ended)}.{!ended && " The clock stopped when you pressed Stop."}
          {warning && !ended && (
            <span data-testid="booking-warning" className="text-warning-ink font-medium">
              {" "}
              {bookingWarningText(warning, "book")}
            </span>
          )}
        </>
      }
      onClose={onClose}
      busy={busy}
      dirty={q.typed && !ended}
      className="sm:max-w-4xl"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || ended) return;
          if (blank && !blankAsked) return setBlankAsked(true);
          if (!q.check()) return;
          onStop(q.quantities, finished);
        }}
      >
        <CountForm timer={timer} job={job} q={q}>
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
          {blank && blankAsked && (
            <Alert>No good count typed. Type it, or press again to stop with 0 good.</Alert>
          )}
          {error && <Alert>{error}</Alert>}
          <div className="mt-auto grid grid-cols-2 gap-3">
            <Button
              type="button"
              variant="outline"
              className={bigButton}
              disabled={busy}
              onClick={onClose}
            >
              {ended ? "Close" : "Keep running"}
            </Button>
            <Button type="submit" className={bigButton} disabled={busy || ended}>
              Stop and book
            </Button>
          </div>
        </CountForm>
      </form>
    </FloorDialog>
  );
}

/** Hours and minutes typed, as minutes; null when they are not a time, or nothing is typed. */
const typedMinutes = (hours: string, minutes: string): number | null => {
  if (hours === "" && minutes === "") return null;
  const h = Number(hours || 0);
  const m = Number(minutes || 0);
  return Number.isInteger(h) && Number.isInteger(m) ? h * 60 + m : null;
};

/**
 * Asked when a clock that looks forgotten is stopped (`longClock`), before anything is booked:
 * the time it is about to book, to accept or to put right. Longer than a shift is hardly ever
 * right, so then nothing is filled in: the time is typed, or the clock's picked on purpose.
 */
export function ClockTimeDialog({
  timer,
  seconds,
  plannedMinutes,
  goesOn,
  busy,
  error,
  ended,
  onClose,
  onAnswer,
}: {
  readonly timer: ProductionTimer;
  /** What the clock had counted when the button was pressed. */
  readonly seconds: number;
  readonly plannedMinutes: number | null;
  /** Another question follows (the count, the reason): nothing is booked by this answer yet. */
  readonly goesOn: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly ended: boolean;
  readonly onClose: () => void;
  /** The minutes to book; null to book what the clock says, to the second. */
  readonly onAnswer: (minutes: number | null) => void;
}) {
  const counted = Math.floor(seconds / 60);
  const forgotten = seconds > FORGOTTEN_SECONDS;
  const [hours, setHours] = useState(forgotten ? "" : String(Math.floor(counted / 60)));
  const [minutes, setMinutes] = useState(forgotten ? "" : String(counted % 60));
  const [field, setField] = useState<"hours" | "minutes">("hours");
  const hoursBox = useRef<HTMLInputElement>(null);
  const minutesBox = useRef<HTMLInputElement>(null);
  // The first key pressed in a field starts it over: the clock's figure is there to be replaced.
  const [fresh, setFresh] = useState(true);
  const typed = typedMinutes(hours, minutes);
  const what = kindLabel[timer.kind].toLowerCase();
  const tooLong = typed !== null && typed > counted;
  const focus = (next: "hours" | "minutes") => (event: FocusEvent<HTMLInputElement>) => {
    setField(next);
    setFresh(true);
    event.currentTarget.select();
  };
  const type = (value: string) => {
    const shown = field === "hours" ? hours : minutes;
    const next = fresh && value.startsWith(shown) ? value.slice(shown.length) : value;
    setFresh(false);
    (field === "hours" ? setHours : setMinutes)(next);
  };
  const put = (total: number) => {
    setHours(String(Math.floor(total / 60)));
    setMinutes(String(total % 60));
    setFresh(true);
  };
  return (
    <FloorDialog
      title={`Did the ${what} really take ${minutesText(counted)}?`}
      description={`Job ${timer.woNo}, ${timer.operatorName}. ${endOn(
        `The clock has been on since ${dateTime(timer.startedAt)}${
          plannedMinutes === null ? "" : `, and ${minutesText(plannedMinutes)} was planned`
        }`,
      )} If it was left running, type how long the ${what} took.`}
      onClose={onClose}
      busy={busy}
      className="sm:max-w-4xl"
    >
      <form
        className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)] sm:gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || ended || typed === null || tooLong) return;
          onAnswer(typed === counted ? null : typed);
        }}
        onKeyDown={(event) => {
          // From the hours to the minutes: what is typed next is them, not the count asked after.
          if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
          if (event.target !== hoursBox.current) return;
          event.preventDefault();
          if (!event.repeat) minutesBox.current?.focus();
        }}
      >
        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <NumberField
              id="floor-hours"
              ref={hoursBox}
              autoFocus
              label="Hours"
              value={hours}
              active={field === "hours"}
              onChange={setHours}
              onFocus={focus("hours")}
            />
            <NumberField
              id="floor-minutes"
              ref={minutesBox}
              label="Minutes"
              value={minutes}
              active={field === "minutes"}
              onChange={setMinutes}
              onFocus={focus("minutes")}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            {plannedMinutes !== null && plannedMinutes < counted && (
              <Button
                type="button"
                variant="secondary"
                className={cn(bigButton, "h-14 flex-1 px-4")}
                onClick={() => put(plannedMinutes)}
              >
                As planned: {minutesText(plannedMinutes)}
              </Button>
            )}
            {/* Past this no booking can take it. */}
            {counted <= LIMITS.hours * 60 && (
              <Button
                type="button"
                variant="secondary"
                className={cn(bigButton, "h-14 flex-1 px-4")}
                onClick={() => put(counted)}
              >
                The clock: {minutesText(counted)}
              </Button>
            )}
          </div>
          {tooLong && (
            <Alert>
              The clock has counted {minutesText(counted)}. For more than that, see the office.
            </Alert>
          )}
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
            <Button
              type="submit"
              className={cn(bigButton, "h-auto min-h-16 whitespace-normal")}
              disabled={busy || ended || typed === null || tooLong}
            >
              {typed === null || tooLong
                ? "Book"
                : `${goesOn ? "Next, with" : "Book"} ${minutesText(typed)}`}
            </Button>
          </div>
        </div>
        <Keypad
          value={field === "hours" ? hours : minutes}
          onChange={type}
          className="content-start not-sm:order-first"
        />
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
  ended = false,
  onClose,
  onAdd,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly busy: boolean;
  readonly error: string | null;
  /** Another screen ended the run: nothing more is booked on it here. */
  readonly ended?: boolean;
  readonly onClose: () => void;
  readonly onAdd: (quantities: RunQuantities) => void;
}) {
  const q = useQuantities(timer, job);
  const empty = q.goodQty + q.scrapQty === 0;
  return (
    <FloorDialog
      title="Add a count"
      description={`${soFar(timer, ended)}.${ended ? "" : " The run keeps going."}`}
      onClose={onClose}
      busy={busy}
      dirty={q.typed}
      className="sm:max-w-4xl"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (empty || busy || ended || !q.check()) return;
          onAdd(q.quantities);
        }}
      >
        <CountForm timer={timer} job={job} q={q}>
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
            <Button type="submit" className={bigButton} disabled={empty || busy || ended}>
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
  reported = false,
  ended = false,
  onClose,
  onStart,
}: {
  /** The timer it takes over from; null when the machine is idle. */
  readonly timer: ProductionTimer | null;
  readonly job: FloorJob | null;
  readonly busy: boolean;
  readonly error: string | null;
  /** Asked because a problem was just reported with the machine stopped. */
  readonly reported?: boolean;
  /** Another screen ended the timer: nothing more is booked on it here. */
  readonly ended?: boolean;
  readonly onClose: () => void;
  readonly onStart: (reason: string | null, quantities: RunQuantities | null) => void;
}) {
  return timer?.kind === "run" ? (
    <FromRun
      timer={timer}
      job={job}
      busy={busy}
      error={error}
      title="Why is the machine down?"
      description={`${reported ? "The problem is sent. " : ""}Press the reason to start the downtime clock.`}
      pressed="Downtime"
      next="Next: the reason"
      onClose={onClose}
    >
      {(quantities) => (
        <Reasons busy={busy || ended} onPick={(reason) => onStart(reason, quantities)} />
      )}
    </FromRun>
  ) : (
    <FloorDialog
      title="Why is the machine down?"
      description={`${reported ? "The problem is sent. " : ""}Press the reason to start the downtime clock.`}
      onClose={onClose}
      busy={busy}
    >
      {error && <Alert>{error}</Alert>}
      <Reasons busy={busy || ended} onPick={(reason) => onStart(reason, null)} />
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

/**
 * A question asked while a run is going, answered with one press; the count so far can be typed
 * first. Left out, everything is counted when the run stops.
 */
function FromRun({
  timer,
  job,
  busy,
  error,
  title,
  description,
  pressed,
  next,
  onClose,
  children,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly title: string;
  readonly description: string;
  /** The button that stopped the clock. */
  readonly pressed: string;
  /** Where the count goes on to: "Next: the reason". */
  readonly next: string;
  readonly onClose: () => void;
  readonly children: (quantities: RunQuantities) => ReactNode;
}) {
  const q = useQuantities(timer, job);
  const [counting, setCounting] = useState(false);
  const counted = q.goodQty + q.scrapQty > 0;
  if (counting) {
    return (
      <FloorDialog
        title="What has the run made so far?"
        description={`${soFar(timer)}. The clock stopped when you pressed ${pressed}.`}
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
          <CountForm timer={timer} job={job} q={q}>
            {q.warning && <Alert>{q.warning}</Alert>}
            {error && <Alert>{error}</Alert>}
            <Button type="submit" className={cn(bigButton, "mt-auto")}>
              {next}
            </Button>
          </CountForm>
        </form>
      </FloorDialog>
    );
  }
  return (
    <FloorDialog
      title={title}
      description={description}
      onClose={onClose}
      busy={busy}
      dirty={q.typed}
    >
      {error && <Alert>{error}</Alert>}
      {children(q.quantities)}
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
 * Shift change (one press on the name): the time so far is booked to who ran it, and the clock
 * carries on under who takes over.
 */
export function HandOverDialog({
  timer,
  job,
  operators,
  busy,
  error,
  ended = false,
  onClose,
  onHandOver,
}: {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  /** Who can take over: everybody else, or only the operator the account is linked to. */
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  /** Another screen ended the timer: nothing more is booked on it here. */
  readonly ended?: boolean;
  readonly onHandOver: (operator: ReferenceCode, quantities: RunQuantities | null) => void;
}) {
  const title = "Who is taking over?";
  const description = `Job ${timer.woNo}. The time so far is booked to ${timer.operatorName}, and the clock carries on for the person you press.`;
  const names = (quantities: RunQuantities | null) =>
    operators.length === 0 ? (
      <p className="text-muted-foreground text-lg">
        No other operators are set up. The office adds them under Setup, Code tables.
      </p>
    ) : (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {operators.map((o) => (
          <Button
            key={o.code}
            type="button"
            variant="outline"
            disabled={busy || ended}
            className={cn(bigButton, "h-auto min-h-16 px-3 py-2 whitespace-normal")}
            onClick={() => onHandOver(o, quantities)}
          >
            {o.description || o.code}
          </Button>
        ))}
      </div>
    );
  return timer.kind === "run" ? (
    <FromRun
      timer={timer}
      job={job}
      busy={busy}
      error={error}
      title={title}
      description={description}
      pressed="Hand over"
      next="Next: who takes over"
      onClose={onClose}
    >
      {names}
    </FromRun>
  ) : (
    <FloorDialog title={title} description={description} onClose={onClose} busy={busy}>
      {error && <Alert>{error}</Alert>}
      {names(null)}
    </FloorDialog>
  );
}

/** Who works the job beside its operator: press the names, then Save. */
export function HelpersDialog({
  timer,
  operators,
  busy,
  error,
  onClose,
  onSave,
}: {
  readonly timer: ProductionTimer;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onSave: (codes: ReadonlyArray<ReferenceCode["code"]>) => void;
}) {
  const [on, setOn] = useState<ReadonlyArray<string>>(() => timer.helpers.map((h) => h.code));
  const chosen = operators.filter((o) => on.includes(o.code));
  return (
    <FloorDialog
      title="Who else is on this job?"
      description={`Job ${timer.woNo}, with ${timer.operatorName}. Their names are kept with what is booked; the hours stay the machine's.`}
      onClose={onClose}
      busy={busy}
    >
      {error && <Alert>{error}</Alert>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {operators.map((o) => {
          const picked = on.includes(o.code);
          return (
            <Button
              key={o.code}
              type="button"
              variant={picked ? "default" : "outline"}
              aria-pressed={picked}
              disabled={busy || (!picked && chosen.length >= MAX_TIMER_HELPERS)}
              className={cn(bigButton, "h-auto min-h-16 px-3 py-2 whitespace-normal")}
              onClick={() => setOn(picked ? on.filter((code) => code !== o.code) : [...on, o.code])}
            >
              {o.description || o.code}
            </Button>
          );
        })}
      </div>
      <Button
        type="button"
        className={cn(bigButton, "w-full")}
        disabled={busy}
        onClick={() => onSave(chosen.map((o) => o.code))}
      >
        Save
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
