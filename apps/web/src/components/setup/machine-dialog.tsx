import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { MAX_MACHINE_ALTERNATES, type Machine, MachineCapability } from "@rl-one/domain";
import { inchesText, parseInches } from "@rl-one/domain/quoting";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { LoadingRows, QueryView } from "@/components/query-view";
import { useSharedForm } from "@/components/shared-edit";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { label } from "@/lib/format";
import {
  allMachinesAtom,
  applyMachineStandardsMutation,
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

/** Inches as typed ("34", "18.5", "18 1/2") to whole sixteenths; blank is no limit (null). */
const toSixteenths = (value: string): number | null | undefined => {
  if (value.trim() === "") return null;
  const inches = parseInches(value);
  return Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : undefined;
};
const sheetLimit = Schema.String.check(
  Schema.makeFilter((v) =>
    toSixteenths(v) === undefined ? "Enter inches, e.g. 34.5, or leave blank" : undefined,
  ),
);
const limitText = (sixteenths: number | null) =>
  sixteenths === null ? "" : inchesText(sixteenths / 16);
/** A trim in inches as typed; blank is none (0). */
const trimLimit = Schema.String.check(
  Schema.makeFilter((v) => {
    if (v.trim() === "") return undefined;
    const inches = parseInches(v);
    return Number.isFinite(inches) && inches >= 0
      ? undefined
      : "Enter inches, e.g. 0.5, or leave blank";
  }),
);
const toTrim = (value: string) =>
  value.trim() === "" ? 0 : Math.max(0, Math.round(parseInches(value) * 16));
const trimText = (sixteenths: number) => (sixteenths === 0 ? "" : inchesText(sixteenths / 16));
/** A whole number or blank (no limit). */
const optionalWhole = Schema.String.check(
  Schema.makeFilter((v) =>
    v.trim() === "" || /^\d+$/.test(v.trim()) ? undefined : "Use a whole number, or leave blank",
  ),
);
const optionalNumber = Schema.String.check(
  Schema.makeFilter((v) =>
    v.trim() === "" || (Number.isFinite(Number(v)) && Number(v) >= 0)
      ? undefined
      : "Enter a number, or leave blank",
  ),
);
const blankOr = (value: string) => (value.trim() === "" ? null : Number(value));
const textOf = (value: number | null) => (value === null ? "" : String(value));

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
  minPanel: sheetLimit,
  maxPanel: sheetLimit,
  minChop: sheetLimit,
  maxChop: sheetLimit,
  deckleTrim: trimLimit,
  chopTrim: trimLimit,
  extraOperators: whole("the extra crew"),
  extraOperatorsWidth: sheetLimit,
  extraOperatorsLength: sheetLimit,
  dayStart: Schema.String.check(
    Schema.makeFilter((v) =>
      v === "" || /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v) ? undefined : "Enter a time",
    ),
  ),
  maxTools: optionalWhole,
  maxKnives: optionalWhole,
  maxReverseTools: optionalWhole,
  minBoardFt2: optionalNumber,
  maxOrderQty: optionalWhole,
  alternates: Schema.Array(
    Schema.Struct({
      machineCode: Schema.String.check(Schema.isNonEmpty({ message: "Pick a machine" })),
      minWidth: sheetLimit,
      maxWidth: sheetLimit,
    }),
  ),
  applyStandards: Schema.Boolean,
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
  minPanel: string;
  maxPanel: string;
  minChop: string;
  maxChop: string;
  deckleTrim: string;
  chopTrim: string;
  extraOperators: number | undefined;
  extraOperatorsWidth: string;
  extraOperatorsLength: string;
  /** "HH:MM", or blank. */
  dayStart: string;
  /** Whole numbers as typed; blank = no limit. */
  maxTools: string;
  maxKnives: string;
  maxReverseTools: string;
  minBoardFt2: string;
  maxOrderQty: string;
  /** Kept alternates (WIPm002a), in order; widths in inches as typed, blank = no limit. */
  alternates: ReadonlyArray<AlternateValues>;
  /** After saving, carry the standards to spec routes and open jobs (`applyMachineStandards`). */
  applyStandards: boolean;
  capabilities: ReadonlyArray<MachineCapability>;
  /** OWN_LINE, NONE, or the code of the machine whose board line carries this one. */
  planning: string;
  planningSeq: number | undefined;
  active: boolean;
}

interface AlternateValues {
  machineCode: string;
  minWidth: string;
  maxWidth: string;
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
  minPanel: "",
  maxPanel: "",
  minChop: "",
  maxChop: "",
  deckleTrim: "",
  chopTrim: "",
  extraOperators: 0,
  extraOperatorsWidth: "",
  extraOperatorsLength: "",
  dayStart: "",
  maxTools: "",
  maxKnives: "",
  maxReverseTools: "",
  minBoardFt2: "",
  maxOrderQty: "",
  alternates: [],
  applyStandards: false,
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
  minSheetWidth: limitText(m.minSheetWidth16ths),
  maxSheetWidth: limitText(m.maxSheetWidth16ths),
  minSheetLength: limitText(m.minSheetLength16ths),
  maxSheetLength: limitText(m.maxSheetLength16ths),
  minPanel: limitText(m.minPanel16ths),
  maxPanel: limitText(m.maxPanel16ths),
  minChop: limitText(m.minChop16ths),
  maxChop: limitText(m.maxChop16ths),
  deckleTrim: trimText(m.deckleTrim16ths),
  chopTrim: trimText(m.chopTrim16ths),
  extraOperators: m.extraOperators,
  extraOperatorsWidth: limitText(m.extraOperatorsWidth16ths),
  extraOperatorsLength: limitText(m.extraOperatorsLength16ths),
  dayStart: m.dayStart ?? "",
  maxTools: textOf(m.maxTools),
  maxKnives: textOf(m.maxKnives),
  maxReverseTools: textOf(m.maxReverseTools),
  minBoardFt2: textOf(m.minBoardFt2),
  maxOrderQty: textOf(m.maxOrderQty),
  alternates: m.alternates.map((a) => ({
    machineCode: a.machineCode,
    minWidth: limitText(a.minSheetWidth16ths),
    maxWidth: limitText(a.maxSheetWidth16ths),
  })),
  applyStandards: false,
  capabilities: [...m.capabilities],
  planning: m.isPlanningResource ? OWN_LINE : (m.planningResourceCode ?? NONE),
  planningSeq: m.planningSeq,
  active: m.active,
});

const formValuesOf = (machine: Machine | undefined): MachineValues =>
  machine === undefined ? newMachine : valuesOf(machine);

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
  minPanel16ths: toSixteenths(v.minPanel) ?? null,
  maxPanel16ths: toSixteenths(v.maxPanel) ?? null,
  minChop16ths: toSixteenths(v.minChop) ?? null,
  maxChop16ths: toSixteenths(v.maxChop) ?? null,
  deckleTrim16ths: toTrim(v.deckleTrim),
  chopTrim16ths: toTrim(v.chopTrim),
  extraOperators: v.extraOperators ?? 0,
  extraOperatorsWidth16ths: toSixteenths(v.extraOperatorsWidth) ?? null,
  extraOperatorsLength16ths: toSixteenths(v.extraOperatorsLength) ?? null,
  dayStart: v.dayStart === "" ? null : v.dayStart,
  maxTools: blankOr(v.maxTools),
  maxKnives: blankOr(v.maxKnives),
  maxReverseTools: blankOr(v.maxReverseTools),
  minBoardFt2: blankOr(v.minBoardFt2),
  maxOrderQty:
    v.maxOrderQty.trim() === "" || Number(v.maxOrderQty) <= 0 ? null : Number(v.maxOrderQty),
  alternates: v.alternates.map((a) => ({
    machineCode: a.machineCode,
    minSheetWidth16ths: toSixteenths(a.minWidth) ?? null,
    maxSheetWidth16ths: toSixteenths(a.maxWidth) ?? null,
  })),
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
        {target?.kind === "new" && <MachineFormBody onDone={close} />}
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
      {(machine) => <MachineFormBody machine={machine} onDone={onDone} />}
    </QueryView>
  );
}

function MachineFormBody({
  machine,
  onDone,
}: {
  /** The machine to change; omit to add one. */
  readonly machine?: Machine;
  readonly onDone: () => void;
}) {
  const create = useAtomSet(createMachineMutation, { mode: "promiseExit" });
  const update = useAtomSet(updateMachineMutation, { mode: "promiseExit" });
  const apply = useAtomSet(applyMachineStandardsMutation, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const operations = AsyncResult.getOrElse(useAtomValue(operationCodesAtom), () => []);
  const costCentres = AsyncResult.getOrElse(useAtomValue(costCentreCodesAtom), () => []);
  const machines = AsyncResult.getOrElse(useAtomValue(allMachinesAtom), () => []);
  const access = useAccess();
  const seeCosts = access.can("costs.view");
  const canRecost = access.canCall("previewSpecRecost");
  const navigate = useNavigate();

  const isNew = machine === undefined;
  const [opened] = useState(() => formValuesOf(machine));
  const form = useAppForm({
    defaultValues: opened,
    validators: { onChange: Schema.toStandardSchemaV1(MachineForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const exit: Exit.Exit<Machine, unknown> = isNew
        ? await create({
            payload: { code: value.code, ...settingsOf(value, seeCosts) },
            reactivityKeys: [machinesKey],
          })
        : await update({
            payload: {
              code: value.code,
              ...shared.changes((v) => settingsOf(v, seeCosts)),
            },
            reactivityKeys: [machinesKey],
          });
      if (Exit.isSuccess(exit)) {
        toast.success(isNew ? `Machine ${value.code} added` : `Machine ${value.code} saved`, {
          // Specs are costed from the quoting rates, so a save changes no item's cost: offer
          // to recost the items that run on it (OrderlineBOX's "recost spec process cost").
          ...(!isNew && canRecost
            ? {
                action: {
                  label: "Recost items",
                  onClick: () =>
                    void navigate({ to: "/specs/recost", search: { machine: value.code } }),
                },
              }
            : {}),
        });
        if (!isNew && value.applyStandards) {
          const applied = await apply({
            payload: { code: value.code },
            reactivityKeys: [machinesKey],
          });
          if (Exit.isSuccess(applied)) {
            const { specRouteOps, jobOperations } = applied.value;
            toast.success(`${value.code}'s standards carried over`, {
              description: `${specRouteOps} spec route step${specRouteOps === 1 ? "" : "s"} and ${jobOperations} job step${jobOperations === 1 ? "" : "s"} changed`,
            });
          } else {
            toast.error("Couldn't carry the standards over", {
              description: describeExit(applied) ?? undefined,
            });
          }
        }
        onDone();
      } else {
        shared.refused();
        setServerError(describeExit(exit));
      }
    },
  });
  const shared = useSharedForm(form, {
    record: machine,
    valuesOf: formValuesOf,
    names: { operators: "Crew", planning: "Planning board line" },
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
      .filter((m) => m.code !== opened.code && (m.isPlanningResource || m.code === opened.planning))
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
        <DialogTitle>{isNew ? "New machine" : `Machine ${opened.code}`}</DialogTitle>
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
            <form.AppField name="extraOperators">
              {(f) => <f.NumberField label="Extra operators" min={0} step={1} />}
            </form.AppField>
            <form.AppField name="extraOperatorsWidth">
              {(f) => (
                <f.TextField label="On sheets wider than" autoComplete="off" placeholder="inches" />
              )}
            </form.AppField>
            <form.AppField name="extraOperatorsLength">
              {(f) => (
                <f.TextField label="Or longer than" autoComplete="off" placeholder="inches" />
              )}
            </form.AppField>
            <form.AppField name="dayStart">
              {(f) => <f.TextField label="Day starts" type="time" />}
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
                  search={{ machine: opened.code }}
                  className="underline underline-offset-2"
                >
                  {opened.code}'s working week
                </Link>
                .
              </>
            )}
          </p>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Sheet sizes it takes</FieldLegend>
          <p className="text-muted-foreground -mt-1 text-xs">
            Inches; blank is no limit. Width runs across the corrugator, length along it. Planning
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
            <form.AppField name="minPanel">
              {(f) => <f.TextField label="Panel from" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="maxPanel">
              {(f) => <f.TextField label="Panel to" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="minChop">
              {(f) => <f.TextField label="Cut length from" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="maxChop">
              {(f) => <f.TextField label="Cut length to" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="deckleTrim">
              {(f) => <f.TextField label="Width trim" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="chopTrim">
              {(f) => <f.TextField label="Length trim" autoComplete="off" />}
            </form.AppField>
          </div>
          <p className="text-muted-foreground text-xs">
            Panels are a box's length and width panels; the cut length is the sheet length it cuts
            or feeds. Trims are what a machine that does not die-cut takes off the sheet: a job
            needs its blanks plus the trim on it, and its limits are checked against that sheet.
          </p>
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
            <p className="text-muted-foreground text-sm">
              Labour is for one operator, everything included. Once a rate is entered, quotes cost
              this machine at these rates, its operators, its set-up and its run speed.
            </p>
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
            <form.AppField name="minBoardFt2">
              {(f) => <f.TextField label="Least board per order (ft²)" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="maxOrderQty">
              {(f) => <f.TextField label="Largest order quantity" autoComplete="off" />}
            </form.AppField>
          </div>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Tooling</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-3">
            <form.AppField name="maxTools">
              {(f) => <f.TextField label="Most tools" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="maxKnives">
              {(f) => <f.TextField label="Most knives" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="maxReverseTools">
              {(f) => <f.TextField label="Most reverse tools" autoComplete="off" />}
            </form.AppField>
          </div>
          <p className="text-muted-foreground text-xs">
            Blank is no limit. A job needs a scoring tool for each cross score line, a reverse tool
            instead for each line its item marks as a reverse score, and a knife for each slit
            across the width (between its blanks, and both edges when the machine trims); its route
            warns when it needs more.
          </p>
        </FieldSet>

        <form.Field name="alternates">
          {(field) => {
            const rows = field.state.value;
            const set = (next: ReadonlyArray<AlternateValues>) => field.handleChange(next);
            const choices = machines.filter((m) => m.code !== opened.code);
            return (
              <FieldSet>
                <FieldLegend>Alternate machines</FieldLegend>
                <p className="text-muted-foreground -mt-1 text-xs">
                  Up to {MAX_MACHINE_ALTERNATES}, in order, for jobs whose sheet width is within the
                  range (inches; blank is no limit). They are offered first when a job does not fit
                  this machine, then the machines on its planning line or for its operation.
                </p>
                {rows.length > 0 && (
                  <ul className="grid gap-2" aria-label="Alternate machines">
                    {rows.map((row, i) => (
                      <li
                        key={i}
                        className="grid grid-cols-[1fr_7rem_7rem_auto] items-center gap-2"
                      >
                        <Select
                          value={row.machineCode}
                          onValueChange={(machineCode) =>
                            set(rows.map((r, j) => (j === i ? { ...r, machineCode } : r)))
                          }
                        >
                          <SelectTrigger
                            className="w-full"
                            aria-label={`Alternate ${i + 1} machine`}
                          >
                            <SelectValue placeholder="Machine" />
                          </SelectTrigger>
                          <SelectContent>
                            {choices.map((m) => (
                              <SelectItem key={m.code} value={m.code}>
                                {m.description ? `${m.code} · ${m.description}` : m.code}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Input
                          aria-label={`Alternate ${i + 1} width from`}
                          placeholder="Width from"
                          autoComplete="off"
                          value={row.minWidth}
                          onChange={(e) =>
                            set(
                              rows.map((r, j) =>
                                j === i ? { ...r, minWidth: e.target.value } : r,
                              ),
                            )
                          }
                        />
                        <Input
                          aria-label={`Alternate ${i + 1} width to`}
                          placeholder="Width to"
                          autoComplete="off"
                          value={row.maxWidth}
                          onChange={(e) =>
                            set(
                              rows.map((r, j) =>
                                j === i ? { ...r, maxWidth: e.target.value } : r,
                              ),
                            )
                          }
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove alternate ${i + 1}`}
                          onClick={() => set(rows.filter((_, j) => j !== i))}
                        >
                          <XIcon />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={rows.length >= MAX_MACHINE_ALTERNATES}
                    onClick={() => set([...rows, { machineCode: "", minWidth: "", maxWidth: "" }])}
                  >
                    <PlusIcon />
                    Add alternate
                  </Button>
                </div>
              </FieldSet>
            );
          }}
        </form.Field>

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
        {!isNew && (
          <form.AppField name="applyStandards">
            {(f) => (
              <f.CheckboxField
                label="Update spec routes and open jobs"
                description="Carries the setup, speed and crew to spec routes that can still change and to steps of open jobs not yet started."
              />
            )}
          </form.AppField>
        )}

        {shared.notice}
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
