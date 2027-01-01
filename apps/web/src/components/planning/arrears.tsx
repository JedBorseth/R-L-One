import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, Machine, MachineSchedule, ScheduledOperation } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { HistoryIcon } from "lucide-react";
import { useState } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { JobLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { StepLine } from "@/components/production/job-step";
import { stepSentence } from "@/components/production/job-step-text";
import { Refusal } from "@/components/refusal";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, formatInteger } from "@/lib/format";
import { planArrearsQuery, productionKey, rescheduleArrearsAtom } from "@/rpc/production";
import { landsOn, resourceOf } from "./model";
import { useBulkPlanSaved } from "./plan-shifts";
import { useSeenSteps } from "./seen-steps";
import { SeenTag } from "./seen-tag";

/** Every day there is, for a list that is not of some days: what it opened with is what was seen. */
const ANY_DAY = { from: "0000-01-01", to: "9999-12-31" };

type MachineDays = MachineSchedule["days"];

/** The day each step goes on when moved to `day`: its machine's next working day, if closed then. */
const landings = (days: MachineDays, machines: ReadonlyArray<Machine>) => {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const lines = new Map<string, Map<string, MachineDays[number]>>();
  for (const d of days) {
    const line = lines.get(d.machineCode) ?? new Map<string, MachineDays[number]>();
    lines.set(d.machineCode, line.set(d.day, d));
  }
  return (step: ScheduledOperation, day: string): string =>
    landsOn(lines.get(resourceOf(step.machineCode, byCode)) ?? new Map(), day) ?? day;
};

/**
 * Overdue steps (OrderlineBOX's Reschedule Works Order Arrears, PCKt020c): operations still to do
 * that were planned before today. The button says how many; its dialog lists them and moves
 * the ones ticked to one day, each on its machine's working day, the jobs' later steps after.
 */
export function ArrearsButton({
  today,
  days,
  machines,
  open,
  onOpenChange: setOpen,
}: {
  readonly today: string;
  /** Each machine's hours on the days ahead: which ones are closed. */
  readonly days: MachineDays;
  readonly machines: ReadonlyArray<Machine>;
  /** The dialog, open: the dashboard's "Overdue steps" opens Planning on it. */
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const result = useAtomValue(planArrearsQuery(today as IsoDate));
  const rows = AsyncResult.isSuccess(result) ? result.value : [];
  if (rows.length === 0) return null;
  return (
    <>
      <Button variant="outline" size="sm" className="h-8" onClick={() => setOpen(true)}>
        <HistoryIcon />
        Overdue steps
        <span className="text-critical-ink tabular">{rows.length}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-4xl">
          {open && (
            <ArrearsForm
              rows={rows}
              today={today}
              days={days}
              machines={machines}
              onDone={() => setOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ArrearsForm({
  rows,
  today,
  days,
  machines,
  onDone,
}: {
  readonly rows: ReadonlyArray<ScheduledOperation>;
  readonly today: string;
  readonly days: MachineDays;
  readonly machines: ReadonlyArray<Machine>;
  readonly onDone: () => void;
}) {
  const reschedule = useAtomSet(rescheduleArrearsAtom, { mode: "promiseExit" });
  const { canCall } = useAccess();
  const seen = useSeenSteps(ANY_DAY, rows);
  const picked = rows.filter((r) => seen.ticked(r));
  const saved = useBulkPlanSaved();
  const lands = landings(days, machines);
  const [chosen, setDay] = useState<string | null>(null);
  // Today, or the first day after it that one of these machines works.
  const day = chosen ?? rows.map((r) => lands(r, today)).sort()[0] ?? today;
  const moved = new Map<string, Array<ScheduledOperation>>();
  for (const r of picked) moved.set(lands(r, day), [...(moved.get(lands(r, day)) ?? []), r]);
  const [only] = moved.size === 1 ? [...moved.keys()] : [];
  const words = only !== undefined ? date(only) : `${date(day)} or after`;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    // Always the ones ticked by name: a step that falls behind meanwhile is not one of them.
    const [first, ...rest] = picked.map((r) => r.operationId);
    if (first === undefined) return;
    if (day < today) {
      setError("Move them to today or later.");
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await reschedule({
      payload: {
        before: today as IsoDate,
        to: day as IsoDate,
        operationIds: [first, ...rest],
      },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    const n = exit.value.moved.length;
    saved(`Moved ${formatInteger(n)} operation${n === 1 ? "" : "s"} to ${words}`, exit.value.undo);
    onDone();
  };

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Reschedule overdue steps</DialogTitle>
        <DialogDescription>
          Operations still to do that were planned before today. The ones ticked move to one day, on
          each machine's next working day when it is closed then; each job's later steps follow.
        </DialogDescription>
      </DialogHeader>
      <div className="max-h-[50vh] overflow-y-auto">
        <Table aria-label="Overdue steps" className={condensedTable}>
          <TableHeader>
            <TableRow>
              <TableHead>
                <Checkbox
                  aria-label="Tick every operation"
                  checked={
                    picked.length === 0 ? false : picked.length === rows.length || "indeterminate"
                  }
                  onCheckedChange={(v) => seen.tick(rows, v === true)}
                />
              </TableHead>
              <TableHead>Planned</TableHead>
              <TableHead>Job</TableHead>
              <TableHead className="text-right">Seq</TableHead>
              <TableHead>Machine</TableHead>
              <TableHead>Step</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Due</TableHead>
              <TableHead className="text-right">Left</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.operationId}>
                <TableCell>
                  <Checkbox
                    aria-label={`Tick job ${r.woNo} step ${r.seq}`}
                    checked={seen.ticked(r)}
                    onCheckedChange={(v) => seen.tick([r], v === true)}
                  />
                </TableCell>
                <TableCell className="text-critical-ink">{date(r.plannedOn)}</TableCell>
                <TableCell>
                  <span className="inline-flex items-center gap-1.5">
                    <JobLink woNo={r.woNo} />
                    <SeenTag as={seen.seenAs(r)} />
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.seq}</TableCell>
                <TableCell>{r.machineCode}</TableCell>
                <TableCell>
                  <div data-whole="" className="max-w-44">
                    <StepLine step={r.step} title={stepSentence(r.step)} className="text-[11px]" />
                  </div>
                </TableCell>
                <TableCell>
                  <OneLine>{r.customerName}</OneLine>
                </TableCell>
                <TableCell>{date(r.jobDueOn)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatInteger(r.remainingQty)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Field className="max-w-48">
        <FieldLabel htmlFor="arrears-day">Move to</FieldLabel>
        <Input
          id="arrears-day"
          type="date"
          min={today}
          value={day}
          onChange={(e) => setDay(e.target.value || null)}
        />
      </Field>
      {[...moved].some(([on]) => on !== day) && (
        <ul aria-label="Closed that day" className="text-warning-ink -mt-2 text-xs font-medium">
          {[...moved].sort().map(
            ([on, steps]) =>
              on !== day && (
                <li key={on}>
                  {[...new Set(steps.map((s) => s.machineCode))].join(", ")} closed on {date(day)}:{" "}
                  {formatInteger(steps.length)} step{steps.length === 1 ? " goes" : "s go"} to{" "}
                  {date(on)}.
                </li>
              ),
          )}
        </ul>
      )}
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button
          disabled={busy || picked.length === 0 || !canCall("rescheduleArrears")}
          onClick={() => void submit()}
        >
          Move {picked.length} to {words}
        </Button>
      </DialogFooter>
    </div>
  );
}
