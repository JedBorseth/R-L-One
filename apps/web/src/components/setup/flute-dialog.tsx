import { useAtomValue } from "@effect/atom-react";
import type { Flute } from "@rl-one/domain";
import { inchesText, parseInches } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogHead } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { useSharedForm } from "@/components/shared-edit";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useSave } from "@/lib/use-save";
import { flutesAtom, flutesKey, upsertFluteMutation } from "@/rpc/setup";
import { FormFrame, NumberBox, TextBox, TickBox } from "./form-parts";

/** Inches as typed ("1.25", "1 1/4", "5/16") to whole sixteenths; undefined when unreadable. */
const toSixteenths = (value: string): number | undefined => {
  const inches = parseInches(value);
  if (!Number.isFinite(inches) || inches < 0) return undefined;
  const sixteenths = inches * 16;
  return Math.abs(sixteenths - Math.round(sixteenths)) < 1e-6 ? Math.round(sixteenths) : undefined;
};

const InchesText = Schema.String.check(
  Schema.makeFilter((v) =>
    toSixteenths(v) === undefined ? "Enter inches in steps of 0.0625, e.g. 1.25" : undefined,
  ),
);

const FluteForm = Schema.Struct({
  code: Schema.String.check(
    Schema.isPattern(/^[A-Z0-9]{1,6}$/, { message: "Use 1–6 letters or digits" }),
  ),
  description: Schema.String,
  glueFlap: InchesText,
  thickness: InchesText,
  stackHeight: Schema.Number.annotate({ message: "Enter the stack height" }).check(
    Schema.isInt({ message: "Use a whole number" }),
    Schema.isGreaterThanOrEqualTo(0, { message: "Can't be below 0" }),
  ),
  boardFlutes: Schema.String.check(
    Schema.makeFilter((v) =>
      boardFlutesOf(v) === undefined ? "Up to three flutes, e.g. B C" : undefined,
    ),
  ),
  takeUp: Schema.Number.annotate({ message: "Enter the take-up" }).check(
    Schema.isGreaterThanOrEqualTo(0, { message: "Can't be below 0" }),
  ),
  cellDiffFrom: InchesText,
  cellDiffTo: InchesText,
  active: Schema.Boolean,
});

/** "B C", "B, C" or "BC" as typed into up to three flute codes; undefined when unreadable. */
const boardFlutesOf = (value: string): Array<string> | undefined => {
  const codes = value
    .toUpperCase()
    .split(/[\s,]+/)
    .filter((c) => c !== "");
  return codes.length <= 3 && codes.every((c) => /^[A-Z0-9]{1,6}$/.test(c)) ? codes : undefined;
};

const sixteenthsText = (sixteenths = 0) => inchesText(sixteenths / 16);

const valuesOf = (f?: Flute) => ({
  code: f?.code ?? "",
  description: f?.description ?? "",
  glueFlap: sixteenthsText(f?.glueFlap16ths),
  thickness: sixteenthsText(f?.thickness16ths),
  stackHeight: (f?.stackHeight ?? 0) as number | undefined,
  boardFlutes: f?.boardFlutes.join(" ") ?? "",
  takeUp: (f?.takeUp ?? 0) as number | undefined,
  cellDiffFrom: sixteenthsText(f?.cellDiffFrom16ths),
  cellDiffTo: sixteenthsText(f?.cellDiffTo16ths),
  active: f?.active ?? true,
});
type FluteValues = ReturnType<typeof valuesOf>;

const fieldsOf = (value: FluteValues) => ({
  description: value.description.trim(),
  glueFlap16ths: toSixteenths(value.glueFlap) ?? 0,
  thickness16ths: toSixteenths(value.thickness) ?? 0,
  stackHeight: value.stackHeight ?? 0,
  boardFlutes: boardFlutesOf(value.boardFlutes) ?? [],
  takeUp: value.takeUp ?? 0,
  cellDiffFrom16ths: toSixteenths(value.cellDiffFrom) ?? 0,
  cellDiffTo16ths: toSixteenths(value.cellDiffTo) ?? 0,
  active: value.active,
});

export function FluteDialog({
  open,
  flute,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly flute: Flute | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-lg">
        {open && <FluteFormBody flute={flute} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function FluteFormBody({
  flute,
  onDone,
}: {
  readonly flute: Flute | null;
  readonly onDone: () => void;
}) {
  // Says so while it is typed; the server refuses it too.
  const existing = AsyncResult.getOrElse(useAtomValue(flutesAtom), () => []);
  const save = useSave(upsertFluteMutation, [flutesKey]);
  const isNew = flute === null;
  const [defaultValues] = useState(() => valuesOf(flute ?? undefined));

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(FluteForm) },
    onSubmit: async ({ value }) => {
      const done = await save.run({
        code: value.code,
        ...(flute ? shared.changes(fieldsOf) : { create: true, ...fieldsOf(value) }),
      });
      if (!done) return shared.refused();
      toast.success(isNew ? `Flute ${value.code} added` : `Flute ${value.code} saved`);
      onDone();
    },
  });
  const shared = useSharedForm<Flute, FluteValues>(form, {
    record: flute ? (existing.find((f) => f.code === flute.code) ?? flute) : undefined,
    valuesOf,
    names: {
      glueFlap: "Glue flap (in)",
      thickness: "Thickness (in)",
      takeUp: "Take-up",
      cellDiffFrom: "End cell from (in)",
      cellDiffTo: "End cell to (in)",
    },
  });

  useDirtyDialog(shared.dirty);

  const inches = { reads: "size", inputMode: "decimal", autoComplete: "off" } as const;
  return (
    <FormFrame
      noValidate
      framed
      form={form}
      head={
        <DialogHead framed title={isNew ? "New flute" : `Flute ${flute.code}`}>
          The glue flap new items take, the board's thickness and flutes, how many blanks make one
          stack, and the take-up and end cell difference partitions use.
        </DialogHead>
      }
      error={save.error}
      onCancel={onDone}
      save={isNew ? "Add flute" : "Save flute"}
    >
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        {isNew ? (
          <form.AppField
            name="code"
            validators={{
              onChange: ({ value }) =>
                existing.some((f) => f.code === value) ? "That flute already exists" : undefined,
            }}
          >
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
        <TextBox of={form} name="description" label="Description" autoComplete="off" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextBox of={form} name="glueFlap" label="Glue flap (in)" {...inches} />
        <TextBox of={form} name="thickness" label="Thickness (in)" {...inches} />
        <NumberBox of={form} name="stackHeight" label="Stack height" min={0} step={1} />
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        <TextBox
          of={form}
          name="boardFlutes"
          label="Board flutes"
          placeholder="e.g. B C"
          autoComplete="off"
          transform={(v) => v.toUpperCase()}
        />
        <NumberBox of={form} name="takeUp" label="Take-up" min={0} step="any" />
        <TextBox of={form} name="cellDiffFrom" label="End cell from (in)" {...inches} />
        <TextBox of={form} name="cellDiffTo" label="End cell to (in)" {...inches} />
      </div>
      <TickBox of={form} name="active" label="Active" />
      {shared.notice}
    </FormFrame>
  );
}
