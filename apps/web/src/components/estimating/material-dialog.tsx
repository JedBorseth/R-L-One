import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type BoardType, boardTypeLabels, type Material } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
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
import {
  createMaterialAtom,
  estimatingKey,
  flutesAtom,
  updateMaterialAtom,
} from "@/rpc/estimating";
import { fluteOptions, NONE, ServerError } from "./dialog-parts";

const MaterialForm = Schema.Struct({
  grade: Schema.String.check(
    Schema.isMinLength(1, { message: "Enter the grade" }),
    Schema.isMaxLength(20, { message: "Grades are at most 20 characters" }),
  ),
  fluteCode: Schema.String,
  boardType: Schema.String,
  description: Schema.String,
  lbsPerMsf: Schema.UndefinedOr(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0, { message: "Weight can't be negative" })),
  ),
  active: Schema.Boolean,
});

/**
 * Add a board grade (`material` null) or change one: its name, flute, description, weight and
 * whether quotes and purchase orders still offer it.
 */
export function MaterialDialog({
  open,
  material,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly material: Material | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        {open && <MaterialFormBody material={material} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function MaterialFormBody({
  material,
  onDone,
}: {
  readonly material: Material | null;
  readonly onDone: () => void;
}) {
  const create = useAtomSet(createMaterialAtom, { mode: "promiseExit" });
  const update = useAtomSet(updateMaterialAtom, { mode: "promiseExit" });
  const flutes = AsyncResult.getOrElse(useAtomValue(flutesAtom), () => []);
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: {
      grade: material?.grade ?? "",
      fluteCode: material?.fluteCode ?? NONE,
      boardType: (material?.boardType ?? "single") as string,
      description: material?.description ?? "",
      lbsPerMsf: material?.lbsPerMsf as number | undefined,
      active: material?.active ?? true,
    },
    validators: { onChange: Schema.toStandardSchemaV1(MaterialForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const grade = value.grade.trim();
      const fields = {
        grade,
        fluteCode: value.fluteCode === NONE ? null : value.fluteCode,
        boardType: value.boardType as BoardType,
        description: value.description.trim(),
        lbsPerMsf: value.lbsPerMsf ?? 0,
        active: value.active,
      };
      const exit = material
        ? await update({
            payload: { id: material.id, ...fields },
            reactivityKeys: [estimatingKey],
          })
        : await create({ payload: fields, reactivityKeys: [estimatingKey] });
      if (Exit.isSuccess(exit)) {
        toast.success(material ? `Saved ${grade}` : `Added board grade ${grade}`);
        onDone();
      } else {
        setServerError(describeExit(exit));
      }
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>{material ? `Edit ${material.grade}` : "New board grade"}</DialogTitle>
        <DialogDescription>
          {material
            ? "Items and board orders that use this grade show the change."
            : "A grade of board you buy in. Add what each supplier charges for it afterwards."}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField name="grade">
            {(f) => <f.TextField label="Grade" placeholder="e.g. ECT 32 B" autoComplete="off" />}
          </form.AppField>
          <form.AppField name="fluteCode">
            {(f) => (
              <f.SelectField
                label="Flute"
                options={[
                  { value: NONE, label: "Any flute" },
                  ...fluteOptions(flutes, material?.fluteCode ?? null),
                ]}
              />
            )}
          </form.AppField>
        </div>
        <form.AppField name="description">
          {(f) => <f.TextField label="Description" autoComplete="off" />}
        </form.AppField>
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField name="boardType">
            {(f) => (
              <f.SelectField
                label="Board type"
                options={Object.entries(boardTypeLabels).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            )}
          </form.AppField>
          <form.AppField name="lbsPerMsf">
            {(f) => <f.NumberField label="Weight (lbs per 1000 ft²)" min={0} step="any" />}
          </form.AppField>
        </div>
        {material && (
          <form.AppField name="active">
            {(f) => (
              <f.CheckboxField
                label="Active"
                description="Inactive grades stay on old records but are no longer offered."
              />
            )}
          </form.AppField>
        )}
      </div>

      <ServerError message={serverError} />

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>{material ? "Save grade" : "Add grade"}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
