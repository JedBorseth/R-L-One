import { useAtomValue } from "@effect/atom-react";
import type { RouteCondition, RouteJoinCondition, StyleDetail, StyleRouteOp } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogFor, DialogHead } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { ChoiceBox, FormFrame, TextBox, TickBox } from "@/components/setup/form-parts";
import { useSave } from "@/lib/use-save";
import { cloneStyleAtom, estimatingKey, flutesAtom, setStyleRouteAtom } from "@/rpc/estimating";
import { costCentreCodesAtom } from "@/rpc/setup";
import { codeOptions, NONE, StyleKey } from "./dialog-parts";
import { JOINS } from "./style-labels";
import { styleStepInput } from "./style-route-editor";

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
    <DialogFor on={step} onClose={onClose} className="sm:max-w-[560px]">
      {(on) => <StepForm style={style} step={on} onDone={onClose} />}
    </DialogFor>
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
  const save = useSave(setStyleRouteAtom, [estimatingKey]);
  const centres = AsyncResult.getOrElse(useAtomValue(costCentreCodesAtom), () => []);
  const components = Math.max(style.components.length, 1);
  // The route as this step was opened, not as somebody else has changed it since.
  const [opened] = useState(style.route);
  const form = useAppForm({
    defaultValues: {
      costCentreCode: step.costCentreCode ?? NONE,
      joinCondition: step.joinCondition,
      printColours: step.printColours === null ? NONE : String(step.printColours),
      handHoles: step.handHoles,
      componentNo: step.componentNo === null ? NONE : String(step.componentNo),
      stockBoard: step.stockBoard,
      dieCut: step.dieCut,
      caseMaker: step.caseMaker,
    } as typeof ConditionsForm.Type,
    validators: { onChange: Schema.toStandardSchemaV1(ConditionsForm) },
    onSubmit: async ({ value }) => {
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
      const saved = await save.run({
        id: style.id,
        route,
        seen: opened.map(styleStepInput),
      });
      if (!saved) return;
      toast.success(`Saved step ${step.seq} of style ${style.styleNo} ${style.fluteCode}`);
      onDone();
    },
  });
  useDirtyDialog(useFormDirty(form));
  return (
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead
          title={
            <>
              Step {step.seq} · {step.machineCode}
            </>
          }
        >
          A new item of this style copies the step only when its design meets every condition. Items
          record no hand holes or case maker yet, so a step that needs either is left out.
        </DialogHead>
      }
      error={save.error}
      onCancel={onDone}
      save="Save step"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <ChoiceBox
          of={form}
          name="costCentreCode"
          label="Cost centre"
          options={[{ value: NONE, label: "None" }, ...codeOptions(centres)]}
        />
        <ChoiceBox of={form} name="joinCondition" label="Join type" options={JOINS} />
        <ChoiceBox of={form} name="printColours" label="Print type" options={PRINTS} />
        <ChoiceBox
          of={form}
          name="componentNo"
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
        <ChoiceBox of={form} name="stockBoard" label="Stock board" options={YES_NO_ANY} />
        <ChoiceBox of={form} name="dieCut" label="Die cut" options={YES_NO_ANY} />
        <ChoiceBox of={form} name="caseMaker" label="Case maker" options={YES_NO_ANY} />
        <TickBox of={form} name="handHoles" label="Only with hand holes" />
      </div>
    </FormFrame>
  );
}

const CloneForm = Schema.Struct({ ...StyleKey, description: Schema.String });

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
    <DialogFor on={open || null} onClose={() => onOpenChange(false)} className="sm:max-w-[480px]">
      {() => <CloneForm_ style={style} onDone={() => onOpenChange(false)} />}
    </DialogFor>
  );
}

function CloneForm_({
  style,
  onDone,
}: {
  readonly style: StyleDetail;
  readonly onDone: () => void;
}) {
  const save = useSave(cloneStyleAtom, [estimatingKey]);
  const flutes = AsyncResult.getOrElse(useAtomValue(flutesAtom), () => []);
  const navigate = useNavigate();
  const form = useAppForm({
    defaultValues: { styleNo: style.styleNo, fluteCode: "", description: style.description },
    validators: { onChange: Schema.toStandardSchemaV1(CloneForm) },
    onSubmit: async ({ value }) => {
      const made = await save.run({
        id: style.id,
        ...value,
        description: value.description.trim(),
      });
      if (!made) return;
      toast.success(`Copied to style ${made.value.styleNo} ${made.value.fluteCode}`);
      onDone();
      void navigate({ to: "/setup/styles/$styleId", params: { styleId: String(made.value.id) } });
    },
  });
  useDirtyDialog(useFormDirty(form));
  return (
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead
          title={
            <>
              Copy style {style.styleNo} {style.fluteCode}
            </>
          }
        >
          A new style with the same settings, components and standard route.
        </DialogHead>
      }
      error={save.error}
      onCancel={onDone}
      save="Copy style"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextBox
          of={form}
          name="styleNo"
          label="New style number"
          autoComplete="off"
          transform={(v) => v.toUpperCase()}
        />
        <ChoiceBox
          of={form}
          name="fluteCode"
          label="New flute"
          placeholder="Choose a flute"
          options={codeOptions(flutes)}
        />
      </div>
      <TextBox of={form} name="description" label="Description" autoComplete="off" />
    </FormFrame>
  );
}
