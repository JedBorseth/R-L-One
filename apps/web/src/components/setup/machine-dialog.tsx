import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CreateMachineInput,
  MAX_MACHINE_ALTERNATES,
  type Machine,
  MachineCapability,
} from "@rl-one/domain";
import { inchesText, parseInches } from "@rl-one/domain/quoting";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";
import { PlusIcon, XIcon } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { LoadingRows, QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { useSharedForm } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { label } from "@/lib/format";
import { useSave } from "@/lib/use-save";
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

const typed = (isRight: (typed: string) => boolean, message: string) =>
  Schema.String.check(Schema.makeFilter((v) => (isRight(v.trim()) ? undefined : message)));

/** Inches as typed ("34", "18.5", "18 1/2") to whole sixteenths; blank is no limit (null). */
const toSixteenths = (value: string) =>
  value.trim() === "" ? null : Math.round(parseInches(value) * 16);
const sheetLimit = typed((v) => {
  const inches = parseInches(v);
  return v === "" || (Number.isFinite(inches) && inches > 0);
}, "Enter inches, e.g. 34.5, or leave blank");
const limitText = (sixteenths: number | null) =>
  sixteenths === null ? "" : inchesText(sixteenths / 16);

/**
 * One box of the form: what is checked before saving (the server checks again), what a new machine
 * has (the same as the database gives one), and how it is read from a machine and sent back.
 */
interface Box<V, K> {
  readonly check: Schema.Codec<unknown, unknown>;
  readonly blank: V;
  readonly read: (kept: K, machine: Machine) => V;
  /** Left out of a box that isn't a field of the machine. */
  readonly send?: (value: V) => K;
  /** Its field is named for the sixteenths it is kept in. */
  readonly sixteenths?: true;
}
const box = <V, K>(box: Box<V, K>) => box;

const number = (what: string, start = 0, ...checks: ReadonlyArray<SchemaAST.Check<number>>) =>
  box<number | undefined, number | null>({
    check: checks.reduce<Schema.Codec<number>>(
      (schema, check) => schema.check(check),
      Schema.Number.annotate({ message: `Enter ${what}` }),
    ),
    blank: start,
    // Rates are null for staff without costs.view; their fields are hidden and never sent.
    read: (kept) => kept ?? 0,
    send: (value) => value ?? 0,
  });
const isWhole = Schema.isInt({ message: "Use a whole number" });
const isNotBelow0 = Schema.isGreaterThanOrEqualTo(0, { message: "Can't be below 0" });
const whole = (what: string, start = 0) => number(what, start, isWhole, isNotBelow0);

/** In inches as typed; blank is no limit. */
const limit = box<string, number | null>({
  check: sheetLimit,
  blank: "",
  read: limitText,
  send: toSixteenths,
  sixteenths: true,
});
/** A trim in inches as typed; blank is none (0). */
const trim = box<string, number>({
  check: typed((v) => {
    const inches = parseInches(v);
    return v === "" || (Number.isFinite(inches) && inches >= 0);
  }, "Enter inches, e.g. 0.5, or leave blank"),
  blank: "",
  read: (kept) => (kept === 0 ? "" : limitText(kept)),
  send: (value) => toSixteenths(value) ?? 0,
  sixteenths: true,
});
/** A whole number as typed; blank is no limit, as 0 is for some. */
const count = box<string, number | null>({
  check: typed((v) => /^\d*$/.test(v), "Use a whole number, or leave blank"),
  blank: "",
  read: (kept) => (kept === null ? "" : String(kept)),
  send: (value) => (value.trim() === "" ? null : Number(value)),
});
const code = box<string, string | null>({
  check: Schema.String,
  blank: NONE,
  read: (kept) => kept ?? NONE,
  send: (value) => (value === NONE ? null : value),
});

const boxes = {
  code: box<string, string>({
    check: Schema.String.check(
      Schema.isPattern(/^[A-Z0-9]{1,6}$/, { message: "Use 1–6 letters or digits" }),
    ),
    blank: "",
    read: (kept) => kept,
  }),
  description: box<string, string>({
    check: Schema.String,
    blank: "",
    read: (kept) => kept,
    send: (value) => value.trim(),
  }),
  operationCode: code,
  costCentreCode: code,
  operators: whole("the crew", 1),
  runSpeed: number("the run speed", 0, isNotBelow0),
  setupMinutes: whole("the setup time"),
  labourRate: number("the labour rate"),
  variableRate: number("the variable overhead rate"),
  fixedRate: number("the fixed overhead rate"),
  minOrderQty: whole("the minimum order quantity"),
  minOrderPenalty: number("the minimum order charge"),
  boardWastePct: number("the board waste"),
  minSheetWidth: limit,
  maxSheetWidth: limit,
  minSheetLength: limit,
  maxSheetLength: limit,
  minPanel: limit,
  maxPanel: limit,
  minChop: limit,
  maxChop: limit,
  deckleTrim: trim,
  chopTrim: trim,
  extraOperators: whole("the extra crew"),
  extraOperatorsWidth: limit,
  extraOperatorsLength: limit,
  dayStart: box<string, string | null>({
    check: typed((v) => /^(([01][0-9]|2[0-3]):[0-5][0-9])?$/.test(v), "Enter a time"),
    blank: "",
    read: (kept) => kept ?? "",
    send: (value) => value || null,
  }),
  maxTools: count,
  maxKnives: count,
  maxReverseTools: count,
  minBoardFt2: {
    ...count,
    check: typed((v) => Number(v) >= 0 && Number(v) < Infinity, "Enter a number, or leave blank"),
  },
  maxOrderQty: { ...count, send: (value: string) => Number(value) || null },
  /** Kept alternates (WIPm002a), in order. */
  alternates: box<ReadonlyArray<AlternateValues>, Machine["alternates"]>({
    check: Schema.Array(
      Schema.Struct({
        machineCode: Schema.String.check(Schema.isNonEmpty({ message: "Pick a machine" })),
        minWidth: sheetLimit,
        maxWidth: sheetLimit,
      }),
    ),
    blank: [],
    read: (kept) =>
      kept.map((a) => ({
        machineCode: a.machineCode,
        minWidth: limitText(a.minSheetWidth16ths),
        maxWidth: limitText(a.maxSheetWidth16ths),
      })),
    send: (value) =>
      value.map((a) => ({
        machineCode: a.machineCode,
        minSheetWidth16ths: toSixteenths(a.minWidth),
        maxSheetWidth16ths: toSixteenths(a.maxWidth),
      })),
  }),
  /** After saving, carry the standards to spec routes and open jobs (`applyMachineStandards`). */
  applyStandards: box<boolean, unknown>({
    check: Schema.Boolean,
    blank: false,
    read: () => false,
  }),
  capabilities: box<ReadonlyArray<MachineCapability>, ReadonlyArray<MachineCapability>>({
    check: Schema.Array(MachineCapability),
    blank: [],
    read: (kept) => [...kept],
    send: (value) => value,
  }),
  /** OWN_LINE, NONE, or the code of the machine whose board line carries this one. */
  planning: box<string, unknown>({
    check: Schema.String,
    blank: NONE,
    read: (_, m) => (m.isPlanningResource ? OWN_LINE : (m.planningResourceCode ?? NONE)),
  }),
  planningSeq: number("the board sequence", 0, isWhole),
  active: box<boolean, boolean>({
    check: Schema.Boolean,
    blank: true,
    read: (kept) => kept,
    send: (value) => value,
  }),
};

interface AlternateValues {
  readonly machineCode: string;
  readonly minWidth: string;
  readonly maxWidth: string;
}
type Boxes = typeof boxes;
type MachineValues = { [Name in keyof Boxes]: Boxes[Name]["blank"] };
type NameOf<V> = {
  [Name in keyof Boxes]: [Boxes[Name]["blank"], V] extends [V, Boxes[Name]["blank"]] ? Name : never;
}[keyof Boxes];

const each = (read: (box: Box<unknown, unknown>, name: string) => unknown) =>
  Object.fromEntries(
    Object.entries(boxes).map(([name, box]) => [name, read(box as Box<unknown, unknown>, name)]),
  );

const MachineForm = Schema.Struct(
  each((box) => box.check) as { [Name in keyof Boxes]: Schema.Codec<MachineValues[Name]> },
);

const keptAs = (name: string, box: Box<unknown, unknown>) =>
  box.sixteenths ? `${name}16ths` : name;

const formValuesOf = (machine: Machine | undefined) =>
  each((box, name) =>
    machine === undefined
      ? box.blank
      : box.read(machine[keptAs(name, box) as keyof Machine], machine),
  ) as MachineValues;

/** The rates and minimum charge, which only staff with `costs.view` see and send. */
const costs = ["labourRate", "variableRate", "fixedRate", "minOrderPenalty"];

/**
 * Everything but the code, as `createMachine` and `updateMachine` take it. Without
 * `seeCosts` the rates are left out, so a change keeps them (a new machine gets 0).
 */
const settingsOf = (values: MachineValues, seeCosts: boolean) =>
  ({
    ...Object.fromEntries(
      Object.entries(boxes as Record<string, Box<unknown, unknown>>).flatMap(([name, box]) =>
        box.send && (seeCosts || !costs.includes(name))
          ? [[keptAs(name, box), box.send(values[name as keyof MachineValues])]]
          : [],
      ),
    ),
    isPlanningResource: values.planning === OWN_LINE,
    planningResourceCode: [OWN_LINE, NONE].includes(values.planning) ? null : values.planning,
  }) as Omit<CreateMachineInput, "code">;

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
  readonly machine?: Machine;
  readonly onDone: () => void;
}) {
  const create = useSave(createMachineMutation, [machinesKey]);
  const update = useSave(updateMachineMutation, [machinesKey]);
  const apply = useAtomSet(applyMachineStandardsMutation, { mode: "promiseExit" });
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
      const { code } = value;
      const saved = await (isNew
        ? create.run({ code, ...settingsOf(value, seeCosts) })
        : update.run({ code, ...shared.changes((v) => settingsOf(v, seeCosts)) }));
      if (!saved) return shared.refused();
      toast.success(isNew ? `Machine ${code} added` : `Machine ${code} saved`, {
        // Specs are costed from the quoting rates, so a save changes no item's cost: offer
        // to recost the items that run on it (OrderlineBOX's "recost spec process cost").
        ...(!isNew && canRecost
          ? {
              action: {
                label: "Recost items",
                onClick: () => void navigate({ to: "/specs/recost", search: { machine: code } }),
              },
            }
          : {}),
      });
      if (!isNew && value.applyStandards) {
        const applied = await apply({ payload: { code }, reactivityKeys: [machinesKey] });
        if (Exit.isSuccess(applied)) {
          const { specRouteOps, jobOperations } = applied.value;
          toast.success(`${code}'s standards carried over`, {
            description: `${specRouteOps} spec route step${specRouteOps === 1 ? "" : "s"} and ${jobOperations} job step${jobOperations === 1 ? "" : "s"} changed`,
          });
        } else {
          toast.error("Couldn't carry the standards over", {
            description: describeExit(applied) ?? undefined,
          });
        }
      }
      onDone();
    },
  });
  const shared = useSharedForm(form, {
    record: machine,
    valuesOf: formValuesOf,
    names: { operators: "Crew", planning: "Planning board line" },
  });

  const nameOf = (c: { code: string; description: string }) =>
    c.description ? `${c.code} · ${c.description}` : c.code;
  const codeOptions = (codes: ReadonlyArray<{ code: string; description: string }>) => [
    { value: NONE, label: "None" },
    ...codes.map((c) => ({ value: c.code, label: nameOf(c) })),
  ];
  const planningOptions = [
    { value: OWN_LINE, label: "Its own line on the board" },
    { value: NONE, label: "Not on the board" },
    ...machines
      .filter((m) => m.code !== opened.code && (m.isPlanningResource || m.code === opened.planning))
      .map((m) => ({ value: m.code, label: `On ${m.code}'s line · ${m.description}` })),
  ];

  const texts = (
    input: Omit<ComponentProps<typeof Input>, "className">,
    ...named: ReadonlyArray<[name: NameOf<string>, label: string]>
  ) =>
    named.map(([name, label]) => (
      <form.AppField key={name} name={name}>
        {(f) => <f.TextField label={label} {...input} />}
      </form.AppField>
    ));
  const numbers = (
    input: Pick<ComponentProps<typeof Input>, "min" | "step">,
    ...named: ReadonlyArray<[name: NameOf<number | undefined>, label: string]>
  ) =>
    named.map(([name, label]) => (
      <form.AppField key={name} name={name}>
        {(f) => <f.NumberField label={label} {...input} />}
      </form.AppField>
    ));

  useDirtyDialog(useFormDirty(form));
  return (
    <form noValidate onSubmit={submits(() => form.handleSubmit())}>
      <DialogHead framed title={isNew ? "New machine" : `Machine ${opened.code}`}>
        Speeds, crew and hourly rates, what the machine can do, and where it sits on the planning
        board.
      </DialogHead>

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
          {texts({ autoComplete: "off" }, ["description", "Description"])}
          {(
            [
              ["operationCode", "Operation", operations],
              ["costCentreCode", "Cost centre", costCentres],
            ] as const
          ).map(([name, label, codes]) => (
            <form.AppField key={name} name={name}>
              {(f) => (
                <f.SelectField
                  label={label}
                  className="sm:col-span-2"
                  options={codeOptions(codes)}
                />
              )}
            </form.AppField>
          ))}
        </div>

        <FieldSet>
          <FieldLegend>Speed and crew</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-3">
            {numbers({ min: 0, step: "any" }, ["runSpeed", "Run speed (/h)"])}
            {numbers(
              { min: 0, step: 1 },
              ["setupMinutes", "Setup (min)"],
              ["operators", "Crew"],
              ["extraOperators", "Extra operators"],
            )}
            {texts(
              { reads: "size", placeholder: "inches" },
              ["extraOperatorsWidth", "On sheets wider than"],
              ["extraOperatorsLength", "Or longer than"],
            )}
            {texts({ type: "time" }, ["dayStart", "Day starts"])}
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
            {texts(
              { reads: "size" },
              ["minSheetWidth", "Width from"],
              ["maxSheetWidth", "Width to"],
              ["minSheetLength", "Length from"],
              ["maxSheetLength", "Length to"],
              ["minPanel", "Panel from"],
              ["maxPanel", "Panel to"],
              ["minChop", "Cut length from"],
              ["maxChop", "Cut length to"],
              ["deckleTrim", "Width trim"],
              ["chopTrim", "Length trim"],
            )}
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
              {numbers(
                { step: "any" },
                ["labourRate", "Labour"],
                ["variableRate", "Variable overheads"],
                ["fixedRate", "Fixed overheads"],
              )}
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
            {numbers({ min: 0, step: 1 }, ["minOrderQty", "Minimum order quantity"])}
            {seeCosts && numbers({ step: "any" }, ["minOrderPenalty", "Minimum order charge"])}
            {numbers({ step: "any" }, ["boardWastePct", "Board waste (%)"])}
            {texts(
              { inputMode: "decimal" },
              ["minBoardFt2", "Least board per order (ft²)"],
              ["maxOrderQty", "Largest order quantity"],
            )}
          </div>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Tooling</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-3">
            {texts(
              { inputMode: "decimal" },
              ["maxTools", "Most tools"],
              ["maxKnives", "Most knives"],
              ["maxReverseTools", "Most reverse tools"],
            )}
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
                        <Choice
                          value={row.machineCode}
                          onChange={(machineCode) => set(rows.with(i, { ...row, machineCode }))}
                          options={choices.map((m) => [m.code, nameOf(m)])}
                          placeholder="Machine"
                          className="w-full"
                          aria-label={`Alternate ${i + 1} machine`}
                        />
                        {(
                          [
                            ["minWidth", "from"],
                            ["maxWidth", "to"],
                          ] as const
                        ).map(([end, word]) => (
                          <Input
                            key={end}
                            aria-label={`Alternate ${i + 1} width ${word}`}
                            placeholder={`Width ${word}`}
                            autoComplete="off"
                            value={row[end]}
                            onChange={(e) => set(rows.with(i, { ...row, [end]: e.target.value }))}
                          />
                        ))}
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove alternate ${i + 1}`}
                          onClick={() => set(rows.toSpliced(i, 1))}
                        >
                          <XIcon />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <div>
                  <Button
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
            {numbers({ step: 1 }, ["planningSeq", "Board sequence"])}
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
        <Refusal message={create.error ?? update.error} />
      </div>

      <DialogButtons framed onCancel={onDone}>
        <form.AppForm>
          <form.SubmitButton>{isNew ? "Add machine" : "Save machine"}</form.SubmitButton>
        </form.AppForm>
      </DialogButtons>
    </form>
  );
}
