import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, ScheduledOperation } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, HistoryIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { condensedTable } from "@/components/data-table/condensed";
import { JobLink } from "@/components/links";
import { StepLine } from "@/components/production/job-step";
import { stepSentence } from "@/components/production/job-step-text";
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
import { date, formatInteger, text } from "@/lib/format";
import { planArrearsQuery, productionKey, rescheduleArrearsAtom } from "@/rpc/production";

/**
 * Overdue steps (OrderlineBOX's Reschedule Works Order Arrears, PCKt020c): operations still to do
 * that were planned before today. The button says how many; its dialog lists them and moves
 * the ones ticked to one day, each on its machine's working day, the jobs' later steps after.
 */
export function ArrearsButton({ today }: { readonly today: string }) {
  const result = useAtomValue(planArrearsQuery(today as IsoDate));
  const [open, setOpen] = useState(false);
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
          {open && <ArrearsForm rows={rows} today={today} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ArrearsForm({
  rows,
  today,
  onDone,
}: {
  readonly rows: ReadonlyArray<ScheduledOperation>;
  readonly today: string;
  readonly onDone: () => void;
}) {
  const reschedule = useAtomSet(rescheduleArrearsAtom, { mode: "promiseExit" });
  const { canCall } = useAccess();
  const [picked, setPicked] = useState<ReadonlySet<number>>(
    () => new Set(rows.map((r) => r.operationId)),
  );
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const all = picked.size === rows.length;

  const submit = async () => {
    const ids = rows.map((r) => r.operationId).filter((id) => picked.has(id));
    const [first, ...rest] = ids;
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
        ...(all ? {} : { operationIds: [first, ...rest] }),
      },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    const n = exit.value.length;
    toast.success(`Moved ${formatInteger(n)} operation${n === 1 ? "" : "s"} to ${date(day)}`);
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
                  checked={all}
                  onCheckedChange={(v) =>
                    setPicked(v === true ? new Set(rows.map((r) => r.operationId)) : new Set())
                  }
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
                    checked={picked.has(r.operationId)}
                    onCheckedChange={(v) => {
                      const next = new Set(picked);
                      if (v === true) next.add(r.operationId);
                      else next.delete(r.operationId);
                      setPicked(next);
                    }}
                  />
                </TableCell>
                <TableCell className="text-critical-ink">{date(r.plannedOn)}</TableCell>
                <TableCell>
                  <JobLink woNo={r.woNo} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.seq}</TableCell>
                <TableCell>{r.machineCode}</TableCell>
                <TableCell>
                  <div data-whole="" className="max-w-44">
                    <StepLine step={r.step} title={stepSentence(r.step)} className="text-[11px]" />
                  </div>
                </TableCell>
                <TableCell>
                  <span
                    data-whole=""
                    className="block max-w-48 truncate"
                    title={r.customerName ?? undefined}
                  >
                    {text(r.customerName)}
                  </span>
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
          onChange={(e) => setDay(e.target.value || today)}
        />
      </Field>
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
        <Button
          disabled={busy || picked.size === 0 || !canCall("rescheduleArrears")}
          onClick={() => void submit()}
        >
          Move {picked.size} to {date(day)}
        </Button>
      </DialogFooter>
    </div>
  );
}
