import { useState } from "react";
import { Button } from "@/components/ui/button";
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
import { addDays, formatDate, formatDayMonth } from "@/lib/format";
import { cn } from "@/lib/utils";
import { hours, weekdayOf } from "./board";
import type { LaneDay, PlanItem } from "./model";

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

const QUICK_PICKS = 10;

/**
 * Asks which day a job goes on. Offers the line's next open days with their load, and says
 * when the day is closed, after the job's due date, or over the line's hours.
 */
export function DayDialog({
  request,
  today,
  onCancel,
  onConfirm,
}: {
  readonly request: DayRequest | null;
  readonly today: string;
  readonly onCancel: () => void;
  readonly onConfirm: (day: string) => void;
}) {
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        {request && (
          <DayForm
            // A new drop starts from its own suggestion.
            key={`${request.item.operationId}|${request.lane}|${request.suggested}`}
            request={request}
            today={today}
            onCancel={onCancel}
            onConfirm={onConfirm}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DayForm({
  request,
  today,
  onCancel,
  onConfirm,
}: {
  readonly request: DayRequest;
  readonly today: string;
  readonly onCancel: () => void;
  readonly onConfirm: (day: string) => void;
}) {
  const { item, lane, machineCode, days } = request;
  const [day, setDay] = useState(request.suggested);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day);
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
    if (load?.capacityHours === 0) {
      notes.push({
        tone: "warn",
        text: `${lane} is closed on ${formatDayMonth(day)}: the job goes on its next working day.`,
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
        if (valid) onConfirm(day);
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
      <div className="flex flex-col gap-2">
        <Label htmlFor="plan-day">Day</Label>
        <Input
          id="plan-day"
          type="date"
          value={day}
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
                    {weekdayOf(d)} {formatDayMonth(d)}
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
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!valid}>
          {valid ? `Plan on ${weekdayOf(day)} ${formatDayMonth(day)}` : "Plan"}
        </Button>
      </DialogFooter>
    </form>
  );
}
