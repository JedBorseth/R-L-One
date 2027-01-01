import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Flute } from "@rl-one/domain";
import { inchesText, parseInches } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm } from "@/components/form";
import { useSharedForm } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { describeExit } from "@/lib/errors";
import { flutesAtom, flutesKey, upsertFluteMutation } from "@/rpc/setup";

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

interface FluteValues {
  code: string;
  description: string;
  glueFlap: string;
  thickness: string;
  stackHeight: number | undefined;
  boardFlutes: string;
  takeUp: number | undefined;
  cellDiffFrom: string;
  cellDiffTo: string;
  active: boolean;
}

const newFlute: FluteValues = {
  code: "",
  description: "",
  glueFlap: "0",
  thickness: "0",
  stackHeight: 0,
  boardFlutes: "",
  takeUp: 0,
  cellDiffFrom: "0",
  cellDiffTo: "0",
  active: true,
};

const valuesOf = (f: Flute): FluteValues => ({
  code: f.code,
  description: f.description,
  glueFlap: inchesText(f.glueFlap16ths / 16),
  thickness: inchesText(f.thickness16ths / 16),
  stackHeight: f.stackHeight,
  boardFlutes: f.boardFlutes.join(" "),
  takeUp: f.takeUp,
  cellDiffFrom: inchesText(f.cellDiffFrom16ths / 16),
  cellDiffTo: inchesText(f.cellDiffTo16ths / 16),
  active: f.active,
});

/** Everything but the code, as `upsertFlute` takes it. */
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

/** Add a flute (`flute` null) or change one. */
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
  const upsert = useAtomSet(upsertFluteMutation, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const isNew = flute === null;
  const [defaultValues] = useState(() => (flute ? valuesOf(flute) : newFlute));

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(FluteForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const exit = await upsert({
        payload: {
          code: value.code,
          ...(flute ? shared.changes(fieldsOf) : { create: true, ...fieldsOf(value) }),
        },
        reactivityKeys: [flutesKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(isNew ? `Flute ${value.code} added` : `Flute ${value.code} saved`);
        onDone();
      } else {
        shared.refused();
        setServerError(describeExit(exit));
      }
    },
  });
  const shared = useSharedForm<Flute, FluteValues>(form, {
    record: flute ? (existing.find((f) => f.code === flute.code) ?? flute) : undefined,
    valuesOf: (record) => (record ? valuesOf(record) : newFlute),
    names: {
      glueFlap: "Glue flap (in)",
      thickness: "Thickness (in)",
      takeUp: "Take-up",
      cellDiffFrom: "End cell from (in)",
      cellDiffTo: "End cell to (in)",
    },
  });

  useDirtyDialog(shared.dirty);

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>{isNew ? "New flute" : `Flute ${flute.code}`}</DialogTitle>
        <DialogDescription>
          The glue flap new items take, the board's thickness and flutes, how many blanks make one
          stack, and the take-up and end cell difference partitions use.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-5 px-6 py-5">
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
          <form.AppField name="description">
            {(f) => <f.TextField label="Description" autoComplete="off" />}
          </form.AppField>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <form.AppField name="glueFlap">
            {(f) => (
              <f.TextField
                reads="size"
                label="Glue flap (in)"
                inputMode="decimal"
                autoComplete="off"
              />
            )}
          </form.AppField>
          <form.AppField name="thickness">
            {(f) => (
              <f.TextField
                reads="size"
                label="Thickness (in)"
                inputMode="decimal"
                autoComplete="off"
              />
            )}
          </form.AppField>
          <form.AppField name="stackHeight">
            {(f) => <f.NumberField label="Stack height" min={0} step={1} />}
          </form.AppField>
        </div>
        <div className="grid gap-4 sm:grid-cols-4">
          <form.AppField name="boardFlutes">
            {(f) => (
              <f.TextField
                label="Board flutes"
                placeholder="e.g. B C"
                autoComplete="off"
                transform={(v) => v.toUpperCase()}
              />
            )}
          </form.AppField>
          <form.AppField name="takeUp">
            {(f) => <f.NumberField label="Take-up" min={0} step="any" />}
          </form.AppField>
          <form.AppField name="cellDiffFrom">
            {(f) => (
              <f.TextField
                reads="size"
                label="End cell from (in)"
                inputMode="decimal"
                autoComplete="off"
              />
            )}
          </form.AppField>
          <form.AppField name="cellDiffTo">
            {(f) => (
              <f.TextField
                reads="size"
                label="End cell to (in)"
                inputMode="decimal"
                autoComplete="off"
              />
            )}
          </form.AppField>
        </div>
        <form.AppField name="active">{(f) => <f.CheckboxField label="Active" />}</form.AppField>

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
          <form.SubmitButton>{isNew ? "Add flute" : "Save flute"}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
