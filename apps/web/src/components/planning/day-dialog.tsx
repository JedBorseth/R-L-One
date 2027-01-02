import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, PlanShift } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { addDays, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { planMovesPreviewQuery } from "@/rpc/production";
import { weekdayOf } from "./board";
import { hours } from "./board-context";
import { type LaneDay, landsOn, type PlanItem } from "./model";
import { hasLaterSteps, ShiftList } from "./plan-shifts";

/** A job dropped somewhere a day can't be read from: which machine, and the day suggested. */
export interface DayRequest {
  readonly item: PlanItem;
  /** The planning line (lane) it goes on. */
  readonly lane: string;
  /** The machine it will run on there. */
  readonly machineCode: string;
  /** The day suggested: the day of the cards where it was dropped. */
  readonly suggested: string;
  /** Load per day on the line, for the quick picks. */
  readonly days: ReadonlyMap<string, LaneDay>;
}

/** What goes with the day picked: the job's later steps that move too. */
export interface DayChoice {
  /** Have the later steps follow on from it, even where that is sooner than now. */
  readonly bringLater: boolean;
  readonly followed: ReadonlyArray<PlanShift>;
}

const QUICK_PICKS = 10;

/** Whether the planner last had later steps come forward too: the box stays as they left it. */
const BRING_KEY = "rl-one.planning.bring-later";
const bringsLater = () => {
  try {
    return localStorage.getItem(BRING_KEY) === "yes";
  } catch {
    return false;
  }
};
const rememberBringsLater = (on: boolean) => {
  try {
    localStorage.setItem(BRING_KEY, on ? "yes" : "no");
  } catch {
    // Not kept: the box starts empty next time.
  }
};

interface DayFormProps {
  readonly request: DayRequest;
  /** The step as the plan has it now; null when it is on it no more. */
  readonly now: PlanItem | null | undefined;
  /** Go on with the day picked, knowing where the step is now. */
  readonly onRebase: (item: PlanItem) => void;
  readonly today: string;
  /** Trying moves without saving: the board itself shows what follows. */
  readonly whatIf: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (day: string, choice: DayChoice) => void;
}

/**
 * Asks which day a job goes on. Offers the line's next open days with their load, and says
 * when the day is closed, after the job's due date, or over the line's hours.
 */
export function DayDialog({
  request,
  ...form
}: Omit<DayFormProps, "request"> & { readonly request: DayRequest | null }) {
  return (
    <DialogFor on={request} onClose={form.onCancel} className="sm:max-w-md">
      {(request) => (
        <DayForm
          // A new drop starts from its own suggestion.
          key={`${request.item.operationId}|${request.lane}|${request.suggested}`}
          request={request}
          {...form}
        />
      )}
    </DialogFor>
  );
}

/**
 * The job's later steps the move would take with it (`pushed`), and, moving a step to an
 * earlier day, the ones that could come forward behind it (`forward`).
 */
function useFollowers(request: DayRequest, day: string | null, off: boolean) {
  const { item, machineCode } = request;
  const { canCall } = useAccess();
  const asked = useSettled(day, 200);
  const moves = (to: string | null) =>
    !off && to !== null && hasLaterSteps(item) && to !== item.plannedOn;
  const wanted = moves(asked)
    ? {
        operationId: item.operationId,
        plannedOn: asked as IsoDate,
        ...(machineCode === item.machineCode ? {} : { machineCode }),
      }
    : null;
  const earlier = wanted !== null && item.plannedOn !== null && wanted.plannedOn < item.plannedOn;
  const allowed = canCall("previewPlanMoves");
  const pushed = useAtomValue(
    queryIf(allowed && wanted !== null, () => planMovesPreviewQuery([wanted!])),
  );
  const forward = useAtomValue(
    queryIf(allowed && earlier, () => planMovesPreviewQuery([{ ...wanted!, bringLater: true }])),
  );
  const followers = (result: typeof pushed) =>
    AsyncResult.isSuccess(result) ? (result.value ?? []).filter((s) => !s.asked) : [];
  return {
    /** The day has changed since the steps were worked out, or they are being worked out. */
    pending:
      allowed &&
      moves(day) &&
      (day !== asked ||
        AsyncResult.isInitial(pushed) ||
        (earlier && AsyncResult.isInitial(forward))),
    pushed: followers(pushed),
    forward: followers(forward),
  };
}

function DayForm({ request, now, onRebase, today, whatIf, onCancel, onConfirm }: DayFormProps) {
  const { item, lane, machineCode, days } = request;
  const [picked, setDay] = useState(request.suggested);
  const [bring, setBring] = useState(bringsLater);
  const movedSince =
    now === null ||
    (now !== undefined &&
      (now.plannedOn !== item.plannedOn || now.machineCode !== item.machineCode));
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(picked);
  // The day it goes on, which is the next working day when the one picked is closed: what is
  // said below, and what the button does, is for that day.
  const day = (valid ? landsOn(days, picked) : null) ?? picked;
  const { pending, pushed, forward } = useFollowers(request, valid ? day : null, whatIf);
  const bringLater = bring && forward.length > 0;
  const followed = bringLater ? forward : pushed;
  // The box is there at once, before the later steps' days are worked out.
  const goesEarlier =
    valid && !whatIf && hasLaterSteps(item) && item.plannedOn !== null && day < item.plannedOn;
  const load = valid ? days.get(day) : undefined;
  const sameDay = item.plannedOn === day && item.machineCode === machineCode;
  const after = (load?.plannedHours ?? 0) + (sameDay ? 0 : item.estimatedHours);

  // The line's next open days, from today (or the suggestion, if earlier).
  const start = request.suggested < today ? request.suggested : today;
  const picks = Array.from({ length: 60 }, (_, i) => addDays(start, i))
    .flatMap((d) => {
      const { capacityHours = 0, plannedHours = 0 } = days.get(d) ?? {};
      return capacityHours > 0 ? [{ day: d, capacityHours, plannedHours }] : [];
    })
    .slice(0, QUICK_PICKS);

  const open = load?.capacityHours ?? 0;
  const said: ReadonlyArray<false | readonly [text: string, mild?: boolean]> = valid
    ? [
        day !== picked
          ? [
              `${lane} is closed on ${weekdayOf(picked)} ${formatDate(picked)}: the job goes to ${weekdayOf(day)} ${formatDate(day)}.`,
            ]
          : load?.capacityHours === 0 && [
              `${lane} is closed on ${formatDate(day)}: the job goes on its next working day.`,
            ],
        day < today && ["That day has passed."],
        day > item.jobDueOn && [`That is after the job is due (${formatDate(item.jobDueOn)}).`],
        open > 0 && [
          `${lane} would have ${hours(after)} of ${hours(open)} hours planned that day.`,
          after <= open,
        ],
        machineCode !== item.machineCode && [
          `It moves from ${item.machineCode} to ${machineCode}.`,
          true,
        ],
      ]
    : [];
  const notes = said.filter((note) => note !== false);

  return (
    <form
      onSubmit={submits(() => {
        if (valid && !pending && !movedSince) onConfirm(day, { bringLater, followed });
      })}
      className="flex flex-col gap-4"
    >
      <DialogHead
        title={
          <>
            Plan job {item.woNo} on {lane}
          </>
        }
      >
        {item.customerName ?? "Stock job"}
        {item.customerPo ? ` · PO ${item.customerPo}` : ""} · due {formatDate(item.jobDueOn)}
        {item.plannedOn ? ` · now ${item.machineCode} ${formatDate(item.plannedOn)}` : ""}
      </DialogHead>
      {movedSince && (
        <div
          role="alert"
          className="bg-warning-soft text-warning-ink grid gap-2.5 rounded-lg px-3 py-2.5 text-sm"
        >
          {now ? (
            <>
              <p>
                Someone else moved this step while you had it open: it is now on {now.machineCode},{" "}
                {now.plannedOn ? formatDate(now.plannedOn) : "with no day"}.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => onRebase(now)}>
                  Keep what I picked
                </Button>
                <Button size="sm" variant="outline" onClick={onCancel}>
                  Leave it there
                </Button>
              </div>
            </>
          ) : (
            <p>
              This step is no longer on the days shown: while you had this open it was finished,
              removed or moved further off.
            </p>
          )}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="plan-day">Day</Label>
        <Input
          id="plan-day"
          type="date"
          value={picked}
          onChange={(e) => setDay(e.target.value)}
          required
          autoFocus
        />
      </div>
      {picks.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground text-xs font-medium">Next days on {lane}</span>
          <div className="flex flex-wrap gap-1.5">
            {picks.map(({ day: d, capacityHours, plannedHours }) => {
              const full = plannedHours >= capacityHours;
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={d === day}
                  onClick={() => setDay(d)}
                  className={cn(
                    "focus-visible:ring-ring/50 flex flex-col items-start rounded-md border px-2 py-1 text-left text-xs outline-none focus-visible:ring-[3px]",
                    d === day ? "border-brand bg-brand-soft" : "hover:bg-muted",
                  )}
                >
                  <span className="font-medium">
                    {weekdayOf(d)} {formatDate(d)}
                  </span>
                  <span
                    className={cn(
                      "tabular",
                      full ? "text-critical-ink" : "text-muted-foreground",
                      d > item.jobDueOn && !full && "text-warning-ink",
                    )}
                  >
                    {hours(plannedHours)}/{hours(capacityHours)}h
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {notes.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs">
          {notes.map(([text, mild]) => (
            <li
              key={text}
              className={mild ? "text-muted-foreground" : "text-warning-ink font-medium"}
            >
              {text}
            </li>
          ))}
        </ul>
      )}
      {pushed.length > 0 && !bringLater && (
        <div
          role="note"
          aria-label="Later steps that move too"
          className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-xs"
        >
          <p className="font-medium">
            The job's later step{pushed.length === 1 ? " moves" : "s move"} too:
          </p>
          <ShiftList shifts={pushed} />
        </div>
      )}
      {(forward.length > 0 || (goesEarlier && pending)) && (
        <div className="bg-muted/40 flex items-start gap-2 rounded-md px-3 py-2 text-xs">
          <Checkbox
            id="plan-bring-later"
            checked={bring}
            onCheckedChange={(v) => {
              setBring(v === true);
              rememberBringsLater(v === true);
            }}
          />
          <div>
            <Label htmlFor="plan-bring-later" className="text-xs">
              Bring the job's later steps forward to follow it
            </Label>
            {pending ? (
              <p className="text-muted-foreground mt-1">Working out where they would go…</p>
            ) : (
              <ShiftList shifts={forward} className="mt-1" />
            )}
          </div>
        </div>
      )}
      <DialogButtons
        onCancel={onCancel}
        save={valid ? `Plan on ${weekdayOf(day)} ${formatDate(day)}` : "Plan"}
        disabled={!valid || pending || movedSince}
      />
    </form>
  );
}
