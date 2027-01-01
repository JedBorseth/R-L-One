import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type JobOperation,
  type Machine,
  type OutworkItem,
  standardCrew,
  type WorksOrder,
} from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { useSharedEdit } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatInteger } from "@/lib/format";
import { operationCodesAtom } from "@/rpc/estimating";
import { outsideProcessesAtom } from "@/rpc/outwork";
import {
  addJobOperationAtom,
  deleteJobOperationAtom,
  machinesAtom,
  productionKey,
  reorderJobOperationsAtom,
  updateJobOperationAtom,
  worksOrderQuery,
} from "@/rpc/production";
import { jobFitOf, machineCheck, misfitSentence } from "./machine-fit";
import { describeFailure } from "./status";

/**
 * Changing a job's route: add an operation (ours or a supplier's), move one to another machine or
 * another place in the order, change its operation, setup, speed and crew, or remove one. The
 * server holds the rules (open job, no bookings on the step, nothing booked after an insert);
 * the screen only offers what those rules allow.
 */

/** The route can change while the job is open or running. */
export const isRouteEditable = (job: WorksOrder) =>
  job.status === "open" || job.status === "in_progress";

/**
 * Where a job's steps can be reordered from: after the last one whose work has begun (ticked
 * complete, booked, or sent to or back from its supplier), as the server has it. It also
 * refuses a step with a timer on it, which the job does not say.
 */
export const firstMovable = (
  ops: ReadonlyArray<JobOperation>,
  outwork: ReadonlyArray<OutworkItem>,
): number =>
  ops.findLastIndex(
    (op) =>
      !isOperationEditable(op) ||
      op.bookedQty > 0 ||
      op.scrappedQty > 0 ||
      outwork.some((item) => item.operationId === op.id && item.sentQty > 0),
  ) + 1;

/** `ids` with the one at `at` taken out and put back so it ends up at `to`. */
export const movedTo = (ids: ReadonlyArray<number>, at: number, to: number) => {
  const rest = ids.toSpliced(at, 1);
  return rest.toSpliced(to, 0, ids[at]!);
};

/**
 * A job's steps in route order, and changing that order. The new order shows straight away and
 * goes back if the server refuses it.
 */
export function useStepOrder(job: WorksOrder) {
  const reorder = useAtomSet(reorderJobOperationsAtom, { mode: "promiseExit" });
  const refresh = useAtomRefresh(worksOrderQuery(job.woNo));
  const inOrder = useMemo(() => sorted(job.operations), [job.operations]);
  const [asked, setAsked] = useState<{ from: string; to: ReadonlyArray<number> } | null>(null);
  const [saving, setSaving] = useState(false);
  const ids = inOrder.map((op) => op.id);
  // What was asked for, until the job comes back changed.
  const shown = asked?.from === ids.join() ? asked.to : ids;
  const ops = shown.flatMap((id) => inOrder.find((op) => op.id === id) ?? []);

  const move = async (at: number, to: number) => {
    const op = ops[at];
    const next = movedTo(shown, at, to);
    const [from, first] = [ids[0], next[0]];
    if (saving || !op || from === undefined || first === undefined || at === to) return;
    setAsked({ from: ids.join(), to: next });
    setSaving(true);
    const exit = await reorder({
      payload: { woNo: job.woNo, from: [from, ...ids.slice(1)], to: [first, ...next.slice(1)] },
      reactivityKeys: [productionKey],
    });
    setSaving(false);
    const place = op.outsideProcessCode ?? op.machineCode;
    if (Exit.isSuccess(exit)) {
      const planned = new Map(inOrder.map((o) => [o.id, o.plannedOn]));
      const notes = [
        exit.value.some((o) => o.plannedOn !== planned.get(o.id))
          ? "Planned days follow the new order."
          : "",
        job.jobSheetPrintedAt === null
          ? ""
          : "The printed job sheet has the old order: reprint it.",
      ].filter(Boolean);
      toast.success(`${place} is now step ${to + 1} of ${ops.length}`, {
        description: notes.join(" ") || `Job ${job.woNo}`,
      });
    } else {
      setAsked(null);
      // Someone else may have changed the route: show it as it is.
      refresh();
      toast.error(`Couldn't move ${place}`, { description: describeFailure(exit) });
    }
  };
  return { ops, move, saving };
}

/** A step with nothing booked and not ticked complete can change machine or be removed. */
export const isOperationEditable = (op: JobOperation) =>
  op.completedAt === null && op.bookingCount === 0;

const sorted = (ops: ReadonlyArray<JobOperation>) => [...ops].sort((a, b) => a.seq - b.seq);

/**
 * The sequence for a step inserted after `prev` (null: at the start) and before `next`.
 * Ten after the previous step when that is free, otherwise the midpoint.
 */
export const insertSeq = (prev: number | null, next: number | null): number | null => {
  const from = prev ?? 0;
  const step = from + 10;
  if (next === null || step < next) return step;
  const mid = Math.floor((from + next) / 2);
  return mid > from ? mid : null;
};

interface Position {
  readonly value: string;
  readonly label: string;
  readonly seq: number;
}

/** Who does a step: the supplier's work, or our machine. */
const placeOf = (op: JobOperation) => op.outsideProcess ?? op.outsideProcessCode ?? op.machineCode;

/**
 * Where a new step can go: after the last step that has started (bookings or complete), since
 * the server refuses an insert before a step with bookings.
 */
export const insertPositions = (job: WorksOrder): ReadonlyArray<Position> => {
  const ops = sorted(job.operations);
  let firstFree = 0;
  ops.forEach((op, i) => {
    if (op.bookingCount > 0 || op.completedAt !== null) firstFree = i + 1;
  });
  const positions: Array<Position> = [];
  for (let i = firstFree; i <= ops.length; i++) {
    const prev = ops[i - 1] ?? null;
    const next = ops[i] ?? null;
    const seq = insertSeq(prev?.seq ?? null, next?.seq ?? null);
    if (seq === null) continue;
    positions.push({
      value: String(seq),
      label:
        prev === null
          ? next === null
            ? "First step"
            : `Before ${next.seq} · ${placeOf(next)}`
          : `After ${prev.seq} · ${placeOf(prev)}`,
      seq,
    });
  }
  return positions;
};

const machineLabel = (m: Machine) => `${m.code} · ${m.description}`;

function useMachines(): { machines: ReadonlyArray<Machine>; loading: boolean; failed: boolean } {
  const result = useAtomValue(machinesAtom);
  const machines = useMemo(
    () =>
      AsyncResult.isSuccess(result)
        ? [...result.value].sort((a, b) => a.code.localeCompare(b.code))
        : [],
    [result],
  );
  return {
    machines,
    loading: AsyncResult.isInitial(result),
    failed: AsyncResult.isFailure(result),
  };
}

function ServerError({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );
}

/**
 * The machine tolerance check (OrderlineBOX's "Outside machine tolerances, use X?"): when the
 * job is outside the chosen machine's limits, says how and offers the machines it fits. Staff
 * can still go ahead with the machine they chose.
 */
function ToleranceCheck({
  job,
  machineCode,
  operationCode,
  machines,
  onPick,
}: {
  readonly job: WorksOrder;
  readonly machineCode: string;
  readonly operationCode: string | null;
  readonly machines: ReadonlyArray<Machine>;
  readonly onPick: (code: string) => void;
}) {
  const machine = machines.find((m) => m.code === machineCode);
  const fit = jobFitOf(job);
  const { misfits, fitsOn } = machineCheck(machine, operationCode, fit, machines);
  if (!machine || misfits.length === 0) return null;
  return (
    <div
      role="alert"
      className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3 py-2 text-sm"
    >
      <p className="flex items-start gap-2">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
        <span>
          Outside machine tolerances. {misfitSentence(machine.code, fit, misfits, machine)}{" "}
          {fitsOn.length > 0
            ? "Use another machine?"
            : "No other machine for this work takes it; you can still use it."}
        </span>
      </p>
      {fitsOn.length > 0 && (
        <div className="flex flex-wrap gap-2 pl-6">
          {fitsOn.map((m) => (
            <Button
              key={m.code}
              type="button"
              size="sm"
              variant="outline"
              className="h-7"
              onClick={() => onPick(m.code)}
            >
              Use {m.code}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

const required = (message: string) => Schema.String.check(Schema.isMinLength(1, { message }));

// ---------------------------------------------------------------------------------------
// Add a machine

/** The select's value for a step done on our own machine. */
const IN_HOUSE = "in-house";

const AddFormSchema = Schema.Struct({
  process: Schema.String,
  // Asked for a step of our own (the field's own check); a supplier's needs none.
  machineCode: Schema.String,
  seq: required("Choose where it goes"),
});

const chooseMachine = ({ value }: { readonly value: string }) =>
  value === "" ? "Choose a machine" : undefined;

export function AddOperationDialog({
  job,
  open,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        {open && <AddOperationForm job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AddOperationForm({
  job,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly onDone: () => void;
}) {
  const add = useAtomSet(addJobOperationAtom, { mode: "promiseExit" });
  const { machines, loading, failed } = useMachines();
  const [serverError, setServerError] = useState<string | null>(null);
  const processes = AsyncResult.getOrElse(useAtomValue(outsideProcessesAtom), () => []);
  const positions = useMemo(() => insertPositions(job), [job]);
  // A new step goes at the end of the route unless staff choose otherwise.
  const last = positions[positions.length - 1];

  const form = useAppForm({
    defaultValues: { process: IN_HOUSE, machineCode: "", seq: last?.value ?? "" },
    validators: { onChange: Schema.toStandardSchemaV1(AddFormSchema) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const exit = await add({
        payload: {
          woNo: job.woNo,
          seq: Number(value.seq),
          ...(value.process === IN_HOUSE
            ? { machineCode: value.machineCode }
            : { outsideProcessCode: value.process }),
        },
        reactivityKeys: [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        const machine = machines.find((m) => m.code === value.machineCode);
        const process = processes.find((p) => p.code === value.process);
        const added = process?.description ?? machine?.description ?? value.machineCode;
        toast.success(`Added ${added} to the route`, {
          description: `Job ${job.woNo}`,
        });
        onDone();
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });

  const canAdd = positions.length > 0 && machines.length > 0;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Add a step</DialogTitle>
        <DialogDescription>
          Job {job.woNo} · a step of ours takes the machine's standard setup, speed and crew.
        </DialogDescription>
      </DialogHeader>

      {positions.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          There is no free place on this route for another step.
        </p>
      ) : failed ? (
        <ServerError message="Couldn't load the machines. Reload to try again." />
      ) : (
        <div className="grid gap-4">
          <form.AppField name="process">
            {(f) => (
              <f.SelectField
                label="Done by"
                options={[
                  { value: IN_HOUSE, label: "Us, on a machine" },
                  ...processes.map((p) => ({
                    value: p.code,
                    label: `A supplier: ${p.description || p.code}`,
                  })),
                ]}
              />
            )}
          </form.AppField>
          <form.Subscribe selector={(s) => s.values.process === IN_HOUSE}>
            {(ours) =>
              ours ? (
                <form.AppField
                  name="machineCode"
                  validators={{ onChange: chooseMachine, onSubmit: chooseMachine }}
                >
                  {(f) => (
                    <f.SelectField
                      label="Machine"
                      placeholder={loading ? "Loading machines…" : "Choose a machine"}
                      options={machines.map((m) => ({ value: m.code, label: machineLabel(m) }))}
                    />
                  )}
                </form.AppField>
              ) : (
                <p className="text-muted-foreground text-sm">
                  It needs no machine of ours. Raise its purchase order from the job's outwork.
                </p>
              )
            }
          </form.Subscribe>
          <form.Subscribe selector={(s) => s.values}>
            {(values) =>
              values.process !== IN_HOUSE || values.machineCode === "" ? null : (
                <ToleranceCheck
                  job={job}
                  machineCode={values.machineCode}
                  operationCode={null}
                  machines={machines}
                  onPick={(code) => form.setFieldValue("machineCode", code)}
                />
              )
            }
          </form.Subscribe>
          <form.AppField name="seq">
            {(f) => (
              <f.SelectField
                label="Position"
                placeholder="Choose where it goes"
                options={positions.map((p) => ({ value: p.value, label: p.label }))}
              />
            )}
          </form.AppField>
        </div>
      )}

      <Refusal message={serverError} />

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        {canAdd && (
          <form.AppForm>
            <form.SubmitButton>Add to route</form.SubmitButton>
          </form.AppForm>
        )}
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------------------------------
// Change a step's machine

const ChangeFormSchema = Schema.Struct({ machineCode: required("Choose a machine") });

export function ChangeMachineDialog({
  job,
  operation,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  /** The step to move; null closes the dialog. */
  readonly operation: JobOperation | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={operation !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        {operation && (
          <ChangeMachineForm job={job} operation={operation} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChangeMachineForm({
  job,
  operation,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly operation: JobOperation;
  readonly onDone: () => void;
}) {
  const update = useAtomSet(updateJobOperationAtom, { mode: "promiseExit" });
  const { machines, loading, failed } = useMachines();
  const [serverError, setServerError] = useState<string | null>(null);
  // The machine it was being moved off; someone else may move it meanwhile.
  const [opened, setOpened] = useState(operation);
  const nowOn = operation.machineCode === opened.machineCode ? null : operation.machineCode;
  const others = machines.filter((m) => m.code !== operation.machineCode);
  const current = machines.find((m) => m.code === operation.machineCode);
  const { fitsOn: fitsHere } = machineCheck(
    current,
    operation.operationCode,
    jobFitOf(job),
    machines,
  );

  const form = useAppForm({
    defaultValues: { machineCode: "" },
    validators: { onChange: Schema.toStandardSchemaV1(ChangeFormSchema) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const exit = await update({
        payload: {
          operationId: operation.id,
          machineCode: value.machineCode,
          opened: { machineCode: opened.machineCode },
        },
        reactivityKeys: [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Step ${operation.seq} moved to ${value.machineCode}`, {
          description: `Job ${job.woNo}`,
        });
        onDone();
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Change machine</DialogTitle>
        <DialogDescription>
          Step {operation.seq} on job {job.woNo} runs on {operation.machineCode}. It takes the new
          machine's standard setup, speed and crew; a planned date moves to a day the new machine
          works.
        </DialogDescription>
      </DialogHeader>

      {failed ? (
        <ServerError message="Couldn't load the machines. Reload to try again." />
      ) : (
        <>
          <form.AppField name="machineCode">
            {(f) => (
              <f.SelectField
                label="New machine"
                placeholder={loading ? "Loading machines…" : "Choose a machine"}
                options={others.map((m) => ({ value: m.code, label: machineLabel(m) }))}
              />
            )}
          </form.AppField>
          <form.Subscribe selector={(s) => s.values.machineCode}>
            {(code) =>
              code === "" ? null : (
                <ToleranceCheck
                  job={job}
                  machineCode={code}
                  operationCode={operation.operationCode}
                  machines={others}
                  onPick={(next) => form.setFieldValue("machineCode", next)}
                />
              )
            }
          </form.Subscribe>
          <form.Subscribe selector={(s) => s.values.machineCode}>
            {(code) => <OtherWorkWarning from={current} to={others.find((m) => m.code === code)} />}
          </form.Subscribe>
          {fitsHere.length > 0 && (
            <p className="text-muted-foreground text-xs">
              The job is outside {operation.machineCode}'s limits; it fits{" "}
              {fitsHere.map((m) => m.code).join(", ")}.
            </p>
          )}
        </>
      )}

      {nowOn !== null && (
        <SomeoneMovedIt from={opened.machineCode} to={nowOn}>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpened(operation)}>
            Change it anyway
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            Leave it on {nowOn}
          </Button>
        </SomeoneMovedIt>
      )}

      <Refusal message={serverError} />

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        {others.length > 0 && nowOn === null && (
          <form.AppForm>
            <form.SubmitButton>Change machine</form.SubmitButton>
          </form.AppForm>
        )}
      </DialogFooter>
    </form>
  );
}

/**
 * The new machine does other work than the one the step is on (a slitter's step put on a
 * guillotine): allowed, as the planner may know better, but said, since Planning refuses it.
 */
function OtherWorkWarning({
  from,
  to,
}: {
  readonly from: Machine | undefined;
  readonly to: Machine | undefined;
}) {
  if (!from || !to) return null;
  const line = (m: Machine) => m.planningResourceCode ?? m.code;
  const sameWork =
    line(from) === line(to) ||
    (from.operationCode !== null && from.operationCode === to.operationCode) ||
    from.alternates.some((a) => a.machineCode === to.code);
  if (sameWork) return null;
  return (
    <p
      role="status"
      className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
      <span>
        {machineLabel(to)} does other work than {machineLabel(from)}. Check it can do this step: the
        step takes the new machine's work, setup and speed.
      </span>
    </p>
  );
}

// ---------------------------------------------------------------------------------------
// Change a step's operation, setup, speed and crew

/** The select's value for a step with no operation code. */
const NO_OPERATION = "__none";

const whole = (what: string) =>
  Schema.Number.annotate({ message: `Enter ${what}` }).check(
    Schema.isInt({ message: "Use a whole number" }),
    Schema.isGreaterThanOrEqualTo(0, { message: "Can't be below 0" }),
  );

const EditStepSchema = Schema.Struct({
  operationCode: Schema.String,
  setupMinutes: whole("the setup minutes"),
  runSpeed: Schema.Number.annotate({ message: "Enter the run speed" }).check(
    Schema.isGreaterThanOrEqualTo(0, { message: "Can't be below 0" }),
  ),
  operators: whole("the crew"),
});

interface EditStepValues {
  operationCode: string;
  setupMinutes: number | undefined;
  runSpeed: number | undefined;
  operators: number | undefined;
}

const stepValues = (step: JobOperation): EditStepValues => ({
  operationCode: step.operationCode ?? NO_OPERATION,
  setupMinutes: step.setupMinutes,
  runSpeed: step.runSpeed,
  operators: step.operators,
});

/** Someone moved the step to another machine while a form was open for the first one. */
function SomeoneMovedIt({
  from,
  to,
  children,
}: {
  readonly from: string;
  readonly to: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      role="alert"
      className="bg-warning-soft text-warning-ink grid gap-2.5 rounded-lg px-3 py-2.5 text-sm"
    >
      <p>
        Someone else moved this step from {from} to {to} while you had this open.
      </p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/**
 * A step's own operation code, setup, run speed and crew (OrderlineBOX's Maintain Works
 * Operation, PCKt001ejx). Planned days stay where they are; the hours follow the new figures.
 */
export function EditStepDialog({
  job,
  operation,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  /** The step to change; null closes the dialog. */
  readonly operation: JobOperation | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={operation !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        {operation && (
          <EditStepForm job={job} operation={operation} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Started again when the step turns out to be on another machine, with what was typed or not. */
function EditStepForm(props: {
  readonly job: WorksOrder;
  readonly operation: JobOperation;
  readonly onDone: () => void;
}) {
  const [typed, setTyped] = useState<{ readonly try: number; readonly values: TypedStep }>({
    try: 0,
    values: {},
  });
  return (
    <EditStepFields
      key={typed.try}
      {...props}
      typed={typed.values}
      onRestart={(values) => setTyped((last) => ({ try: last.try + 1, values }))}
    />
  );
}

type TypedStep = { readonly [K in keyof EditStepValues]?: EditStepValues[K] };

function EditStepFields({
  job,
  operation,
  typed,
  onRestart,
  onDone,
}: {
  readonly job: WorksOrder;
  /** The step as the job has it now. */
  readonly operation: JobOperation;
  /** Typed already, over the step's own figures. */
  readonly typed: TypedStep;
  /** Begins again on the machine the step is on now, with these typed over its figures. */
  readonly onRestart: (typed: TypedStep) => void;
  readonly onDone: () => void;
}) {
  const update = useAtomSet(updateJobOperationAtom, { mode: "promiseExit" });
  const { machines } = useMachines();
  const codes = AsyncResult.getOrElse(useAtomValue(operationCodesAtom), () => []);
  const [serverError, setServerError] = useState<string | null>(null);
  const machine = machines.find((m) => m.code === operation.machineCode);
  // A supplier's operation is set with "Send to a supplier": choosing one here would send the
  // step out. The step's own code stays in the list whatever it is.
  const operationOptions = [
    { value: NO_OPERATION, label: "None" },
    ...(operation.operationCode !== null && !codes.some((c) => c.code === operation.operationCode)
      ? [{ value: operation.operationCode, label: operation.operationCode }]
      : []),
    ...codes
      .filter(
        (c) =>
          c.code === operation.operationCode || (c.active && c.attributes.outsideProcess !== true),
      )
      .map((c) => ({
        value: c.code,
        label: c.description ? `${c.code} · ${c.description}` : c.code,
      })),
  ];

  const form = useAppForm({
    defaultValues: { ...stepValues(operation), ...typed },
    validators: { onChange: Schema.toStandardSchemaV1(EditStepSchema) },
    onSubmit: async () => {
      setServerError(null);
      // What was typed was for the machine the form opened on: the notice asks first.
      if (nowOn !== null) return;
      const { opened, ...changes } = shared.changes((v: EditStepValues) => ({
        operationCode: v.operationCode === NO_OPERATION ? null : v.operationCode,
        setupMinutes: Number(v.setupMinutes),
        runSpeed: Number(v.runSpeed),
        operators: Number(v.operators),
      }));
      if (Object.keys(changes).length === 0) return onDone();
      const operationChanged = "operationCode" in changes;
      const exit = await update({
        payload: {
          operationId: operation.id,
          ...changes,
          // Always the machine: a setup time belongs to the one it was typed for.
          opened: { ...opened, machineCode: shared.opened.machineCode },
        },
        reactivityKeys: [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Step ${operation.seq} updated`, {
          description:
            operationChanged && job.jobSheetPrintedAt !== null
              ? "The printed job sheet has the old operation: reprint it."
              : `Job ${job.woNo}`,
        });
        onDone();
      } else {
        setServerError(describeFailure(exit));
        shared.refused();
      }
    },
  });
  const values = useStore(form.store, (s) => s.values);
  const [machineOpened] = useState(operation.machineCode);
  const nowOn = operation.machineCode === machineOpened ? null : operation.machineCode;
  // Held on the step as it was while it is on another machine: that one's own setup and speed are
  // not a change someone made to these.
  const [record, setRecord] = useState(operation);
  if (nowOn === null && record !== operation) setRecord(operation);
  const shared = useSharedEdit({
    record,
    valuesOf: stepValues,
    values,
    onValues: (changed) => {
      for (const [name, value] of Object.entries(changed)) {
        form.setFieldValue(name as keyof EditStepValues, value as never);
      }
    },
    fields: {
      operationCode: { name: "Operation", show: (v) => (v === NO_OPERATION ? "none" : v) },
      setupMinutes: { name: "Setup", show: (v) => `${v ?? ""} min` },
      runSpeed: { name: "Run speed", show: (v) => `${v ?? ""}/h` },
      operators: { name: "Crew", show: (v) => String(v ?? "") },
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Edit step {operation.seq}</DialogTitle>
        <DialogDescription>
          {operation.machineCode} on job {job.woNo}. Planned days stay as they are; the hours on the
          plan follow the new figures.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        <form.AppField name="operationCode">
          {(f) => <f.SelectField label="Operation" options={operationOptions} />}
        </form.AppField>
        <div className="grid gap-4 sm:grid-cols-3">
          <form.AppField name="setupMinutes">
            {(f) => <f.NumberField label="Setup (min)" min={0} step={1} />}
          </form.AppField>
          <form.AppField name="runSpeed">
            {(f) => <f.NumberField label="Run speed (/h)" min={0} step="any" />}
          </form.AppField>
          <form.AppField name="operators">
            {(f) => <f.NumberField label="Crew" min={0} step={1} />}
          </form.AppField>
        </div>
        {machine && (
          <p className="text-muted-foreground text-xs">
            {machine.code}'s standard: {machine.setupMinutes} min setup ·{" "}
            {formatInteger(machine.runSpeed)}/h · {standardCrew(machine, jobFitOf(job).sheet)} crew.
          </p>
        )}
      </div>

      {nowOn !== null ? (
        <SomeoneMovedIt from={machineOpened} to={nowOn}>
          <Button type="button" size="sm" variant="outline" onClick={() => onRestart({})}>
            Start again from {nowOn}'s figures
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const base = stepValues(record);
              onRestart(
                Object.fromEntries(
                  Object.entries(values).filter(
                    ([name, value]) => value !== base[name as keyof EditStepValues],
                  ),
                ),
              );
            }}
          >
            Use what I typed on {nowOn}
          </Button>
        </SomeoneMovedIt>
      ) : (
        shared.notice
      )}
      <Refusal message={serverError} />

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        {nowOn === null && shared.notice === null && (
          <form.AppForm>
            <form.SubmitButton>Save step</form.SubmitButton>
          </form.AppForm>
        )}
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------------------------------
// Remove a step

export function RemoveOperationDialog({
  job,
  operation,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  /** The step to remove; null closes the dialog. */
  readonly operation: JobOperation | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const remove = useAtomSet(deleteJobOperationAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const close = (open: boolean) => {
    if (!open) setServerError(null);
    onOpenChange(open);
  };

  const onRemove = async () => {
    if (!operation) return;
    setBusy(true);
    setServerError(null);
    const exit = await remove({
      payload: { operationId: operation.id },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Removed ${operation.machineCode} from the route`, {
        description: `Job ${job.woNo}`,
      });
      close(false);
    } else {
      setServerError(describeFailure(exit));
    }
  };

  return (
    <Dialog open={operation !== null} onOpenChange={close}>
      <DialogContent className="sm:max-w-[440px]">
        {operation && (
          <div className="grid gap-5">
            <DialogHeader>
              <DialogTitle>Remove {operation.machineCode} from the route?</DialogTitle>
              <DialogDescription>
                Step {operation.seq} comes off job {job.woNo} and off the machine's schedule.
              </DialogDescription>
            </DialogHeader>
            <Refusal message={serverError} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="button" variant="destructive" onClick={onRemove} disabled={busy}>
                Remove step
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
