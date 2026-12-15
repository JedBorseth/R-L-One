import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type Machine, MachineCapability } from "@rl-one/domain";
import { frac, parseInches } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { LoadingRows, QueryView } from "@/components/query-view";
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
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { label } from "@/lib/format";
import {
  allMachinesAtom,
  costCentreCodesAtom,
  createMachineMutation,
  machineAtom,
  machinesKey,
  operationCodesAtom,
  updateMachineMutation,
} from "@/rpc/setup";

const NONE = "__none";
const OWN_LINE = "__own";

const whole = (what: string) =>
  Schema.Number.annotate({ message: `Enter ${what}` }).check(
    Schema.isInt({ message: "Use a whole number" }),
    Schema.isGreaterThanOrEqualTo(0, { message: "Can't be below 0" }),
  );
const atLeastZero = (what: string) =>
  Schema.Number.annotate({ message: `Enter ${what}` }).check(
    Schema.isGreaterThanOrEqualTo(0, { message: "Can't be below 0" }),
  );
const anyNumber = (what: string) => Schema.Number.annotate({ message: `Enter ${what}` });

/** Inches as typed ("34", "18 1/2") to whole sixteenths; blank is no limit (null). */
const toSixteenths = (value: string): number | null | undefined => {
  if (value.trim() === "") return null;
  const inches = parseInches(value);
  return Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : undefined;
};
const sheetLimit = Schema.String.check(
  Schema.makeFilter((v) =>
    toSixteenths(v) === undefined ? "Enter inches, e.g. 34 1/2, or leave blank" : undefined,
  ),
);
const inchesText = (sixteenths: number | null) =>
  sixteenths === null ? "" : frac(sixteenths / 16);

/** What the dialog checks before saving (the server checks again). */
const MachineForm = Schema.Struct({
  code: Schema.String.check(
    Schema.isPattern(/^[A-Z0-9]{1,6}$/, { message: "Use 1–6 letters or digits" }),
  ),
  description: Schema.String,
  operationCode: Schema.String,
  costCentreCode: Schema.String,
  operators: whole("the crew"),
  runSpeed: atLeastZero("the run speed"),
  setupMinutes: whole("the setup time"),
  labourRate: anyNumber("the labour rate"),
  variableRate: anyNumber("the variable overhead rate"),
  fixedRate: anyNumber("the fixed overhead rate"),
  minOrderQty: whole("the minimum order quantity"),
  minOrderPenalty: anyNumber("the minimum order charge"),
  boardWastePct: anyNumber("the board waste"),
  minSheetWidth: sheetLimit,
  maxSheetWidth: sheetLimit,
  minSheetLength: sheetLimit,
  maxSheetLength: sheetLimit,
  capabilities: Schema.Array(MachineCapability),
  planning: Schema.String,
  planningSeq: Schema.Number.annotate({ message: "Enter the board sequence" }).check(
    Schema.isInt({ message: "Use a whole number" }),
  ),
  active: Schema.Boolean,
});

interface MachineValues {
  code: string;
  description: string;
  operationCode: string;
  costCentreCode: string;
  operators: number | undefined;
  runSpeed: number | undefined;
  setupMinutes: number | undefined;
  labourRate: number | undefined;
  variableRate: number | undefined;
  fixedRate: number | undefined;
  minOrderQty: number | undefined;
  minOrderPenalty: number | undefined;
  boardWastePct: number | undefined;
  /** Sheet limits in inches as typed; blank = no limit. */
  minSheetWidth: string;
  maxSheetWidth: string;
  minSheetLength: string;
  maxSheetLength: string;
  capabilities: ReadonlyArray<MachineCapability>;
  /** OWN_LINE, NONE, or the code of the machine whose board line carries this one. */
  planning: string;
  planningSeq: number | undefined;
  active: boolean;
}

/** A new machine starts with the same values the database gives one. */
const newMachine: MachineValues = {
  code: "",
  description: "",
  operationCode: NONE,
  costCentreCode: NONE,
  operators: 1,
  runSpeed: 0,
  setupMinutes: 0,
  labourRate: 0,
  variableRate: 0,
  fixedRate: 0,
  minOrderQty: 0,
  minOrderPenalty: 0,
  boardWastePct: 0,
  minSheetWidth: "",
  maxSheetWidth: "",
  minSheetLength: "",
  maxSheetLength: "",
  capabilities: [],
  planning: NONE,
  planningSeq: 0,
  active: true,
};

const valuesOf = (m: Machine): MachineValues => ({
  code: m.code,
  description: m.description,
  operationCode: m.operationCode ?? NONE,
  costCentreCode: m.costCentreCode ?? NONE,
  operators: m.operators,
  runSpeed: m.runSpeed,
  setupMinutes: m.setupMinutes,
  // Rates are null for staff without costs.view; their fields are hidden and never sent.
  labourRate: m.labourRate ?? 0,
  variableRate: m.variableRate ?? 0,
  fixedRate: m.fixedRate ?? 0,
  minOrderQty: m.minOrderQty,
  minOrderPenalty: m.minOrderPenalty ?? 0,
  boardWastePct: m.boardWastePct,
  minSheetWidth: inchesText(m.minSheetWidth16ths),
  maxSheetWidth: inchesText(m.maxSheetWidth16ths),
  minSheetLength: inchesText(m.minSheetLength16ths),
  maxSheetLength: inchesText(m.maxSheetLength16ths),
  capabilities: [...m.capabilities],
  planning: m.isPlanningResource ? OWN_LINE : (m.planningResourceCode ?? NONE),
  planningSeq: m.planningSeq,
  active: m.active,
});

/** The rates and minimum charge, which only staff with `costs.view` see and send. */
const costsOf = (v: MachineValues) => ({
  labourRate: v.labourRate ?? 0,
  variableRate: v.variableRate ?? 0,
  fixedRate: v.fixedRate ?? 0,
  minOrderPenalty: v.minOrderPenalty ?? 0,
});

/**
 * Everything but the code, as `createMachine` and `updateMachine` take it. Without
 * `seeCosts` the rates are left out, so a change keeps them (a new machine gets 0).
 */
const settingsOf = (v: MachineValues, seeCosts: boolean) => ({
  ...(seeCosts ? costsOf(v) : {}),
  description: v.description.trim(),
  operationCode: v.operationCode === NONE ? null : v.operationCode,
  costCentreCode: v.costCentreCode === NONE ? null : v.costCentreCode,
  operators: v.operators ?? 0,
  runSpeed: v.runSpeed ?? 0,
  setupMinutes: v.setupMinutes ?? 0,
  minOrderQty: v.minOrderQty ?? 0,
  boardWastePct: v.boardWastePct ?? 0,
  minSheetWidth16ths: toSixteenths(v.minSheetWidth) ?? null,
  maxSheetWidth16ths: toSixteenths(v.maxSheetWidth) ?? null,
  minSheetLength16ths: toSixteenths(v.minSheetLength) ?? null,
  maxSheetLength16ths: toSixteenths(v.maxSheetLength) ?? null,
  capabilities: v.capabilities,
  isPlanningResource: v.planning === OWN_LINE,
  planningResourceCode: v.planning === OWN_LINE || v.planning === NONE ? null : v.planning,
  planningSeq: v.planningSeq ?? 0,
  active: v.active,
});

/** Which machine the dialog is for: a new one, or the code of one to change. */
export type MachineDialogTarget =
  | { readonly kind: "new" }
  | { readonly kind: "edit"; code: string };

/** Add a machine or change one: speeds, crew, hourly rates, capabilities and planning. */
export function MachineDialog({
  target,
  onOpenChange,
}: {
  readonly target: MachineDialogTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const close = () => onOpenChange(false);
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-2xl">
        {target?.kind === "new" && <MachineFormBody initial={newMachine} isNew onDone={close} />}
        {target?.kind === "edit" && <EditMachine code={target.code} onDone={close} />}
      </DialogContent>
    </Dialog>
  );
}

function EditMachine({ code, onDone }: { readonly code: string; readonly onDone: () => void }) {
  return (
    <QueryView
      atom={machineAtom(code)}
      loading={
        <div className="p-6">
          <DialogTitle className="mb-4">Machine {code}</DialogTitle>
          <LoadingRows rows={4} columns={3} />
        </div>
      }
    >
      {(machine) => <MachineFormBody initial={valuesOf(machine)} isNew={false} onDone={onDone} />}
    </QueryView>
  );
}

function MachineFormBody({
  initial,
  isNew,
  onDone,
}: {
  readonly initial: MachineValues;
  readonly isNew: boolean;
  readonly onDone: () => void;
}) {
  const create = useAtomSet(createMachineMutation, { mode: "promiseExit" });
  const update = useAtomSet(updateMachineMutation, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const operations = AsyncResult.getOrElse(useAtomValue(operationCodesAtom), () => []);
  const costCentres = AsyncResult.getOrElse(useAtomValue(costCentreCodesAtom), () => []);
  const machines = AsyncResult.getOrElse(useAtomValue(allMachinesAtom), () => []);
  const seeCosts = useAccess().can("costs.view");

  const form = useAppForm({
    defaultValues: initial,
    validators: { onChange: Schema.toStandardSchemaV1(MachineForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const payload = { code: value.code, ...settingsOf(value, seeCosts) };
      const exit = isNew
        ? await create({ payload, reactivityKeys: [machinesKey] })
        : await update({ payload, reactivityKeys: [machinesKey] });
      if (Exit.isSuccess(exit)) {
        toast.success(isNew ? `Machine ${value.code} added` : `Machine ${value.code} saved`);
        onDone();
      } else {
        setServerError(describeExit(exit));
      }
    },
  });

  const codeOptions = (codes: ReadonlyArray<{ code: string; description: string }>) => [
    { value: NONE, label: "None" },
    ...codes.map((c) => ({
      value: c.code,
      label: c.description ? `${c.code} · ${c.description}` : c.code,
    })),
  ];
  const planningOptions = [
    { value: OWN_LINE, label: "Its own line on the board" },
    { value: NONE, label: "Not on the board" },
    ...machines
      .filter(
        (m) => m.code !== initial.code && (m.isPlanningResource || m.code === initial.planning),
      )
      .map((m) => ({ value: m.code, label: `On ${m.code}'s line · ${m.description}` })),
  ];

  useDirtyDialog(useFormDirty(form));
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>{isNew ? "New machine" : `Machine ${initial.code}`}</DialogTitle>
        <DialogDescription>
          Speeds, crew and hourly rates, what the machine can do, and where it sits on the planning
          board.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-6 px-6 py-5">
        <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
          {isNew ? (
            <form.AppField name="code">
              {(f) => (
                <f.TextField
                  label="Code"
                  autoFocus
                  autoComplete="off"
                  transform={(v) => v.toUpperCase()}
                />
              )}
            </form.AppField>
          ) : (
            <div />
          )}
          <form.AppField name="description">
            {(f) => <f.TextField label="Description" autoComplete="off" />}
          </form.AppField>
          <form.AppField name="operationCode">
            {(f) => (
              <f.SelectField
                label="Operation"
                className="sm:col-span-2"
                options={codeOptions(operations)}
              />
            )}
          </form.AppField>
          <form.AppField name="costCentreCode">
            {(f) => (
              <f.SelectField
                label="Cost centre"
                className="sm:col-span-2"
                options={codeOptions(costCentres)}
              />
            )}
          </form.AppField>
        </div>

        <FieldSet>
          <FieldLegend>Speed and crew</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-3">
            <form.AppField name="runSpeed">
              {(f) => <f.NumberField label="Run speed (/h)" min={0} step="any" />}
            </form.AppField>
            <form.AppField name="setupMinutes">
              {(f) => <f.NumberField label="Setup (min)" min={0} step={1} />}
            </form.AppField>
            <form.AppField name="operators">
              {(f) => <f.NumberField label="Crew" min={0} step={1} />}
            </form.AppField>
          </div>
          <p className="text-muted-foreground text-xs">
            Working hours come from the working week and calendar
            {isNew ? (
              " (Setup → Calendar)."
            ) : (
              <>
                :{" "}
                <Link
                  to="/setup/calendar"
                  search={{ machine: initial.code }}
                  className="underline underline-offset-2"
                >
                  {initial.code}'s working week
                </Link>
                .
              </>
            )}
          </p>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Sheet sizes it takes</FieldLegend>
          <p className="text-muted-foreground -mt-1 text-xs">
            Inches; blank is no limit. Width runs along the deckle, length along the chop. Planning
            warns when a job's sheet is outside these and offers machines it fits.
          </p>
          <div className="grid gap-4 sm:grid-cols-4">
            <form.AppField name="minSheetWidth">
              {(f) => <f.TextField label="Width from" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="maxSheetWidth">
              {(f) => <f.TextField label="Width to" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="minSheetLength">
              {(f) => <f.TextField label="Length from" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="maxSheetLength">
              {(f) => <f.TextField label="Length to" autoComplete="off" />}
            </form.AppField>
          </div>
        </FieldSet>

        {seeCosts && (
          <FieldSet>
            <FieldLegend>Hourly rates</FieldLegend>
            <div className="grid gap-4 sm:grid-cols-3">
              <form.AppField name="labourRate">
                {(f) => <f.NumberField label="Labour" step="any" />}
              </form.AppField>
              <form.AppField name="variableRate">
                {(f) => <f.NumberField label="Variable overheads" step="any" />}
              </form.AppField>
              <form.AppField name="fixedRate">
                {(f) => <f.NumberField label="Fixed overheads" step="any" />}
              </form.AppField>
            </div>
          </FieldSet>
        )}

        <FieldSet>
          <FieldLegend>Minimums and waste</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-3">
            <form.AppField name="minOrderQty">
              {(f) => <f.NumberField label="Minimum order quantity" min={0} step={1} />}
            </form.AppField>
            {seeCosts && (
              <form.AppField name="minOrderPenalty">
                {(f) => <f.NumberField label="Minimum order charge" step="any" />}
              </form.AppField>
            )}
            <form.AppField name="boardWastePct">
              {(f) => <f.NumberField label="Board waste (%)" step="any" />}
            </form.AppField>
          </div>
        </FieldSet>

        <form.Field name="capabilities">
          {(field) => (
            <FieldSet>
              <FieldLegend>Capabilities</FieldLegend>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {MachineCapability.literals.map((capability) => {
                  const id = `capability-${capability}`;
                  const checked = field.state.value.includes(capability);
                  return (
                    <div key={capability} className="flex items-center gap-2">
                      <Checkbox
                        id={id}
                        checked={checked}
                        onCheckedChange={(next) =>
                          field.handleChange(
                            next === true
                              ? [...field.state.value, capability]
                              : field.state.value.filter((c) => c !== capability),
                          )
                        }
                      />
                      <Label htmlFor={id} className="font-normal">
                        {label(capability)}
                      </Label>
                    </div>
                  );
                })}
              </div>
              <p className="text-muted-foreground text-xs">
                A work centre that only does assembly, stripping or hand work is booked by crew
                size, without hours. Its labour is costed at the run speed (pieces an hour) and
                labour rate above, so set both.
              </p>
            </FieldSet>
          )}
        </form.Field>

        <FieldSet>
          <FieldLegend>Planning board</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
            <form.AppField name="planning">
              {(f) => <f.SelectField label="Planned on" options={planningOptions} />}
            </form.AppField>
            <form.AppField name="planningSeq">
              {(f) => <f.NumberField label="Board sequence" step={1} />}
            </form.AppField>
          </div>
        </FieldSet>

        <form.AppField name="active">{(f) => <f.CheckboxField label="Active" />}</form.AppField>

        {serverError && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {serverError}
          </div>
        )}
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>{isNew ? "Add machine" : "Save machine"}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
