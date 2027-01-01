import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { RouteCondition, RouteJoinCondition, StyleDetail, StyleRouteOp } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { Refusal } from "@/components/refusal";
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
import { cloneStyleAtom, estimatingKey, flutesAtom, setStyleRouteAtom } from "@/rpc/estimating";
import { costCentreCodesAtom } from "@/rpc/setup";
import { fluteOptions, NONE } from "./dialog-parts";
import { styleStepInput } from "./style-route-editor";

const JOINS: ReadonlyArray<{ value: RouteJoinCondition; label: string }> = [
  { value: "any", label: "Any" },
  { value: "glued", label: "Glued job" },
  { value: "stitched", label: "Stitched job" },
  { value: "joined", label: "Joined job" },
  { value: "unjoined", label: "Unjoined job" },
];

const PRINTS = [
  { value: NONE, label: "Any" },
  { value: "0", label: "Plain" },
  ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} colour` })),
];

const YES_NO_ANY: ReadonlyArray<{ value: RouteCondition; label: string }> = [
  { value: "any", label: "Any" },
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

/** The conditions of a style step in words, "" when it is always copied. */
export const conditionsText = (op: StyleRouteOp): string => {
  const parts: Array<string> = [];
  if (op.joinCondition !== "any")
    parts.push(JOINS.find((j) => j.value === op.joinCondition)!.label);
  if (op.printColours !== null)
    parts.push(op.printColours === 0 ? "Plain" : `${op.printColours} colour`);
  if (op.handHoles) parts.push("Hand holes");
  if (op.componentNo !== null) parts.push(`Component ${op.componentNo}`);
  const yn = (label: string, c: RouteCondition) => {
    if (c !== "any") parts.push(`${label} ${c}`);
  };
  yn("Stock board", op.stockBoard);
  yn("Die cut", op.dieCut);
  yn("Case maker", op.caseMaker);
  return parts.join(" · ");
};

const ConditionsForm = Schema.Struct({
  costCentreCode: Schema.String,
  joinCondition: Schema.String,
  printColours: Schema.String,
  handHoles: Schema.Boolean,
  componentNo: Schema.String,
  stockBoard: Schema.String,
  dieCut: Schema.String,
  caseMaker: Schema.String,
});

/**
 * A style step's cost centre and the conditions a new item's design must meet for it to copy
 * the step (OrderlineBOX PCKm003da). Saves the whole route with the one step changed.
 */
export function StyleStepDialog({
  style,
  step,
  onClose,
}: {
  readonly style: StyleDetail;
  readonly step: StyleRouteOp | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={step !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[560px]">
        {step && <StepForm style={style} step={step} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function StepForm({
  style,
  step,
  onDone,
}: {
  readonly style: StyleDetail;
  readonly step: StyleRouteOp;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setStyleRouteAtom, { mode: "promiseExit" });
  const centres = AsyncResult.getOrElse(useAtomValue(costCentreCodesAtom), () => []);
  const [serverError, setServerError] = useState<string | null>(null);
  const components = Math.max(style.components.length, 1);
  // The route as this step was opened, not as somebody else has changed it since.
  const [opened] = useState(style.route);
  const form = useAppForm({
    defaultValues: {
      costCentreCode: step.costCentreCode ?? NONE,
      joinCondition: step.joinCondition as string,
      printColours: step.printColours === null ? NONE : String(step.printColours),
      handHoles: step.handHoles,
      componentNo: step.componentNo === null ? NONE : String(step.componentNo),
      stockBoard: step.stockBoard as string,
      dieCut: step.dieCut as string,
      caseMaker: step.caseMaker as string,
    },
    validators: { onChange: Schema.toStandardSchemaV1(ConditionsForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const route = opened.map((op) =>
        op.seq !== step.seq
          ? styleStepInput(op)
          : {
              ...styleStepInput(op),
              costCentreCode: value.costCentreCode === NONE ? null : value.costCentreCode,
              joinCondition: value.joinCondition as RouteJoinCondition,
              printColours: value.printColours === NONE ? null : Number(value.printColours),
              handHoles: value.handHoles,
              componentNo: value.componentNo === NONE ? null : Number(value.componentNo),
              stockBoard: value.stockBoard as RouteCondition,
              dieCut: value.dieCut as RouteCondition,
              caseMaker: value.caseMaker as RouteCondition,
            },
      );
      const exit = await save({
        payload: { id: style.id, route, seen: opened.map(styleStepInput) },
        reactivityKeys: [estimatingKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Saved step ${step.seq} of style ${style.styleNo} ${style.fluteCode}`);
        onDone();
      } else {
        setServerError(describeExit(exit));
      }
    },
  });
  useDirtyDialog(useFormDirty(form));
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          Step {step.seq} · {step.machineCode}
        </DialogTitle>
        <DialogDescription>
          A new item of this style copies the step only when its design meets every condition. Items
          record no hand holes or case maker yet, so a step that needs either is left out.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="costCentreCode">
          {(f) => (
            <f.SelectField
              label="Cost centre"
              options={[
                { value: NONE, label: "None" },
                ...centres.map((c) => ({
                  value: c.code,
                  label: c.description ? `${c.code} · ${c.description}` : c.code,
                })),
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="joinCondition">
          {(f) => <f.SelectField label="Join type" options={JOINS} />}
        </form.AppField>
        <form.AppField name="printColours">
          {(f) => <f.SelectField label="Print type" options={PRINTS} />}
        </form.AppField>
        <form.AppField name="componentNo">
          {(f) => (
            <f.SelectField
              label="Component"
              options={[
                { value: NONE, label: "Every component" },
                ...Array.from({ length: components }, (_, i) => ({
                  value: String(i + 1),
                  label: style.components[i]?.description
                    ? `${i + 1} · ${style.components[i]?.description}`
                    : `Component ${i + 1}`,
                })),
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="stockBoard">
          {(f) => <f.SelectField label="Stock board" options={YES_NO_ANY} />}
        </form.AppField>
        <form.AppField name="dieCut">
          {(f) => <f.SelectField label="Die cut" options={YES_NO_ANY} />}
        </form.AppField>
        <form.AppField name="caseMaker">
          {(f) => <f.SelectField label="Case maker" options={YES_NO_ANY} />}
        </form.AppField>
        <form.AppField name="handHoles">
          {(f) => <f.CheckboxField label="Only with hand holes" />}
        </form.AppField>
      </div>
      <Refusal message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save step</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

const CloneForm = Schema.Struct({
  styleNo: Schema.String.check(
    Schema.isPattern(/^[A-Z0-9]{1,10}$/, { message: "Style numbers are 1–10 letters and digits" }),
  ),
  fluteCode: Schema.String.check(Schema.isMinLength(1, { message: "Choose a flute" })),
  description: Schema.String,
});

/** Copies a style, its components and route, to a new style number or flute. */
export function CloneStyleDialog({
  open,
  style,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly style: StyleDetail;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        {open && <CloneForm_ style={style} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function CloneForm_({
  style,
  onDone,
}: {
  readonly style: StyleDetail;
  readonly onDone: () => void;
}) {
  const clone = useAtomSet(cloneStyleAtom, { mode: "promiseExit" });
  const flutes = AsyncResult.getOrElse(useAtomValue(flutesAtom), () => []);
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: { styleNo: style.styleNo, fluteCode: "", description: style.description },
    validators: { onChange: Schema.toStandardSchemaV1(CloneForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const exit = await clone({
        payload: {
          id: style.id,
          styleNo: value.styleNo,
          fluteCode: value.fluteCode,
          description: value.description.trim(),
        },
        reactivityKeys: [estimatingKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Copied to style ${exit.value.styleNo} ${exit.value.fluteCode}`);
        onDone();
        void navigate({
          to: "/setup/styles/$styleId",
          params: { styleId: String(exit.value.id) },
        });
      } else {
        setServerError(describeExit(exit));
      }
    },
  });
  useDirtyDialog(useFormDirty(form));
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          Copy style {style.styleNo} {style.fluteCode}
        </DialogTitle>
        <DialogDescription>
          A new style with the same settings, components and standard route.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="styleNo">
          {(f) => (
            <f.TextField
              label="New style number"
              autoComplete="off"
              transform={(v) => v.toUpperCase()}
            />
          )}
        </form.AppField>
        <form.AppField name="fluteCode">
          {(f) => (
            <f.SelectField
              label="New flute"
              placeholder="Choose a flute"
              options={fluteOptions(flutes, null)}
            />
          )}
        </form.AppField>
      </div>
      <form.AppField name="description">
        {(f) => <f.TextField label="Description" autoComplete="off" />}
      </form.AppField>
      <Refusal message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Copy style</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
