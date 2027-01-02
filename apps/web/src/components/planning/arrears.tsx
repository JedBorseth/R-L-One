import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, Machine, MachineSchedule, ScheduledOperation } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { HistoryIcon } from "lucide-react";
import { useState } from "react";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { date, formatInteger } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { planArrearsQuery, productionKey, rescheduleArrearsAtom } from "@/rpc/production";
import { grouped, landsOn, resourceOf } from "./model";
import { useBulkPlanSaved } from "./plan-shifts";
import { useSeenSteps } from "./seen-steps";
import { StepTable } from "./step-table";

/** Every day there is, for a list that is not of some days: what it opened with is what was seen. */
const ANY_DAY = { from: "0000-01-01", to: "9999-12-31" };

type MachineDays = MachineSchedule["days"];

/** The day each step goes on when moved to `day`: its machine's next working day, if closed then. */
const landings = (days: MachineDays, machines: ReadonlyArray<Machine>) => {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const lines = new Map(
    [...grouped(days, (d) => d.machineCode)].map(([code, its]) => [
      code,
      new Map(its.map((d) => [d.day as string, d])),
    ]),
  );
  return (step: ScheduledOperation, day: string): string =>
    landsOn(lines.get(resourceOf(step.machineCode, byCode)) ?? new Map(), day) ?? day;
};

interface Plan {
  readonly today: string;
  /** Each machine's hours on the days ahead: which ones are closed. */
  readonly days: MachineDays;
  readonly machines: ReadonlyArray<Machine>;
}

/**
 * Overdue steps (OrderlineBOX's Reschedule Works Order Arrears, PCKt020c): operations still to do
 * that were planned before today. The button says how many; its dialog lists them and moves
 * the ones ticked to one day, each on its machine's working day, the jobs' later steps after.
 */
export function ArrearsButton({
  open,
  onOpenChange: setOpen,
  ...plan
}: Plan & {
  /** The dialog, open: the dashboard's "Overdue steps" opens Planning on it. */
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const result = useAtomValue(planArrearsQuery(plan.today as IsoDate));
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
          {open && <ArrearsForm {...plan} rows={rows} onDone={() => setOpen(false)} />}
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
}: Plan & {
  readonly rows: ReadonlyArray<ScheduledOperation>;
  readonly onDone: () => void;
}) {
  const save = useSave(rescheduleArrearsAtom, [productionKey]);
  const { canCall } = useAccess();
  const seen = useSeenSteps(ANY_DAY, rows);
  const picked = rows.filter((r) => seen.ticked(r));
  const saved = useBulkPlanSaved();
  const lands = landings(days, machines);
  const [chosen, setDay] = useState<string | null>(null);
  // Today, or the first day after it that one of these machines works.
  const day = chosen ?? rows.map((r) => lands(r, today)).sort()[0] ?? today;
  const moved = grouped(picked, (r) => lands(r, day));
  const [only] = moved.size === 1 ? [...moved.keys()] : [];
  const words = only !== undefined ? date(only) : `${date(day)} or after`;

  const submit = async () => {
    // Always the ones ticked by name: a step that falls behind meanwhile is not one of them.
    const [first, ...rest] = picked.map((r) => r.operationId);
    if (first === undefined) return;
    if (day < today) return save.refuse("Move them to today or later.");
    const done = await save.run({
      before: today as IsoDate,
      to: day as IsoDate,
      operationIds: [first, ...rest],
    });
    if (!done) return;
    const { moved, undo } = done.value;
    saved(
      `Moved ${formatInteger(moved.length)} operation${moved.length === 1 ? "" : "s"} to ${words}`,
      undo,
    );
    onDone();
  };

  return (
    <div className="grid gap-5">
      <DialogHead title="Reschedule overdue steps">
        Operations still to do that were planned before today. The ones ticked move to one day, on
        each machine's next working day when it is closed then; each job's later steps follow.
      </DialogHead>
      <div className="max-h-[50vh] overflow-y-auto">
        <StepTable
          name="Overdue steps"
          tickAll="Tick every operation"
          steps={rows}
          seen={seen}
          picked={picked}
        />
      </div>
      <InputField
        id="arrears-day"
        label="Move to"
        fieldClass="max-w-48"
        type="date"
        min={today}
        value={day}
        onValue={(value) => setDay(value || null)}
      />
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
      <Refusal message={save.error} />
      <DialogButtons
        onCancel={onDone}
        save={
          <>
            Move {picked.length} to {words}
          </>
        }
        disabled={save.busy || picked.length === 0 || !canCall("rescheduleArrears")}
        onSave={submit}
      />
    </div>
  );
}
