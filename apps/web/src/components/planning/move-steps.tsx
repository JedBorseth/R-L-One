import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type IsoDate, MAX_PLAN_MOVES, type Machine, sheetMisfits } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, ListChecksIcon, LockIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { JobLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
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
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addDays, date, formatDate, formatInteger } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import {
  applyPlanMovesAtom,
  machineScheduleQuery,
  planMovesPreviewQuery,
  productionKey,
} from "@/rpc/production";
import {
  type BulkDay,
  bulkMoves,
  checkDrop,
  mondayOf,
  type PlanItem,
  planningLines,
  stepsOnLine,
} from "./model";
import { afterDue, ShiftList, useBulkPlanSaved } from "./plan-shifts";
import { useSeenSteps } from "./seen-steps";
import { SeenTag } from "./seen-tag";

/** The most days one schedule covers, from the first day asked for. */
const DAYS_AHEAD = 91;
/** The select's value for "leave each step on its machine". */
const STAY = "stay";

const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Where Move steps starts: a machine's day picked on the board, or nothing picked yet. */
export interface MoveStart {
  readonly line: string;
  readonly day: string;
}

/**
 * Move many steps at once, as when a machine is down for a day: the steps on a planning line on
 * the days picked, less the ones unticked, to another line, another day, or both. Saved in one
 * go (`applyPlanMoves`), so either all of them move or none do, and put back in one with Undo.
 */
export function MoveStepsButton({
  today,
  machines,
  disabled,
  start,
  onStart,
}: {
  readonly today: string;
  readonly machines: ReadonlyArray<Machine>;
  /** While a what-if is open: its moves come first. */
  readonly disabled: boolean;
  /** Open, on this machine and day; null when shut. */
  readonly start: MoveStart | null;
  readonly onStart: (start: MoveStart | null) => void;
}) {
  if (!useAccess().canCall("applyPlanMoves")) return null;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="h-8"
        disabled={disabled}
        title={disabled ? "Save or discard the what-if first" : undefined}
        onClick={() => onStart({ line: "", day: today })}
      >
        <ListChecksIcon />
        Move steps
      </Button>
      <Dialog open={start !== null} onOpenChange={(open) => !open && onStart(null)}>
        <DialogContent className="sm:max-w-4xl">
          {start && (
            <MoveStepsForm
              start={start}
              today={today}
              machines={machines}
              onDone={() => onStart(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Which of a machine's days: the one from, its week, or as far ahead as the plan is read. */
const spanEnds = (from: string) => ({
  "That day only": from,
  "To the end of its week": addDays(mondayOf(from), 6),
  "Everything from then on": addDays(from, DAYS_AHEAD),
});

function MoveStepsForm({
  start,
  today,
  machines,
  onDone,
}: {
  readonly start: MoveStart;
  readonly today: string;
  readonly machines: ReadonlyArray<Machine>;
  readonly onDone: () => void;
}) {
  const apply = useAtomSet(applyPlanMovesAtom, { mode: "promiseExit" });
  const { canCall } = useAccess();
  const lines = useMemo(() => planningLines(machines), [machines]);
  const byCode = useMemo(() => new Map(machines.map((m) => [m.code, m])), [machines]);
  const [from, setFrom] = useState(start.day);
  const [until, setUntil] = useState(start.day);
  const [line, setLine] = useState(start.line);
  const [to, setTo] = useState(STAY);
  const [dayKind, setDayKind] = useState<BulkDay["kind"]>("keep");
  const [day, setDay] = useState(start.day < today ? today : start.day);
  const [later, setLater] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const result = useAtomValue(
    machineScheduleQuery(from as IsoDate, addDays(from, DAYS_AHEAD) as IsoDate),
  );
  const schedule = AsyncResult.isSuccess(result) ? result.value : undefined;
  const items = useMemo(
    () => (schedule && line !== "" ? stepsOnLine(schedule, line, from, until, machines) : []),
    [schedule, line, from, until, machines],
  );
  // Read over every machine and day fetched, so picking another machine or more days never
  // passes off a step that came in meanwhile as one that was there.
  const seen = useSeenSteps(
    { from, to: addDays(from, DAYS_AHEAD) },
    schedule?.operations.filter((o) => o.completedAt === null),
  );
  const target = to === STAY ? null : (lines.find((l) => l.code === to) ?? null);
  const checkOf = (item: PlanItem) =>
    target === null
      ? ({ ok: true, machineCode: item.machineCode } as const)
      : checkDrop(item, target, byCode);
  // A step nobody touched is ticked unless its date is locked, or it came in since.
  const ticked = (item: PlanItem) => checkOf(item).ok && seen.ticked(item, !item.dateLocked);
  const picked = items.filter(ticked);
  const pickable = items.filter((i) => checkOf(i).ok);
  const arrived = items.filter((i) => seen.seenAs(i) !== "seen").length;
  const ends = spanEnds(from);

  const workingDays = Number(later);
  const bulkDay: BulkDay | null =
    dayKind === "keep"
      ? { kind: "keep" }
      : dayKind === "on"
        ? isDay(day) && day >= today
          ? { kind: "on", day }
          : null
        : Number.isInteger(workingDays) && workingDays >= 1 && workingDays <= 60
          ? { kind: "later", workingDays }
          : null;
  const moves =
    schedule && bulkDay
      ? bulkMoves({ items: picked, line: target, day: bulkDay, schedule, machines })
      : [];
  const tooMany = moves.length > MAX_PLAN_MOVES;
  // The jobs' later steps that would be pushed, once the ticks have settled.
  const settled = useSettled(tooMany ? [] : moves, 300);
  const preview = useAtomValue(
    queryIf(settled.length > 0 && canCall("previewPlanMoves"), () =>
      planMovesPreviewQuery([settled[0]!, ...settled.slice(1)]),
    ),
  );
  const shifts = AsyncResult.isSuccess(preview) ? (preview.value ?? []) : [];
  const moved = new Set(settled.map((m) => m.operationId));
  const followed = moves.length > 0 ? shifts.filter((s) => !moved.has(s.operationId)) : [];
  const pastDue = moves.length > 0 ? shifts.filter(afterDue) : [];

  const saved = useBulkPlanSaved();

  const submit = async () => {
    const [first, ...rest] = moves;
    if (first === undefined) return;
    setBusy(true);
    setError(null);
    const exit = await apply({
      payload: { moves: [first, ...rest] },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    saved(
      `Moved ${formatInteger(moves.length)} step${moves.length === 1 ? "" : "s"}${target ? ` to ${target.code}` : ""}`,
      exit.value.undo,
    );
    onDone();
  };

  /** Where a step would run, or why it can't go. */
  const outcome = (item: PlanItem) => {
    const check = checkOf(item);
    if (!check.ok) return <span className="text-critical-ink">{check.reason}</span>;
    const machine = byCode.get(check.machineCode);
    if (machine && sheetMisfits(machine, item.sheet).length > 0) {
      return <span className="text-warning-ink">Sheet doesn't fit {check.machineCode}</span>;
    }
    return check.machineCode === item.machineCode ? null : check.machineCode;
  };

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Move steps</DialogTitle>
        <DialogDescription>
          One machine's steps on the days you pick: for a breakdown, or to make room. Untick the
          ones that stay. They keep their order and go after what is already planned on the new day;
          each job's later steps follow if they have to.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="move-line">On machine</FieldLabel>
          <Select value={line} onValueChange={setLine}>
            <SelectTrigger id="move-line">
              <SelectValue placeholder="Pick a machine" />
            </SelectTrigger>
            <SelectContent>
              {lines.map((l) => (
                <SelectItem key={l.code} value={l.code}>
                  {l.code} · {l.description}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="grid gap-1.5">
          <div className="flex gap-2">
            <Field>
              <FieldLabel htmlFor="move-from">Planned from</FieldLabel>
              <Input
                id="move-from"
                type="date"
                value={from}
                onChange={(e) => {
                  const next = isDay(e.target.value) ? e.target.value : today;
                  setFrom(next);
                  // One day stays one day; a longer stretch keeps its end while it can.
                  setUntil((to) =>
                    to === from || to < next || to > addDays(next, DAYS_AHEAD) ? next : to,
                  );
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="move-until">to</FieldLabel>
              <Input
                id="move-until"
                type="date"
                min={from}
                max={addDays(from, DAYS_AHEAD)}
                value={until}
                onChange={(e) => {
                  const next = e.target.value;
                  setUntil(isDay(next) && next >= from ? next : from);
                }}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-1">
            {Object.entries(ends).map(([name, end]) => (
              <Button
                key={name}
                type="button"
                size="sm"
                variant={until === end ? "secondary" : "ghost"}
                aria-pressed={until === end}
                className="h-6 px-2 text-xs"
                onClick={() => setUntil(end)}
              >
                {name}
              </Button>
            ))}
          </div>
        </div>
        <Field>
          <FieldLabel htmlFor="move-to">Move to machine</FieldLabel>
          <Select value={to} onValueChange={setTo}>
            <SelectTrigger id="move-to">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={STAY}>Leave on its machine</SelectItem>
              {lines
                .filter((l) => l.code !== line)
                .map((l) => (
                  <SelectItem key={l.code} value={l.code}>
                    {l.code} · {l.description}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="move-day-kind">Day</FieldLabel>
          <div className="flex gap-2">
            <Select value={dayKind} onValueChange={(v) => setDayKind(v as BulkDay["kind"])}>
              <SelectTrigger id="move-day-kind" className="flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="keep">Keep each step's day</SelectItem>
                <SelectItem value="on">All on one day</SelectItem>
                <SelectItem value="later">Later by working days</SelectItem>
              </SelectContent>
            </Select>
            {dayKind === "on" && (
              <Input
                type="date"
                aria-label="New day"
                className="w-40"
                min={today}
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            )}
            {dayKind === "later" && (
              <Input
                type="number"
                aria-label="Working days later"
                className="w-24"
                min={1}
                max={60}
                value={later}
                onChange={(e) => setLater(e.target.value)}
              />
            )}
          </div>
        </Field>
      </div>
      {line !== "" && (
        <div className="max-h-[42vh] overflow-y-auto">
          {AsyncResult.isFailure(result) ? (
            <p className="text-critical-ink py-6 text-center text-sm">
              The plan couldn't load. Close this and try again.
            </p>
          ) : schedule === undefined ? (
            <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-40 w-full" />
          ) : items.length === 0 ? (
            <p className="text-muted-foreground py-6 text-center text-sm">
              Nothing is planned on {line}{" "}
              {from === until ? `on ${date(from)}` : `from ${date(from)} to ${date(until)}`}.
            </p>
          ) : (
            <Table aria-label="Steps to move" className={condensedTable}>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <Checkbox
                      aria-label="Tick every step"
                      disabled={pickable.length === 0}
                      checked={
                        picked.length === 0
                          ? false
                          : picked.length === pickable.length
                            ? true
                            : "indeterminate"
                      }
                      onCheckedChange={(v) => seen.tick(pickable, v === true)}
                    />
                  </TableHead>
                  <TableHead>Planned</TableHead>
                  <TableHead>Job</TableHead>
                  <TableHead className="text-right">Seq</TableHead>
                  <TableHead>Machine</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Due</TableHead>
                  <TableHead className="text-right">Left</TableHead>
                  <TableHead>Goes to</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.operationId}>
                    <TableCell>
                      <Checkbox
                        aria-label={`Tick job ${item.woNo} step ${item.seq}`}
                        disabled={!checkOf(item).ok}
                        checked={ticked(item)}
                        onCheckedChange={(v) => seen.tick([item], v === true)}
                      />
                    </TableCell>
                    <TableCell>
                      <span data-whole="" className="inline-flex items-center gap-1">
                        {date(item.plannedOn)}
                        {item.dateLocked && (
                          <LockIcon
                            className="text-muted-foreground size-3"
                            aria-label="Date locked"
                          />
                        )}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1.5">
                        <JobLink woNo={item.woNo} />
                        <SeenTag as={seen.seenAs(item)} />
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{item.seq}</TableCell>
                    <TableCell>{item.machineCode}</TableCell>
                    <TableCell>
                      <OneLine>{item.customerName ?? "Stock job"}</OneLine>
                    </TableCell>
                    <TableCell>{date(item.jobDueOn)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatInteger(item.remainingQty)}
                    </TableCell>
                    <TableCell>{outcome(item)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      )}
      {arrived > 0 && (
        <p role="status" className="text-info-ink text-sm">
          {arrived === 1 ? "A step has" : `${formatInteger(arrived)} steps have`} been planned here
          since you opened this. Tick {arrived === 1 ? "it" : "the ones"} to move{" "}
          {arrived === 1 ? "it" : ""} too.
        </p>
      )}
      {(followed.length > 0 || pastDue.length > 0) && (
        <div
          role="note"
          aria-label="What else moves"
          className="bg-warning-soft text-warning-ink max-h-40 overflow-y-auto rounded-lg px-3 py-2 text-xs"
        >
          {pastDue.length > 0 && (
            <p className="text-critical-ink font-medium">
              {formatInteger(pastDue.length)} step{pastDue.length === 1 ? "" : "s"} would run after{" "}
              {pastDue.length === 1 ? "its job is" : "their jobs are"} due.
            </p>
          )}
          {followed.length > 0 && (
            <>
              <p className="font-medium">
                {followed.length === 1
                  ? "A later step moves too:"
                  : `${formatInteger(followed.length)} later steps move too:`}
              </p>
              <ShiftList shifts={followed} showJob />
            </>
          )}
        </div>
      )}
      {tooMany && (
        <p role="alert" className="text-critical-ink text-sm">
          At most {MAX_PLAN_MOVES} steps move at once. Untick some, or pick fewer days.
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button disabled={busy || moves.length === 0 || tooMany} onClick={() => void submit()}>
          Move {formatInteger(moves.length)} step{moves.length === 1 ? "" : "s"}
          {target && ` to ${target.code}`}
          {bulkDay?.kind === "on" && ` on ${formatDate(bulkDay.day)}`}
        </Button>
      </DialogFooter>
    </div>
  );
}
