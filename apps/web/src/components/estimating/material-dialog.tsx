import { useAtomValue } from "@effect/atom-react";
import {
  type BoardCombination,
  type BoardType,
  boardGradeName,
  boardTestOfName,
  boardTestOptionLabel,
  boardTestsFor,
  boardTypeLabels,
  cleanCombination,
  type Material,
  wallOfFlute,
} from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogFor, DialogHead } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { ChoiceBox, FormFrame, NumberBox, TextBox, TickBox } from "@/components/setup/form-parts";
import { useSharedEdit } from "@/components/shared-edit";
import { useSave } from "@/lib/use-save";
import {
  createMaterialAtom,
  estimatingKey,
  flutesAtom,
  materialsAtom,
  updateMaterialAtom,
} from "@/rpc/estimating";
import { BoardCombinationEditor } from "./board-combination";
import { blankOrFromZero, codeOptions, NONE } from "./dialog-parts";

const blankOrUpTo = (maximum: number, message: string) =>
  Schema.UndefinedOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum }, { message })));

const MaterialForm = Schema.Struct({
  grade: Schema.String.check(
    Schema.isMinLength(1, { message: "Enter the grade" }),
    Schema.isMaxLength(20, { message: "Grades are at most 20 characters" }),
  ),
  fluteCode: Schema.String,
  boardType: Schema.String,
  description: Schema.String,
  lbsPerMsf: blankOrFromZero("Weight can't be negative"),
  ect: blankOrUpTo(200, "ECT is 1 to 200 lb/in"),
  burstLbs: blankOrUpTo(2000, "Burst is 1 to 2000 lb/in²"),
  active: Schema.Boolean,
});

/**
 * Add a board grade (`material` null) or change one: its name, flute, test (ECT or Mullen
 * burst), description, weight, linerboard combination (printed on its board POs) and whether
 * quotes and purchase orders still offer it. A new
 * grade can start from one of rl-erp's standard tests, which names it as OrderlineBOX does.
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
    <DialogFor
      on={open || null}
      onClose={() => onOpenChange(false)}
      className="max-h-[92vh] overflow-y-auto sm:max-w-[560px]"
    >
      {() => <MaterialFormBody material={material} onDone={() => onOpenChange(false)} />}
    </DialogFor>
  );
}

const valuesOf = (material: Pick<Material, keyof Material> | null) => ({
  grade: material?.grade ?? "",
  fluteCode: material?.fluteCode ?? NONE,
  boardType: (material?.boardType ?? "single") as string,
  description: material?.description ?? "",
  lbsPerMsf: material?.lbsPerMsf as number | undefined,
  ect: (material?.ect ?? undefined) as number | undefined,
  burstLbs: (material?.burstLbs ?? undefined) as number | undefined,
  active: material?.active ?? true,
  combination: (material?.boardCombination ?? null) as BoardCombination | null,
});

/** What both add and change send. */
const fieldsOf = (value: ReturnType<typeof valuesOf>) => ({
  grade: value.grade.trim(),
  fluteCode: value.fluteCode === NONE ? null : value.fluteCode,
  boardType: value.boardType as BoardType,
  description: value.description.trim(),
  lbsPerMsf: value.lbsPerMsf ?? 0,
  ect: value.ect ?? null,
  burstLbs: value.burstLbs ?? null,
  boardCombination: cleanCombination(value.combination),
  active: value.active,
});

/** A box's value as words, "" for a blank one. */
const text = (value: string | number | undefined) => String(value ?? "");

/** Stands for the record while the form adds one: nobody else can have it open. */
const NEW_GRADE = {} as Pick<Material, keyof Material>;

function MaterialFormBody({
  material,
  onDone,
}: {
  readonly material: Material | null;
  readonly onDone: () => void;
}) {
  const create = useSave(createMaterialAtom, [estimatingKey]);
  const update = useSave(updateMaterialAtom, [estimatingKey]);
  const flutes = AsyncResult.getOrElse(useAtomValue(flutesAtom), () => []);
  // The grade as it stands, not as the list had it when this was opened, so that what somebody
  // else saves meanwhile comes in.
  const grades = AsyncResult.getOrElse(
    useAtomValue(materialsAtom({ includeInactive: true })),
    () => [],
  );
  const live = material && (grades.find((g) => g.id === material.id) ?? material);
  const [combination, setCombination] = useState<BoardCombination | null>(
    material?.boardCombination ?? null,
  );

  const [{ combination: _, ...defaultValues }] = useState(() => valuesOf(material));
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(MaterialForm) },
    onSubmit: async ({ value }) => {
      const grade = value.grade.trim();
      const saved = material
        ? await update.run({ id: material.id, ...shared.changes(fieldsOf) })
        : await create.run(fieldsOf({ ...value, combination }));
      if (!saved) return shared.refused();
      toast.success(material ? `Saved ${grade}` : `Added board grade ${grade}`);
      onDone();
    },
  });
  const values = { ...useStore(form.store, (state) => state.values), combination };
  const shared = useSharedEdit({
    record: live ?? NEW_GRADE,
    valuesOf: (from) => valuesOf(from === NEW_GRADE ? null : from),
    values,
    onValues: ({ combination: theirs, ...changed }) => {
      if (theirs !== undefined) setCombination(theirs);
      for (const [name, value] of Object.entries(changed)) {
        form.setFieldValue(name as keyof typeof changed, value as never);
      }
    },
    fields: {
      grade: { name: "Grade", show: text },
      fluteCode: { name: "Flute", show: (code) => (code === NONE ? "" : code) },
      boardType: { name: "Board type", show: (type) => boardTypeLabels[type as BoardType] ?? type },
      description: { name: "Description", show: text },
      lbsPerMsf: { name: "Weight", show: text },
      ect: { name: "ECT", show: text },
      burstLbs: { name: "Mullen burst", show: text },
      active: { name: "Active", show: (on) => (on ? "ticked" : "not ticked") },
      combination: { name: "Linerboard combination" },
    },
  });

  useDirtyDialog(shared.dirty);

  return (
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead title={material ? `Edit ${material.grade}` : "New board grade"}>
          {material
            ? "Items and board orders that use this grade show the change."
            : "A grade of board you buy in. Add what each supplier charges for it afterwards."}
        </DialogHead>
      }
      error={material ? update.error : create.error}
      onCancel={onDone}
      save={material ? "Save grade" : "Add grade"}
    >
      <div className="grid gap-4">
        {!material && (
          <form.Subscribe selector={(state) => state.values.fluteCode}>
            {(fluteCode) => {
              const flute = fluteCode === NONE ? null : fluteCode;
              return (
                <StandardTestPicker
                  flute={flute}
                  onPick={(key) => {
                    const test = boardTestsFor(flute).find((t) => t.key === key);
                    if (!test) return;
                    form.setFieldValue("grade", boardGradeName(test, flute));
                    form.setFieldValue("ect", test.ect ?? undefined);
                    form.setFieldValue("burstLbs", test.burstLbs ?? undefined);
                    if (!form.getFieldValue("description")) {
                      form.setFieldValue("description", boardTestOptionLabel(test));
                    }
                    const wall = wallOfFlute(flute);
                    if (wall) form.setFieldValue("boardType", wall === "DW" ? "double" : "single");
                  }}
                />
              );
            }}
          </form.Subscribe>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField
            name="grade"
            listeners={{
              onBlur: ({ value }) => {
                // A grade typed as "ECT 32 C" or "200# C" says its test: fill it in if empty.
                const named = boardTestOfName(value);
                if (named.ect !== null && form.getFieldValue("ect") === undefined) {
                  form.setFieldValue("ect", named.ect);
                }
                if (named.burstLbs !== null && form.getFieldValue("burstLbs") === undefined) {
                  form.setFieldValue("burstLbs", named.burstLbs);
                }
              },
            }}
          >
            {(f) => <f.TextField label="Grade" placeholder="e.g. ECT 32 B" autoComplete="off" />}
          </form.AppField>
          <ChoiceBox
            of={form}
            name="fluteCode"
            label="Flute"
            options={[
              { value: NONE, label: "Any flute" },
              ...codeOptions(flutes, material?.fluteCode),
            ]}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberBox
            of={form}
            name="ect"
            label="ECT (lb/in)"
            description="Edge crush test, e.g. 32"
            min={1}
            max={200}
            step={1}
          />
          <NumberBox
            of={form}
            name="burstLbs"
            label="Mullen burst (lb/in²)"
            description="For # test grades, e.g. 200"
            min={1}
            max={2000}
            step={1}
          />
        </div>
        <TextBox of={form} name="description" label="Description" autoComplete="off" />
        <div className="grid gap-4 sm:grid-cols-2">
          <ChoiceBox
            of={form}
            name="boardType"
            label="Board type"
            options={Object.entries(boardTypeLabels).map(([value, label]) => ({ value, label }))}
          />
          <NumberBox
            of={form}
            name="lbsPerMsf"
            label="Weight (lbs per 1000 ft²)"
            min={0}
            step="any"
          />
        </div>
        <BoardCombinationEditor value={combination} onChange={setCombination} />
        {material && (
          <TickBox
            of={form}
            name="active"
            label="Active"
            description="Inactive grades stay on old records but are no longer offered."
          />
        )}
      </div>

      {shared.notice}
    </FormFrame>
  );
}

/** rl-erp's standard tests for the flute chosen, as a starting point for a new grade. */
function StandardTestPicker({
  flute,
  onPick,
}: {
  readonly flute: string | null;
  readonly onPick: (key: string) => void;
}) {
  const tests = boardTestsFor(flute);
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">Standard grade</span>
      <select
        aria-label="Standard grade"
        className="border-input bg-background h-9 rounded-md border px-3 text-sm"
        value=""
        onChange={(e) => onPick(e.target.value)}
      >
        <option value="">Choose a test to fill in the grade…</option>
        {(["SW", "DW"] as const).map((wall) => {
          const group = tests.filter((t) => t.wall === wall);
          return group.length === 0 ? null : (
            <optgroup key={wall} label={wall === "SW" ? "Single wall" : "Double wall"}>
              {group.map((t) => (
                <option key={`${t.wall}:${t.key}`} value={t.key}>
                  {boardTestOptionLabel(t)}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
      <span className="text-muted-foreground text-xs">
        Pick the flute first: the grade is named from the test and flute (ECT 32 C).
      </span>
    </label>
  );
}
