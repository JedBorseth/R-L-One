import { useAtomValue } from "@effect/atom-react";
import { type JobOperation, type Machine, standardCrew, type WorksOrder } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogFor, DialogHead } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { ChoiceBox, FormFrame, NumberBox } from "@/components/setup/form-parts";
import { useSharedEdit } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { operationCodesAtom } from "@/rpc/estimating";
import { outsideProcessesAtom } from "@/rpc/outwork";
import {
  addJobOperationAtom,
  deleteJobOperationAtom,
  machinesAtom,
  productionKey,
  updateJobOperationAtom,
} from "@/rpc/production";
import { FormDialog, type JobDialogProps } from "./job-dialog";
import { isOperationEditable, sorted } from "./job-rules";
import { jobFitOf, machineCheck, misfitSentence } from "./machine-fit";
import { describeFailure } from "./status";

/**
 * Changing a job's route: add an operation (ours or a supplier's), move one to another machine or
 * another place in the order, change its operation, setup, speed and crew, or remove one. The
 * server holds the rules (open job, no bookings on the step, nothing booked after an insert);
 * the screen only offers what those rules allow.
 */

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
  const firstFree = ops.findLastIndex((op) => !isOperationEditable(op)) + 1;
  const positions: Array<Position> = [];
  for (let i = firstFree; i <= ops.length; i++) {
    const [prev, next] = [ops[i - 1], ops[i]];
    const seq = insertSeq(prev?.seq ?? null, next?.seq ?? null);
    if (seq === null) continue;
    const label = prev
      ? `After ${prev.seq} · ${placeOf(prev)}`
      : next
        ? `Before ${next.seq} · ${placeOf(next)}`
        : "First step";
    positions.push({ value: String(seq), label, seq });
  }
  return positions;
};

const machineLabel = (m: Machine) => `${m.code} · ${m.description}`;

function useMachines() {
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

const MachinesFailed = () => (
  <div
    role="alert"
    className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
  >
    <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
    Couldn't load the machines. Reload to try again.
  </div>
);

interface StepDialogProps {
  readonly job: WorksOrder;
  /** The step it is about; null closes the dialog. */
  readonly operation: JobOperation | null;
  readonly onOpenChange: (open: boolean) => void;
}

interface StepFormProps {
  readonly job: WorksOrder;
  readonly operation: JobOperation;
  readonly onDone: () => void;
}

const StepDialog = ({
  job,
  operation,
  onOpenChange,
  form: Form,
}: StepDialogProps & { readonly form: (props: StepFormProps) => ReactNode }) => (
  <DialogFor on={operation} onClose={() => onOpenChange(false)} className="sm:max-w-[480px]">
    {(step) => <Form job={job} operation={step} onDone={() => onOpenChange(false)} />}
  </DialogFor>
);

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

export const AddOperationDialog = ({ job, ...dialog }: JobDialogProps) => (
  <FormDialog {...dialog} className="sm:max-w-[480px]">
    {(close) => <AddOperationForm job={job} onDone={close} />}
  </FormDialog>
);

function AddOperationForm({
  job,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly onDone: () => void;
}) {
  const save = useSave(addJobOperationAtom, [productionKey], describeFailure);
  const { machines, loading, failed } = useMachines();
  const processes = AsyncResult.getOrElse(useAtomValue(outsideProcessesAtom), () => []);
  const positions = useMemo(() => insertPositions(job), [job]);
  // A new step goes at the end of the route unless staff choose otherwise.
  const last = positions[positions.length - 1];

  const form = useAppForm({
    defaultValues: { process: IN_HOUSE, machineCode: "", seq: last?.value ?? "" },
    validators: { onChange: Schema.toStandardSchemaV1(AddFormSchema) },
    onSubmit: async ({ value }) => {
      const ours = value.process === IN_HOUSE;
      const saved = await save.run({
        woNo: job.woNo,
        seq: Number(value.seq),
        ...(ours ? { machineCode: value.machineCode } : { outsideProcessCode: value.process }),
      });
      if (!saved) return;
      const machine = machines.find((m) => m.code === value.machineCode);
      const process = processes.find((p) => p.code === value.process);
      const added = process?.description ?? machine?.description ?? value.machineCode;
      toast.success(`Added ${added} to the route`, { description: `Job ${job.woNo}` });
      onDone();
    },
  });

  return (
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead title="Add a step">
          Job {job.woNo} · a step of ours takes the machine's standard setup, speed and crew.
        </DialogHead>
      }
      error={save.error}
      onCancel={onDone}
      save={positions.length > 0 && machines.length > 0 ? "Add to route" : undefined}
    >
      {positions.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          There is no free place on this route for another step.
        </p>
      ) : failed ? (
        <MachinesFailed />
      ) : (
        <div className="grid gap-4">
          <ChoiceBox
            of={form}
            name="process"
            label="Done by"
            options={[
              { value: IN_HOUSE, label: "Us, on a machine" },
              ...processes.map((p) => ({
                value: p.code,
                label: `A supplier: ${p.description || p.code}`,
              })),
            ]}
          />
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
          <ChoiceBox
            of={form}
            name="seq"
            label="Position"
            placeholder="Choose where it goes"
            options={positions}
          />
        </div>
      )}
    </FormFrame>
  );
}

// ---------------------------------------------------------------------------------------
// Change a step's machine

const ChangeFormSchema = Schema.Struct({ machineCode: required("Choose a machine") });

export const ChangeMachineDialog = (props: StepDialogProps) => (
  <StepDialog {...props} form={ChangeMachineForm} />
);

function ChangeMachineForm({ job, operation, onDone }: StepFormProps) {
  const save = useSave(updateJobOperationAtom, [productionKey], describeFailure);
  const { machines, loading, failed } = useMachines();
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
      const saved = await save.run({
        operationId: operation.id,
        machineCode: value.machineCode,
        opened: { machineCode: opened.machineCode },
      });
      if (!saved) return;
      toast.success(`Step ${operation.seq} moved to ${value.machineCode}`, {
        description: `Job ${job.woNo}`,
      });
      onDone();
    },
  });

  return (
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead title="Change machine">
          Step {operation.seq} on job {job.woNo} runs on {operation.machineCode}. It takes the new
          machine's standard setup, speed and crew; a planned date moves to a day the new machine
          works.
        </DialogHead>
      }
      error={save.error}
      onCancel={onDone}
      save={others.length > 0 && nowOn === null ? "Change machine" : undefined}
    >
      {failed ? (
        <MachinesFailed />
      ) : (
        <>
          <ChoiceBox
            of={form}
            name="machineCode"
            label="New machine"
            placeholder={loading ? "Loading machines…" : "Choose a machine"}
            options={others.map((m) => ({ value: m.code, label: machineLabel(m) }))}
          />
          <form.Subscribe selector={(s) => s.values.machineCode}>
            {(code) =>
              code !== "" && (
                <>
                  <ToleranceCheck
                    job={job}
                    machineCode={code}
                    operationCode={operation.operationCode}
                    machines={others}
                    onPick={(next) => form.setFieldValue("machineCode", next)}
                  />
                  <OtherWorkWarning from={current} to={others.find((m) => m.code === code)} />
                </>
              )
            }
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
          <Button size="sm" variant="outline" onClick={() => setOpened(operation)}>
            Change it anyway
          </Button>
          <Button size="sm" variant="outline" onClick={onDone}>
            Leave it on {nowOn}
          </Button>
        </SomeoneMovedIt>
      )}
    </FormFrame>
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

type Figure = "setupMinutes" | "runSpeed" | "operators";
type EditStepValues = { operationCode: string } & Record<Figure, number | undefined>;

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
export const EditStepDialog = (props: StepDialogProps) => (
  <StepDialog {...props} form={EditStepForm} />
);

/** Started again when the step turns out to be on another machine, with what was typed or not. */
function EditStepForm(props: StepFormProps) {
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

type TypedStep = Partial<EditStepValues>;

function EditStepFields({
  job,
  operation,
  typed,
  onRestart,
  onDone,
}: StepFormProps & {
  /** Typed already, over the step's own figures. */
  readonly typed: TypedStep;
  /** Begins again on the machine the step is on now, with these typed over its figures. */
  readonly onRestart: (typed: TypedStep) => void;
}) {
  const save = useSave(updateJobOperationAtom, [productionKey], describeFailure);
  const { machines } = useMachines();
  const codes = AsyncResult.getOrElse(useAtomValue(operationCodesAtom), () => []);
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
      save.refuse(null);
      // What was typed was for the machine the form opened on: the notice asks first.
      if (nowOn !== null) return;
      const { opened, ...changes } = shared.changes((v: EditStepValues) => ({
        operationCode: v.operationCode === NO_OPERATION ? null : v.operationCode,
        setupMinutes: Number(v.setupMinutes),
        runSpeed: Number(v.runSpeed),
        operators: Number(v.operators),
      }));
      if (Object.keys(changes).length === 0) return onDone();
      const saved = await save.run({
        operationId: operation.id,
        ...changes,
        // Always the machine: a setup time belongs to the one it was typed for.
        opened: { ...opened, machineCode: shared.opened.machineCode },
      });
      if (!saved) return shared.refused();
      toast.success(`Step ${operation.seq} updated`, {
        description:
          "operationCode" in changes && job.jobSheetPrintedAt !== null
            ? "The printed job sheet has the old operation: reprint it."
            : `Job ${job.woNo}`,
      });
      onDone();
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
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead title={<>Edit step {operation.seq}</>}>
          {operation.machineCode} on job {job.woNo}. Planned days stay as they are; the hours on the
          plan follow the new figures.
        </DialogHead>
      }
      error={save.error}
      onCancel={onDone}
      save={nowOn === null && shared.notice === null ? "Save step" : undefined}
    >
      <div className="grid gap-4">
        <ChoiceBox of={form} name="operationCode" label="Operation" options={operationOptions} />
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberBox of={form} name="setupMinutes" label="Setup (min)" min={0} step={1} />
          <NumberBox of={form} name="runSpeed" label="Run speed (/h)" min={0} step="any" />
          <NumberBox of={form} name="operators" label="Crew" min={0} step={1} />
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
          <Button size="sm" variant="outline" onClick={() => onRestart({})}>
            Start again from {nowOn}'s figures
          </Button>
          <Button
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
    </FormFrame>
  );
}

// ---------------------------------------------------------------------------------------
// Remove a step

export function RemoveOperationDialog({ job, operation, onOpenChange }: StepDialogProps) {
  const remove = useSave(deleteJobOperationAtom, [productionKey], describeFailure);
  const close = () => {
    remove.refuse(null);
    onOpenChange(false);
  };
  const onRemove = async ({ id, machineCode }: JobOperation) => {
    if (!(await remove.run({ operationId: id }))) return;
    toast.success(`Removed ${machineCode} from the route`, { description: `Job ${job.woNo}` });
    close();
  };
  return (
    <DialogFor on={operation} onClose={close} className="sm:max-w-[440px]">
      {(step) => (
        <div className="grid gap-5">
          <DialogHead title={<>Remove {step.machineCode} from the route?</>}>
            Step {step.seq} comes off job {job.woNo} and off the machine's schedule.
          </DialogHead>
          <Refusal message={remove.error} />
          <DialogButtons
            onCancel={close}
            save="Remove step"
            destructive
            disabled={remove.busy}
            onSave={() => onRemove(step)}
          />
        </div>
      )}
    </DialogFor>
  );
}
