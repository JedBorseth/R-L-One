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
import { type ComponentProps, type FocusEvent, type ReactNode, useRef, useState } from "react";
import { submits } from "@/components/dialog-parts";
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
import { Alert, bigButton, ChoiceButtons, FloorDialog, Keypad, NumberField, putIn } from "./touch";

export interface RunQuantities {
  readonly goodQty: number;
  readonly scrapQty: number;
  readonly wasteReasonCode: string | null;
  /** Why a count past what is possible is right, for the office; null when it needs none. */
  readonly note: string | null;
}

/** What every dialog about the machine's timer is given. */
interface TimerDialog {
  readonly timer: ProductionTimer;
  readonly job: FloorJob | null;
  readonly busy: boolean;
  readonly error: string | null;
  /** Another screen ended the timer: nothing more is booked on it here. */
  readonly ended?: boolean;
  readonly onClose: () => void;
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
    sheet,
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

/** Puts a number in the boxes beside it. */
const Quick = (button: ComponentProps<typeof Button>) => (
  <Button variant="secondary" className={cn(bigButton, "h-14 flex-1 px-4")} {...button} />
);

/** What is typed at the left, its keypad at the right. */
const besideKeypad = "grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)] sm:gap-6";

/** The button that leaves, and the one that books what was typed. */
function LeaveOrBook({
  leave,
  onLeave,
  busy,
  ...book
}: {
  readonly leave: string;
  readonly onLeave: () => void;
  readonly busy: boolean;
} & ComponentProps<typeof Button>) {
  return (
    <div className="mt-auto grid grid-cols-2 gap-3">
      <Button variant="outline" className={bigButton} disabled={busy} onClick={onLeave}>
        {leave}
      </Button>
      <Button type="submit" className={bigButton} {...book} />
    </div>
  );
}

/**
 * Asks for good and scrap beside a keypad, with the counts people actually book one press away:
 * what is left of the job, and one more full pallet.
 */
function CountForm({
  timer,
  job,
  q,
  note,
  error,
  onSubmit,
  buttons,
  children,
}: Pick<TimerDialog, "timer" | "job" | "error"> & {
  readonly q: Quantities;
  /** Said under what the count itself is asked about. */
  readonly note?: string | false;
  readonly onSubmit: () => void;
  readonly buttons: ReactNode;
  /** Under the quantities: what happens next. */
  readonly children?: ReactNode;
}) {
  const wasteReasons = AsyncResult.getOrElse(useAtomValue(wasteReasonsAtom), () => []);
  const [field, setField] = useState<"good" | "scrap">("good");
  const pallet = q.sheet?.palletQty ?? 0;
  const { left, short } = toCount(timer, job, q.sheet);
  const goodBox = useRef<HTMLInputElement>(null);
  const scrapBox = useRef<HTMLInputElement>(null);
  return (
    <form className={besideKeypad} onSubmit={submits(onSubmit)}>
      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            id="floor-good"
            ref={goodBox}
            label="Good"
            value={q.good}
            active={field === "good"}
            autoFocus
            onChange={q.setGood}
            onFocus={() => setField("good")}
          />
          <NumberField
            id="floor-scrap"
            ref={scrapBox}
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
              <Quick onClick={() => putIn(goodBox, () => q.setGood(String(left)))}>
                All {formatInteger(left)} {short ? "that came" : "left"}
              </Quick>
            )}
            {pallet > 0 && pallet !== left && (
              <Quick
                onClick={() => putIn(goodBox, () => q.setGood(String((q.goodQty || 0) + pallet)))}
              >
                <PackagePlusIcon />
                Pallet of {formatInteger(pallet)}
              </Quick>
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
        {q.warning && <Alert>{q.warning}</Alert>}
        {note && <Alert>{note}</Alert>}
        {error && <Alert>{error}</Alert>}
        {buttons}
      </div>
      <Keypad
        into={field === "good" ? goodBox : scrapBox}
        className="content-start not-sm:order-first"
      />
    </form>
  );
}

/**
 * What a run can still make: what is planned less the good and the scrap booked, as the job
 * shows it, or less when the step before is finished and sent fewer.
 */
const toCount = (timer: ProductionTimer, job: FloorJob | null, sheet: JobSheet | undefined) => {
  const left = job?.remainingQty ?? Math.max(0, timer.plannedQty - timer.bookedQty);
  const came = job === null ? null : shortArrival(job, sheet ?? null);
  return came !== null && came.left < left
    ? { left: came.left, short: true }
    : { left, short: false };
};

const soFar = (timer: ProductionTimer, ended = false) =>
  `Job ${timer.woNo} · ${formatInteger(timer.bookedQty)} of ${formatInteger(timer.plannedQty)} booked${ended ? "" : " before this"}`;

/** Stopping a run: what it made, and whether the machine is finished with the job. */
export function StopRunDialog({
  ended = false,
  onStop,
  ...count
}: TimerDialog & {
  readonly onStop: (quantities: RunQuantities, finished: boolean) => void;
}) {
  const { timer, job, busy, onClose } = count;
  const q = useQuantities(timer, job);
  const next = q.sheet?.operations.find((o) => o.seq > timer.seq && o.completedAt === null);
  const taker = next && (next.outsideProcess ? "outwork" : next.machineCode);
  const last = job?.lastOperation === true;
  const { left } = toCount(timer, job, q.sheet);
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
      <CountForm
        {...count}
        q={q}
        onSubmit={() => {
          if (busy || ended) return;
          if (blank && !blankAsked) return setBlankAsked(true);
          if (q.check()) onStop(q.quantities, finished);
        }}
        note={
          blank && blankAsked && "No good count typed. Type it, or press again to stop with 0 good."
        }
        buttons={
          <LeaveOrBook
            leave={ended ? "Close" : "Keep running"}
            onLeave={onClose}
            busy={busy}
            disabled={busy || ended}
          >
            Stop and book
          </LeaveOrBook>
        }
      >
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
            label={last ? "Done: the last step" : next ? `Done, send to ${taker}` : "Done here"}
            detail={
              last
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
              next && !last
                ? `More to run here; ${taker} can start on what's booked`
                : "More to run here; stays on the list"
            }
          />
        </RadioGroup>
      </CountForm>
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
}: Omit<TimerDialog, "job"> & {
  /** What the clock had counted when the button was pressed. */
  readonly seconds: number;
  readonly plannedMinutes: number | null;
  /** Another question follows (the count, the reason): nothing is booked by this answer yet. */
  readonly goesOn: boolean;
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
  const active = field === "hours" ? hoursBox : minutesBox;
  const typed = typedMinutes(hours, minutes);
  const what = kindLabel[timer.kind].toLowerCase();
  const tooLong = typed !== null && typed > counted;
  const unready = busy || ended || typed === null || tooLong;
  // The clock's figure is there to be replaced: marked, the first key typed starts it over.
  const focus = (next: "hours" | "minutes") => (event: FocusEvent<HTMLInputElement>) => {
    setField(next);
    event.currentTarget.select();
  };
  const put = (total: number) =>
    putIn(active, () => {
      setHours(String(Math.floor(total / 60)));
      setMinutes(String(total % 60));
    });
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
        className={besideKeypad}
        onSubmit={submits(() => {
          if (!unready) onAnswer(typed === counted ? null : typed);
        })}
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
              <Quick onClick={() => put(plannedMinutes)}>
                As planned: {minutesText(plannedMinutes)}
              </Quick>
            )}
            {/* Past this no booking can take it. */}
            {counted <= LIMITS.hours * 60 && (
              <Quick onClick={() => put(counted)}>The clock: {minutesText(counted)}</Quick>
            )}
          </div>
          {tooLong && (
            <Alert>
              The clock has counted {minutesText(counted)}. For more than that, see the office.
            </Alert>
          )}
          {error && <Alert>{error}</Alert>}
          <LeaveOrBook
            leave="Keep running"
            onLeave={onClose}
            busy={busy}
            className={cn(bigButton, "h-auto min-h-16 whitespace-normal")}
            disabled={unready}
          >
            {typed === null || tooLong
              ? "Book"
              : `${goesOn ? "Next, with" : "Book"} ${minutesText(typed)}`}
          </LeaveOrBook>
        </div>
        <Keypad into={active} className="content-start not-sm:order-first" />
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
  ended = false,
  onAdd,
  ...count
}: TimerDialog & { readonly onAdd: (quantities: RunQuantities) => void }) {
  const { timer, job, busy, onClose } = count;
  const q = useQuantities(timer, job);
  const unready = q.goodQty + q.scrapQty === 0 || busy || ended;
  return (
    <FloorDialog
      title="Add a count"
      description={`${soFar(timer, ended)}.${ended ? "" : " The run keeps going."}`}
      onClose={onClose}
      busy={busy}
      dirty={q.typed}
      className="sm:max-w-4xl"
    >
      <CountForm
        {...count}
        q={q}
        onSubmit={() => {
          if (!unready && q.check()) onAdd(q.quantities);
        }}
        buttons={
          <LeaveOrBook leave="Cancel" onLeave={onClose} busy={busy} disabled={unready}>
            Book and keep running
          </LeaveOrBook>
        }
      />
    </FloorDialog>
  );
}

/** A reason, or none, with one press. */
function ReasonButtons<T extends string>({
  reasons,
  busy,
  onPick,
}: {
  readonly reasons: ReadonlyArray<readonly [code: T, label: string]>;
  readonly busy: boolean;
  readonly onPick: (reason: T | null) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {reasons.map(([code, label]) => (
        <Button
          key={code}
          variant="outline"
          disabled={busy}
          className={cn(bigButton, "h-auto min-h-20 py-3 text-xl whitespace-normal")}
          onClick={() => onPick(code)}
        >
          {label}
        </Button>
      ))}
      <Button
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
 * Starting downtime: one press on the reason. From a run it can take the count so far first;
 * left out, everything is counted when the run stops.
 */
export function DowntimeDialog({
  reported = false,
  ended = false,
  onStart,
  ...dialog
}: Omit<TimerDialog, "timer"> & {
  /** The timer it takes over from; null when the machine is idle. */
  readonly timer: ProductionTimer | null;
  /** Asked because a problem was just reported with the machine stopped. */
  readonly reported?: boolean;
  readonly onStart: (reason: string | null, quantities: RunQuantities | null) => void;
}) {
  const reasons = AsyncResult.getOrElse(useAtomValue(downtimeReasonsAtom), () => []);
  return (
    <TimerQuestion
      {...dialog}
      title="Why is the machine down?"
      description={`${reported ? "The problem is sent. " : ""}Press the reason to start the downtime clock.`}
      pressed="Downtime"
      next="Next: the reason"
    >
      {(quantities) => (
        <ReasonButtons
          reasons={reasons.map((r) => [r.code, r.description || r.code])}
          busy={dialog.busy || ended}
          onPick={(reason) => onStart(reason, quantities)}
        />
      )}
    </TimerQuestion>
  );
}

interface Question extends Omit<TimerDialog, "ended"> {
  readonly title: string;
  readonly description: string;
  /** The button that stopped the clock. */
  readonly pressed: string;
  /** Where the count goes on to: "Next: the reason". */
  readonly next: string;
  /** The answers, given the count so far; null where no run is going. */
  readonly children: (quantities: RunQuantities | null) => ReactNode;
}

/** A question answered with one press; while a run is going, the count so far can come first. */
function TimerQuestion({
  timer,
  ...question
}: Omit<Question, "timer"> & { readonly timer: ProductionTimer | null }) {
  if (timer?.kind === "run") return <RunQuestion timer={timer} {...question} />;
  const { title, description, busy, error, onClose, children } = question;
  return (
    <FloorDialog {...{ title, description, busy, error, onClose }}>{children(null)}</FloorDialog>
  );
}

/** The count left out, everything is counted when the run stops. */
function RunQuestion({ title, description, pressed, next, children, ...question }: Question) {
  const { timer, job, busy, error, onClose } = question;
  const q = useQuantities(timer, job);
  const [counting, setCounting] = useState(false);
  // One dialog for both, so that it stays open from the one to the other.
  return (
    <FloorDialog
      title={counting ? "What has the run made so far?" : title}
      description={
        counting ? `${soFar(timer)}. The clock stopped when you pressed ${pressed}.` : description
      }
      onClose={onClose}
      busy={busy}
      error={counting ? null : error}
      dirty={q.typed}
      className={counting ? "sm:max-w-4xl" : undefined}
    >
      {counting ? (
        <CountForm
          {...question}
          q={q}
          onSubmit={() => {
            if (q.check()) setCounting(false);
          }}
          buttons={
            <Button type="submit" className={cn(bigButton, "mt-auto")}>
              {next}
            </Button>
          }
        />
      ) : (
        <>
          {children(q.quantities)}
          <Button
            variant="secondary"
            className={cn(bigButton, "w-full")}
            onClick={() => setCounting(true)}
          >
            <PackagePlusIcon />
            {q.goodQty + q.scrapQty > 0
              ? `Booking ${formatInteger(q.goodQty)} good, ${formatInteger(q.scrapQty)} scrap`
              : "Add the count so far first"}
          </Button>
        </>
      )}
    </FloorDialog>
  );
}

const nameButton = cn(bigButton, "h-auto min-h-16 px-3 py-2 whitespace-normal");

/**
 * Shift change (one press on the name): the time so far is booked to who ran it, and the clock
 * carries on under who takes over.
 */
export function HandOverDialog({
  operators,
  ended = false,
  onHandOver,
  ...dialog
}: TimerDialog & {
  /** Who can take over: everybody else, or only the operator the account is linked to. */
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly onHandOver: (operator: ReferenceCode, quantities: RunQuantities | null) => void;
}) {
  const { timer, busy } = dialog;
  return (
    <TimerQuestion
      {...dialog}
      title="Who is taking over?"
      description={`Job ${timer.woNo}. The time so far is booked to ${timer.operatorName}, and the clock carries on for the person you press.`}
      pressed="Hand over"
      next="Next: who takes over"
    >
      {(quantities) =>
        operators.length === 0 ? (
          <p className="text-muted-foreground text-lg">
            No other operators are set up. The office adds them under Setup, Code tables.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {operators.map((o) => (
              <Button
                key={o.code}
                variant="outline"
                disabled={busy || ended}
                className={nameButton}
                onClick={() => onHandOver(o, quantities)}
              >
                {o.description || o.code}
              </Button>
            ))}
          </div>
        )
      }
    </TimerQuestion>
  );
}

/** Who works the job beside its operator: press the names, then Save. */
export function HelpersDialog({
  timer,
  operators,
  onSave,
  ...dialog
}: Omit<TimerDialog, "job" | "ended"> & {
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly onSave: (codes: ReadonlyArray<ReferenceCode["code"]>) => void;
}) {
  const { busy } = dialog;
  const [on, setOn] = useState<ReadonlyArray<string>>(() => timer.helpers.map((h) => h.code));
  const chosen = operators.filter((o) => on.includes(o.code));
  return (
    <FloorDialog
      {...dialog}
      title="Who else is on this job?"
      description={`Job ${timer.woNo}, with ${timer.operatorName}. Their names are kept with what is booked; the hours stay the machine's.`}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {operators.map((o) => {
          const picked = on.includes(o.code);
          return (
            <Button
              key={o.code}
              variant={picked ? "default" : "outline"}
              aria-pressed={picked}
              disabled={busy || (!picked && chosen.length >= MAX_TIMER_HELPERS)}
              className={nameButton}
              onClick={() => setOn(picked ? on.filter((code) => code !== o.code) : [...on, o.code])}
            >
              {o.description || o.code}
            </Button>
          );
        })}
      </div>
      <Button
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
  onPause,
  onHold,
  ...dialog
}: Omit<TimerDialog, "job" | "ended"> & {
  readonly onPause: (reason: PauseReason | null) => void;
  readonly onHold: () => void;
}) {
  const { busy } = dialog;
  return (
    <FloorDialog
      {...dialog}
      title="Pause the clock?"
      description="Paused time is not booked. Press Resume when you are back."
    >
      <ReasonButtons
        reasons={PauseReason.literals.map((reason) => [reason, pauseReasonLabel[reason]])}
        busy={busy}
        onPick={onPause}
      />
      <div className="space-y-2 border-t pt-4">
        <Button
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
