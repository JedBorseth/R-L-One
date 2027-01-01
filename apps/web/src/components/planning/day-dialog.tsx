import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, PlanShift } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { addDays, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { planMovesPreviewQuery } from "@/rpc/production";
import { hours, weekdayOf } from "./board";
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

/**
 * Asks which day a job goes on. Offers the line's next open days with their load, and says
 * when the day is closed, after the job's due date, or over the line's hours.
 */
export function DayDialog({
  request,
  now,
  onRebase,
  today,
  whatIf,
  onCancel,
  onConfirm,
}: {
  readonly request: DayRequest | null;
  /** The step as the plan has it now; null when it is on it no more. */
  readonly now: PlanItem | null | undefined;
  /** Go on with the day picked, knowing where the step is now. */
  readonly onRebase: (item: PlanItem) => void;
  readonly today: string;
  /** Trying moves without saving: the board itself shows what follows. */
  readonly whatIf: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (day: string, choice: DayChoice) => void;
}) {
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        {request && (
          <DayForm
            // A new drop starts from its own suggestion.
            key={`${request.item.operationId}|${request.lane}|${request.suggested}`}
            request={request}
            now={now}
            onRebase={onRebase}
            today={today}
            whatIf={whatIf}
            onCancel={onCancel}
            onConfirm={onConfirm}
          />
        )}
      </DialogContent>
    </Dialog>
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
  const wanted =
    !off && asked !== null && hasLaterSteps(item) && asked !== item.plannedOn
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
      !off &&
      allowed &&
      hasLaterSteps(item) &&
      day !== null &&
      day !== item.plannedOn &&
      (day !== asked ||
        AsyncResult.isInitial(pushed) ||
        (earlier && AsyncResult.isInitial(forward))),
    pushed: followers(pushed),
    forward: followers(forward),
  };
}

function DayForm({
  request,
  now,
  onRebase,
  today,
  whatIf,
  onCancel,
  onConfirm,
}: {
  readonly request: DayRequest;
  readonly now: PlanItem | null | undefined;
  readonly onRebase: (item: PlanItem) => void;
  readonly today: string;
  readonly whatIf: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (day: string, choice: DayChoice) => void;
}) {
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
  const after = !valid
    ? undefined
    : sameDay
      ? load?.plannedHours
      : (load?.plannedHours ?? 0) + item.estimatedHours;

  // The line's next open days, from today (or the suggestion, if earlier).
  const picks: Array<string> = [];
  const start = request.suggested < today ? request.suggested : today;
  for (let i = 0; picks.length < QUICK_PICKS && i < 60; i++) {
    const d = addDays(start, i);
    const hoursThatDay = days.get(d)?.capacityHours;
    if (hoursThatDay !== undefined && hoursThatDay > 0) picks.push(d);
  }

  const notes: Array<{ readonly tone: "warn" | "info"; readonly text: string }> = [];
  if (valid) {
    if (day !== picked) {
      notes.push({
        tone: "warn",
        text: `${lane} is closed on ${weekdayOf(picked)} ${formatDate(picked)}: the job goes to ${weekdayOf(day)} ${formatDate(day)}.`,
      });
    } else if (load?.capacityHours === 0) {
      notes.push({
        tone: "warn",
        text: `${lane} is closed on ${formatDate(day)}: the job goes on its next working day.`,
      });
    }
    if (day < today) notes.push({ tone: "warn", text: "That day has passed." });
    if (day > item.jobDueOn) {
      notes.push({
        tone: "warn",
        text: `That is after the job is due (${formatDate(item.jobDueOn)}).`,
      });
    }
    if (load?.capacityHours !== undefined && load.capacityHours > 0 && after !== undefined) {
      notes.push({
        tone: after > load.capacityHours ? "warn" : "info",
        text: `${lane} would have ${hours(after)} of ${hours(load.capacityHours)} hours planned that day.`,
      });
    }
    if (machineCode !== item.machineCode) {
      notes.push({ tone: "info", text: `It moves from ${item.machineCode} to ${machineCode}.` });
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !pending && !movedSince) onConfirm(day, { bringLater, followed });
      }}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>
          Plan job {item.woNo} on {lane}
        </DialogTitle>
        <DialogDescription>
          {item.customerName ?? "Stock job"}
          {item.customerPo ? ` · PO ${item.customerPo}` : ""} · due {formatDate(item.jobDueOn)}
          {item.plannedOn ? ` · now ${item.machineCode} ${formatDate(item.plannedOn)}` : ""}
        </DialogDescription>
      </DialogHeader>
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
                <Button type="button" size="sm" variant="outline" onClick={() => onRebase(now)}>
                  Keep what I picked
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={onCancel}>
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
            {picks.map((d) => {
              const l = days.get(d);
              const capacity = l?.capacityHours ?? 0;
              const planned = l?.plannedHours ?? 0;
              const full = capacity > 0 && planned >= capacity;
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
                    {hours(planned)}/{hours(capacity)}h
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {notes.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs">
          {notes.map((n) => (
            <li
              key={n.text}
              className={
                n.tone === "warn" ? "text-warning-ink font-medium" : "text-muted-foreground"
              }
            >
              {n.text}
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
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!valid || pending || movedSince}>
          {valid ? `Plan on ${weekdayOf(day)} ${formatDate(day)}` : "Plan"}
        </Button>
      </DialogFooter>
    </form>
  );
}
