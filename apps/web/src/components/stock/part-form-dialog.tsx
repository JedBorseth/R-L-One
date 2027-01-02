import { materialOptionLabel, type StockPart, unitChoice, unitsOnce } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { CylinderIcon, LayersIcon, PackageIcon, ScissorsIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useListed } from "@/components/customers/code-choices";
import { boxesFor, useForm } from "@/components/customers/record-form";
import { DialogFor } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { useSharedForm } from "@/components/shared-edit";
import { Field, FieldLabel } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { useSave } from "@/lib/use-save";
import {
  createPartAtom,
  stockKey,
  stockMaterialsAtom,
  unitCodesAtom,
  updatePartAtom,
} from "@/rpc/stock";
import { stockErrors } from "./rpc-errors";
import { StockForm } from "./stock-form";
import { HintedTick } from "./tight-fields";
import { inchesTo16ths } from "./trim-fields";

/** Opens the form for a new part, or for editing an existing one. */
export type PartFormMode =
  /** `board`: start on a stock board size (Board stock's New sheet size). */
  | { readonly kind: "new"; readonly board?: boolean }
  | { readonly kind: "edit"; readonly part: StockPart };

const optionalAmount = Schema.UndefinedOr(
  Schema.Number.check(Schema.isGreaterThanOrEqualTo(0, { message: "Enter 0 or more" })),
);

const PartFormSchema = Schema.Struct({
  kind: Schema.Literals(["board", "trim", "other", "roll"]),
  partNo: Schema.String.check(Schema.isMaxLength(40, { message: "Keep it under 40 characters" })),
  description: Schema.String,
  materialId: Schema.String,
  deckle: Schema.String,
  chop: Schema.String,
  grade: Schema.String,
  rollWidthIn: optionalAmount,
  lbPerMsf: optionalAmount,
  unitCode: Schema.String,
  isStockBoard: Schema.Boolean,
  sheetCost: optionalAmount,
  minStock: optionalAmount,
  reorderLevel: optionalAmount,
  /** Finished parts only. */
  maxStock: optionalAmount,
  active: Schema.Boolean,
  /** The warehouse team uses this stock (Used in warehouse). */
  warehouseUse: Schema.Boolean,
});

type PartFormValues = typeof PartFormSchema.Type;

const { Amount, Select, Text } = boxesFor<PartFormValues>();

/** What the form adds: board sheets, trim (board offcuts), a roll or another item. */
const KINDS = [
  ["board", "Board", LayersIcon],
  ["trim", "Trim (offcut)", ScissorsIcon],
  ["roll", "Roll", CylinderIcon],
  ["other", "Other item", PackageIcon],
] as const;

/**
 * Adds a board size or a stocked item, or edits a part's description, unit, cost and stock
 * levels. Finished parts come from sales orders, so they are edited here but not added.
 */
export function PartFormDialog({
  mode,
  onOpenChange,
  onCreated,
}: {
  /** `null` closes the dialog. */
  readonly mode: PartFormMode | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated?: (part: StockPart) => void;
}) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={mode} onClose={close} className="gap-0 p-0 sm:max-w-[520px]">
      {(chosen) => <PartFormBody mode={chosen} onDone={close} onCreated={onCreated} />}
    </DialogFor>
  );
}

function PartFormBody({
  mode,
  onDone,
  onCreated,
}: {
  readonly mode: PartFormMode;
  readonly onDone: () => void;
  readonly onCreated?: ((part: StockPart) => void) | undefined;
}) {
  const create = useSave(createPartAtom, [stockKey], stockErrors);
  const update = useSave(updatePartAtom, [stockKey], stockErrors);
  const editing = mode.kind === "edit" ? mode.part : null;
  // Without `costs.view` the cost comes back blank: hide it and never send it, so it's kept.
  const showCost = useAccess().can("costs.view");

  const valuesOf = (from: StockPart | undefined): PartFormValues => ({
    kind: from?.isTrim
      ? "trim"
      : from?.kind === "board" || from?.kind === "roll"
        ? from.kind
        : mode.kind === "new" && mode.board
          ? "board"
          : "other",
    partNo: from?.partNo ?? "",
    description: from?.description ?? "",
    materialId: "",
    deckle: "",
    chop: "",
    grade: "",
    rollWidthIn: undefined,
    lbPerMsf: from?.lbPerMsf ?? undefined,
    unitCode: from?.unitCode ?? "",
    isStockBoard: from?.isStockBoard ?? (mode.kind === "new" && mode.board === true),
    sheetCost: from?.sheetCost ?? undefined,
    minStock: from?.minStock,
    reorderLevel: from?.reorderLevel,
    maxStock: from?.maxStock ?? undefined,
    active: from?.active ?? true,
    warehouseUse: from?.warehouseUse ?? false,
  });
  const [defaultValues] = useState(() => valuesOf(editing ?? undefined));

  /** The figures typed; one left empty is not sent. */
  const amountsOf = (value: PartFormValues) => ({
    ...(showCost && value.sheetCost !== undefined && { sheetCost: value.sheetCost }),
    ...(value.minStock !== undefined && { minStock: value.minStock }),
    ...(value.reorderLevel !== undefined && { reorderLevel: value.reorderLevel }),
  });
  const changesOf = (part: StockPart, value: PartFormValues) => ({
    ...(part.kind === "finished" && { maxStock: value.maxStock || null }),
    description: value.description.trim(),
    ...(!part.isTrim && { isStockBoard: value.isStockBoard }),
    active: value.active,
    warehouseUse: value.warehouseUse,
    ...(part.kind === "roll" && value.lbPerMsf && { lbPerMsf: value.lbPerMsf }),
    ...(value.unitCode && { unitCode: value.unitCode }),
    ...amountsOf(value),
  });

  const saveChanges = async (part: StockPart) => {
    const saved = await update.run({
      id: part.id,
      ...shared.changes((v) => changesOf(part, v)),
    });
    if (!saved) return shared.refused();
    toast.success(`Saved ${saved.value.partNo}`);
    onDone();
  };

  /** What only a part of its kind has, or why it can't be added. */
  const ownOf = (value: PartFormValues) => {
    if (value.kind === "other") return value.partNo.trim() ? {} : "Enter a part number.";
    if (value.kind === "roll") {
      const { rollWidthIn, lbPerMsf } = value;
      const grade = value.grade.trim();
      if (!grade) return "Enter the grade, e.g. 40pt chipboard.";
      if (!rollWidthIn) return "Enter the roll width in inches.";
      if (!lbPerMsf) return "Enter the basis weight, lb per MSF.";
      return { grade, rollWidthIn, lbPerMsf };
    }
    const deckle16ths = inchesTo16ths(value.deckle);
    const chop16ths = inchesTo16ths(value.chop);
    if (!value.materialId) return "Choose the board grade.";
    if (deckle16ths === null) return "Enter the width in inches, e.g. 48.5.";
    if (chop16ths === null) return "Enter the length in inches, e.g. 62.75.";
    return { materialId: Number(value.materialId), deckle16ths, chop16ths };
  };

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(PartFormSchema) },
    onSubmit: async ({ value }) => {
      if (editing) return saveChanges(editing);
      const own = ownOf(value);
      if (typeof own === "string") return create.refuse(own);
      const partNo = value.partNo.trim();
      const description = value.description.trim();
      const saved = await create.run({
        ...(value.kind === "trim"
          ? { kind: "board", isTrim: true, isStockBoard: false }
          : { kind: value.kind, isStockBoard: value.kind !== "other" && value.isStockBoard }),
        ...(partNo && { partNo }),
        ...(description && { description }),
        ...own,
        ...amountsOf(value),
        ...(value.unitCode && { unitCode: value.unitCode }),
      });
      if (!saved) return;
      toast.success(`Added ${saved.value.partNo}`);
      onDone();
      onCreated?.(saved.value);
    },
  });

  const shared = useSharedForm(form, {
    record: editing ?? undefined,
    valuesOf,
    names: {
      unitCode: "Unit",
      lbPerMsf: "Basis weight",
      sheetCost: "Cost",
      minStock: "Minimum",
      maxStock: "Maximum",
      warehouseUse: "Used in our warehouse",
    },
  });
  useDirtyDialog(shared.dirty);
  return (
    <form.AppForm>
      <StockForm
        title={editing ? "Edit part" : "New part"}
        hint={
          editing ? (
            <>
              <span className="font-mono">{editing.partNo}</span>: description, unit, cost, the
              stock levels that drive re-ordering, and whether our warehouse uses it.
            </>
          ) : (
            "A board size, trim (offcuts kept to use again), a chipboard roll or a stocked item. Finished parts are added when their item is ordered."
          )
        }
        error={(editing ? update : create).error}
        onSave={() => form.handleSubmit()}
        onCancel={onDone}
        buttons={<form.SubmitButton>{editing ? "Save part" : "Add part"}</form.SubmitButton>}
      >
        {!editing && (
          <>
            <form.Field name="kind">
              {(field) => (
                <Field>
                  <FieldLabel>Type</FieldLabel>
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    className="w-full"
                    value={field.state.value}
                    onValueChange={(next) => {
                      const kind = KINDS.find(([k]) => k === next)?.[0];
                      if (!kind) return;
                      field.handleChange(kind);
                      form.setFieldValue("isStockBoard", kind === "board" || kind === "roll");
                    }}
                  >
                    {KINDS.map(([kind, label, Icon]) => (
                      <ToggleGroupItem
                        key={kind}
                        value={kind}
                        className="flex-1"
                        aria-label={label}
                      >
                        <Icon />
                        {label}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </Field>
              )}
            </form.Field>

            <form.Subscribe selector={(s) => s.values.kind}>
              {(kind) =>
                kind === "other" ? (
                  <Text name="partNo" label="Part no." placeholder="e.g. TAPE-48" />
                ) : kind === "roll" ? (
                  <>
                    <Text name="grade" label="Grade" placeholder="40pt chipboard" />
                    <div className="grid gap-5 sm:grid-cols-2">
                      <Amount
                        name="rollWidthIn"
                        reads="size"
                        label="Roll width (in)"
                        min={0}
                        step="any"
                      />
                      <Amount name="lbPerMsf" label="Basis weight (lb / MSF)" min={0} step="any" />
                    </div>
                    <Text
                      name="partNo"
                      label="Part no."
                      description="Leave blank to number it from the grade and width."
                    />
                  </>
                ) : (
                  <>
                    <MaterialField />
                    <div className="grid gap-5 sm:grid-cols-2">
                      <Text
                        name="deckle"
                        reads="size"
                        label="Width (in)"
                        placeholder="48.5"
                        inputMode="decimal"
                      />
                      <Text
                        name="chop"
                        reads="size"
                        label="Length (in)"
                        placeholder="62.75"
                        inputMode="decimal"
                      />
                    </div>
                    <Text
                      name="partNo"
                      label="Part no."
                      description={`Leave blank to number it from the grade and size in inches, e.g. ${kind === "trim" ? "TRIM ECT 32 C-24x30" : "ECT 32 C-48x96"}.`}
                    />
                  </>
                )
              }
            </form.Subscribe>
          </>
        )}

        <Text name="description" label="Description" />

        {editing?.kind === "roll" && (
          <Amount
            name="lbPerMsf"
            label="Basis weight (lb / MSF)"
            description="Turns the roll's weight into MSF and linear feet."
            min={0}
            step="any"
          />
        )}

        <div className="grid gap-5 sm:grid-cols-2">
          <UnitField />
          {showCost && (
            <form.Subscribe selector={(s) => s.values.kind}>
              {(kind) => (
                <Amount
                  name="sheetCost"
                  label={
                    kind === "other"
                      ? "Unit cost"
                      : kind === "roll"
                        ? "Cost per lb"
                        : "Cost per sheet"
                  }
                  min={0}
                  step="any"
                  placeholder="0.00"
                />
              )}
            </form.Subscribe>
          )}
          <Amount name="minStock" label="Minimum stock" min={0} step="any" placeholder="0" />
          <Amount name="reorderLevel" label="Re-order level" min={0} step="any" placeholder="0" />
          {editing?.kind === "finished" && (
            <Amount
              name="maxStock"
              label="Maximum stock"
              min={0}
              step="any"
              placeholder="No maximum"
            />
          )}
        </div>

        <div className="grid gap-3">
          <form.Subscribe selector={(s) => s.values.kind}>
            {(kind) =>
              kind === "board" && (
                <form.Field name="isStockBoard">
                  {(field) => (
                    <HintedTick
                      id="part-stock-board"
                      className="gap-3"
                      label="Stock sheet"
                      hint="Kept in stock for any job. Leave it unticked for a custom sheet, bought for one job."
                      checked={field.state.value}
                      onChange={field.handleChange}
                    />
                  )}
                </form.Field>
              )
            }
          </form.Subscribe>
          {editing && (
            <>
              <form.Field name="warehouseUse">
                {(field) => (
                  <HintedTick
                    id="part-warehouse-use"
                    className="gap-3"
                    label="Used in our warehouse"
                    hint="Our own warehouse team uses this stock. It lists under Warehouse use, and Used in warehouse takes it out of stock."
                    checked={field.state.value}
                    onChange={field.handleChange}
                  />
                )}
              </form.Field>
              <form.Field name="active">
                {(field) => (
                  <HintedTick
                    id="part-active"
                    className="gap-3"
                    label="Active"
                    hint="Inactive parts drop out of the stock list and pickers."
                    checked={field.state.value}
                    onChange={field.handleChange}
                  />
                )}
              </form.Field>
            </>
          )}
        </div>

        {shared.notice}
      </StockForm>
    </form.AppForm>
  );
}

function MaterialField() {
  const materials = useListed(stockMaterialsAtom);
  return (
    <Select
      name="materialId"
      label="Grade"
      placeholder={materials.length === 0 ? "No board grades set up" : "Choose a grade"}
      options={materials.map((m) => ({ value: String(m.id), label: materialOptionLabel(m) }))}
    />
  );
}

function UnitField() {
  const form = useForm();
  const units = useListed(unitCodesAtom);
  if (units.length === 0) return null;
  return (
    <Select
      name="unitCode"
      label="Unit"
      none="Each"
      options={unitsOnce(units, String(form.getFieldValue("unitCode"))).map((u) => ({
        value: u.code,
        label: unitChoice(u),
      }))}
    />
  );
}
