import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type IsoDate, MAX_PLAN_MOVES, type Machine, sheetMisfits } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, ListChecksIcon, LockIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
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
import { addDays, date, formatInteger } from "@/lib/format";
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
  type PlanItem,
  planningLines,
  stepsOnLine,
} from "./model";
import { afterDue, ShiftList } from "./plan-shifts";

/** The most days one schedule covers, from the first day asked for. */
const DAYS_AHEAD = 91;
/** The select's value for "leave each step on its machine". */
const STAY = "stay";

const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/**
 * Move many steps at once, as when a machine breaks down: every step on a planning line from a
 * day on, less the ones unticked, to another line, another day, or both. Saved in one go
 * (`applyPlanMoves`), so either all of them move or none do.
 */
export function MoveStepsButton({
  today,
  machines,
  disabled,
}: {
  readonly today: string;
  readonly machines: ReadonlyArray<Machine>;
  /** While a what-if is open: its moves come first. */
  readonly disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!useAccess().canCall("applyPlanMoves")) return null;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="h-8"
        disabled={disabled}
        title={disabled ? "Save or discard the what-if first" : undefined}
        onClick={() => setOpen(true)}
      >
        <ListChecksIcon />
        Move steps
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-4xl">
          {open && (
            <MoveStepsForm today={today} machines={machines} onDone={() => setOpen(false)} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function MoveStepsForm({
  today,
  machines,
  onDone,
}: {
  readonly today: string;
  readonly machines: ReadonlyArray<Machine>;
  readonly onDone: () => void;
}) {
  const apply = useAtomSet(applyPlanMovesAtom, { mode: "promiseExit" });
  const { canCall } = useAccess();
  const lines = useMemo(() => planningLines(machines), [machines]);
  const byCode = useMemo(() => new Map(machines.map((m) => [m.code, m])), [machines]);
  const [from, setFrom] = useState(today);
  const [line, setLine] = useState("");
  const [to, setTo] = useState(STAY);
  const [dayKind, setDayKind] = useState<BulkDay["kind"]>("keep");
  const [day, setDay] = useState(today);
  const [later, setLater] = useState("1");
  /** Ticks changed by hand; a step nobody touched is ticked unless its date is locked. */
  const [touched, setTouched] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const result = useAtomValue(
    machineScheduleQuery(from as IsoDate, addDays(from, DAYS_AHEAD) as IsoDate),
  );
  const schedule = AsyncResult.isSuccess(result) ? result.value : undefined;
  const items = useMemo(
    () => (schedule && line !== "" ? stepsOnLine(schedule, line, from, machines) : []),
    [schedule, line, from, machines],
  );
  const target = to === STAY ? null : (lines.find((l) => l.code === to) ?? null);
  const checkOf = (item: PlanItem) =>
    target === null
      ? ({ ok: true, machineCode: item.machineCode } as const)
      : checkDrop(item, target, byCode);
  const ticked = (item: PlanItem) =>
    checkOf(item).ok && (touched.get(item.operationId) ?? !item.dateLocked);
  const picked = items.filter(ticked);
  const pickable = items.filter((i) => checkOf(i).ok);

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

  const tick = (changed: ReadonlyArray<PlanItem>, on: boolean) =>
    setTouched((prev) => new Map([...prev, ...changed.map((i) => [i.operationId, on] as const)]));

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
    toast.success(
      `Moved ${formatInteger(moves.length)} step${moves.length === 1 ? "" : "s"}${target ? ` to ${target.code}` : ""}`,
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
          Every step on one machine from a day on: for a breakdown, or to make room. Untick the ones
          that stay. They keep their order and go after what is already planned on the new day; each
          job's later steps follow if they have to.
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
        <Field>
          <FieldLabel htmlFor="move-from">Planned from</FieldLabel>
          <Input
            id="move-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(isDay(e.target.value) ? e.target.value : today)}
          />
        </Field>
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
              Nothing is planned on {line} from {date(from)}.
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
                      onCheckedChange={(v) => tick(pickable, v === true)}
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
                        onCheckedChange={(v) => tick([item], v === true)}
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
                      <JobLink woNo={item.woNo} />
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
          At most {MAX_PLAN_MOVES} steps move at once. Untick some, or start from a later day.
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
        </Button>
      </DialogFooter>
    </div>
  );
}
