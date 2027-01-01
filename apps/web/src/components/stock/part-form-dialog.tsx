import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { materialOptionLabel, type StockPart, unitsOnce } from "@rl-one/domain";
import { parseInches } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CylinderIcon, LayersIcon, PackageIcon, ScissorsIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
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
import { Field, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import {
  createPartAtom,
  stockKey,
  stockMaterialsAtom,
  unitCodesAtom,
  updatePartAtom,
} from "@/rpc/stock";
import { mutationErrorMessage } from "./rpc-errors";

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
  maxStock: optionalAmount,
  active: Schema.Boolean,
  warehouseUse: Schema.Boolean,
});

/** What the form adds: board sheets, trim (board offcuts), a roll or another item. */
type PartFormKind = "board" | "trim" | "other" | "roll";

interface PartFormValues {
  kind: PartFormKind;
  partNo: string;
  description: string;
  materialId: string;
  deckle: string;
  chop: string;
  grade: string;
  rollWidthIn: number | undefined;
  lbPerMsf: number | undefined;
  unitCode: string;
  isStockBoard: boolean;
  sheetCost: number | undefined;
  minStock: number | undefined;
  reorderLevel: number | undefined;
  /** Finished parts only. */
  maxStock: number | undefined;
  active: boolean;
  /** Used in our warehouse: the warehouse team uses this stock (Used in warehouse). */
  warehouseUse: boolean;
}

/** A sheet size typed in inches ("48 1/2", "48.5") as sixteenths; null when unreadable. */
const toSixteenths = (text: string): number | null => {
  const inches = parseInches(text);
  return Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : null;
};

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
  return (
    <Dialog open={mode !== null} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[520px]">
        {mode && (
          <PartFormBody mode={mode} onDone={() => onOpenChange(false)} onCreated={onCreated} />
        )}
      </DialogContent>
    </Dialog>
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
  const create = useAtomSet(createPartAtom, { mode: "promiseExit" });
  const update = useAtomSet(updatePartAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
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
    ...(showCost && value.sheetCost !== undefined ? { sheetCost: value.sheetCost } : {}),
    ...(value.minStock !== undefined ? { minStock: value.minStock } : {}),
    ...(value.reorderLevel !== undefined ? { reorderLevel: value.reorderLevel } : {}),
  });
  const changesOf = (part: StockPart, value: PartFormValues) => ({
    ...(part.kind === "finished" ? { maxStock: value.maxStock ? value.maxStock : null } : {}),
    description: value.description.trim(),
    ...(part.isTrim ? {} : { isStockBoard: value.isStockBoard }),
    active: value.active,
    warehouseUse: value.warehouseUse,
    ...(part.kind === "roll" && value.lbPerMsf ? { lbPerMsf: value.lbPerMsf } : {}),
    ...(value.unitCode ? { unitCode: value.unitCode } : {}),
    ...amountsOf(value),
  });

  const form = usePartForm(defaultValues, async (value) => {
    setServerError(null);
    if (editing) {
      const exit = await update({
        payload: { id: editing.id, ...shared.changes((v) => changesOf(editing, v)) },
        reactivityKeys: [stockKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Saved ${exit.value.partNo}`);
        onDone();
      } else {
        shared.refused();
        setServerError(mutationErrorMessage(exit.cause));
      }
      return;
    }

    const partNo = value.partNo.trim();
    const description = value.description.trim();
    let board = {};
    if (value.kind === "board" || value.kind === "trim") {
      const deckle16ths = toSixteenths(value.deckle);
      const chop16ths = toSixteenths(value.chop);
      if (!value.materialId) return setServerError("Choose the board grade.");
      if (deckle16ths === null) return setServerError("Enter the width in inches, e.g. 48.5.");
      if (chop16ths === null) return setServerError("Enter the length in inches, e.g. 62.75.");
      board = { materialId: Number(value.materialId), deckle16ths, chop16ths };
    } else if (value.kind === "roll") {
      if (!value.grade.trim()) return setServerError("Enter the grade, e.g. 40pt chipboard.");
      if (!value.rollWidthIn) return setServerError("Enter the roll width in inches.");
      if (!value.lbPerMsf) return setServerError("Enter the basis weight, lb per MSF.");
      board = {
        grade: value.grade.trim(),
        rollWidthIn: value.rollWidthIn,
        lbPerMsf: value.lbPerMsf,
      };
    } else if (partNo === "") {
      return setServerError("Enter a part number.");
    }
    const exit = await create({
      payload: {
        kind: value.kind === "trim" ? "board" : value.kind,
        ...(value.kind === "trim"
          ? { isTrim: true, isStockBoard: false }
          : { isStockBoard: value.kind !== "other" && value.isStockBoard }),
        ...(partNo ? { partNo } : {}),
        ...(description ? { description } : {}),
        ...board,
        ...amountsOf(value),
        ...(value.unitCode ? { unitCode: value.unitCode } : {}),
      },
      reactivityKeys: [stockKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(`Added ${exit.value.partNo}`);
      onDone();
      onCreated?.(exit.value);
    } else {
      setServerError(mutationErrorMessage(exit.cause));
    }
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
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>{editing ? "Edit part" : "New part"}</DialogTitle>
        <DialogDescription>
          {editing ? (
            <>
              <span className="font-mono">{editing.partNo}</span>: description, unit, cost, the
              stock levels that drive re-ordering, and whether our warehouse uses it.
            </>
          ) : (
            "A board size, trim (offcuts kept to use again), a chipboard roll or a stocked item. Finished parts are added when their item is ordered."
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-5 px-6 py-5">
        {!editing && (
          <form.Field name="kind">
            {(field) => (
              <Field>
                <FieldLabel>Type</FieldLabel>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  className="w-full"
                  value={field.state.value}
                  onValueChange={(v) => {
                    if (v !== "board" && v !== "trim" && v !== "other" && v !== "roll") return;
                    field.handleChange(v);
                    form.setFieldValue("isStockBoard", v === "board" || v === "roll");
                  }}
                >
                  <ToggleGroupItem value="board" className="flex-1" aria-label="Board">
                    <LayersIcon />
                    Board
                  </ToggleGroupItem>
                  <ToggleGroupItem value="trim" className="flex-1" aria-label="Trim (offcut)">
                    <ScissorsIcon />
                    Trim (offcut)
                  </ToggleGroupItem>
                  <ToggleGroupItem value="roll" className="flex-1" aria-label="Roll">
                    <CylinderIcon />
                    Roll
                  </ToggleGroupItem>
                  <ToggleGroupItem value="other" className="flex-1" aria-label="Other item">
                    <PackageIcon />
                    Other item
                  </ToggleGroupItem>
                </ToggleGroup>
              </Field>
            )}
          </form.Field>
        )}

        <form.Subscribe selector={(s) => s.values.kind}>
          {(kind) =>
            !editing && (kind === "board" || kind === "trim") ? (
              <>
                <MaterialField form={form} />
                <div className="grid gap-5 sm:grid-cols-2">
                  <form.AppField name="deckle">
                    {(f) => (
                      <f.TextField
                        reads="size"
                        label="Width (in)"
                        placeholder="48.5"
                        inputMode="decimal"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="chop">
                    {(f) => (
                      <f.TextField
                        reads="size"
                        label="Length (in)"
                        placeholder="62.75"
                        inputMode="decimal"
                      />
                    )}
                  </form.AppField>
                </div>
                <form.AppField name="partNo">
                  {(f) => (
                    <f.TextField
                      label="Part no."
                      description={
                        kind === "trim"
                          ? "Leave blank to number it from the grade and size in inches, e.g. TRIM ECT 32 C-24x30."
                          : "Leave blank to number it from the grade and size in inches, e.g. ECT 32 C-48x96."
                      }
                    />
                  )}
                </form.AppField>
              </>
            ) : !editing && kind === "roll" ? (
              <>
                <form.AppField name="grade">
                  {(f) => <f.TextField label="Grade" placeholder="40pt chipboard" />}
                </form.AppField>
                <div className="grid gap-5 sm:grid-cols-2">
                  <form.AppField name="rollWidthIn">
                    {(f) => (
                      <f.NumberField reads="size" label="Roll width (in)" min={0} step="any" />
                    )}
                  </form.AppField>
                  <form.AppField name="lbPerMsf">
                    {(f) => <f.NumberField label="Basis weight (lb / MSF)" min={0} step="any" />}
                  </form.AppField>
                </div>
                <form.AppField name="partNo">
                  {(f) => (
                    <f.TextField
                      label="Part no."
                      description="Leave blank to number it from the grade and width."
                    />
                  )}
                </form.AppField>
              </>
            ) : !editing ? (
              <form.AppField name="partNo">
                {(f) => <f.TextField label="Part no." placeholder="e.g. TAPE-48" />}
              </form.AppField>
            ) : null
          }
        </form.Subscribe>

        <form.AppField name="description">
          {(f) => <f.TextField label="Description" />}
        </form.AppField>

        {editing?.kind === "roll" && (
          <form.AppField name="lbPerMsf">
            {(f) => (
              <f.NumberField
                label="Basis weight (lb / MSF)"
                description="Turns the roll's weight into MSF and linear feet."
                min={0}
                step="any"
              />
            )}
          </form.AppField>
        )}

        <div className="grid gap-5 sm:grid-cols-2">
          <UnitField form={form} />
          {showCost && (
            <form.Subscribe selector={(s) => s.values.kind}>
              {(kind) => (
                <form.AppField name="sheetCost">
                  {(f) => (
                    <f.NumberField
                      label={
                        kind === "board" || kind === "trim"
                          ? "Cost per sheet"
                          : kind === "roll"
                            ? "Cost per lb"
                            : "Unit cost"
                      }
                      min={0}
                      step="any"
                      placeholder="0.00"
                    />
                  )}
                </form.AppField>
              )}
            </form.Subscribe>
          )}
          <form.AppField name="minStock">
            {(f) => <f.NumberField label="Minimum stock" min={0} step="any" placeholder="0" />}
          </form.AppField>
          <form.AppField name="reorderLevel">
            {(f) => <f.NumberField label="Re-order level" min={0} step="any" placeholder="0" />}
          </form.AppField>
          {editing?.kind === "finished" && (
            <form.AppField name="maxStock">
              {(f) => (
                <f.NumberField label="Maximum stock" min={0} step="any" placeholder="No maximum" />
              )}
            </form.AppField>
          )}
        </div>

        <div className="grid gap-3">
          <form.Subscribe selector={(s) => s.values.kind}>
            {(kind) =>
              kind === "board" ? (
                <form.Field name="isStockBoard">
                  {(field) => (
                    <CheckRow
                      id="part-stock-board"
                      label="Stock sheet"
                      hint="Kept in stock for any job. Leave it unticked for a custom sheet, bought for one job."
                      checked={field.state.value}
                      onChange={field.handleChange}
                    />
                  )}
                </form.Field>
              ) : null
            }
          </form.Subscribe>
          {editing && (
            <form.Field name="warehouseUse">
              {(field) => (
                <CheckRow
                  id="part-warehouse-use"
                  label="Used in our warehouse"
                  hint="Our own warehouse team uses this stock. It lists under Warehouse use, and Used in warehouse takes it out of stock."
                  checked={field.state.value}
                  onChange={field.handleChange}
                />
              )}
            </form.Field>
          )}
          {editing && (
            <form.Field name="active">
              {(field) => (
                <CheckRow
                  id="part-active"
                  label="Active"
                  hint="Inactive parts drop out of the stock list and pickers."
                  checked={field.state.value}
                  onChange={field.handleChange}
                />
              )}
            </form.Field>
          )}
        </div>

        {shared.notice}
        <Refusal message={serverError} />
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>{editing ? "Save part" : "Add part"}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

function usePartForm(
  defaultValues: PartFormValues,
  onSubmit: (value: PartFormValues) => Promise<void>,
) {
  return useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(PartFormSchema) },
    onSubmit: ({ value }) => onSubmit(value),
  });
}

type PartForm = ReturnType<typeof usePartForm>;

function MaterialField({ form }: { readonly form: PartForm }) {
  const materials = AsyncResult.getOrElse(useAtomValue(stockMaterialsAtom), () => []);
  return (
    <form.AppField name="materialId">
      {(f) => (
        <f.SelectField
          label="Grade"
          placeholder={materials.length === 0 ? "No board grades set up" : "Choose a grade"}
          options={materials.map((m) => ({
            value: String(m.id),
            label: materialOptionLabel(m),
          }))}
        />
      )}
    </form.AppField>
  );
}

function UnitField({ form }: { readonly form: PartForm }) {
  const units = AsyncResult.getOrElse(useAtomValue(unitCodesAtom), () => []);
  if (units.length === 0) return null;
  return (
    <form.AppField name="unitCode">
      {(f) => (
        <f.SelectField
          label="Unit"
          placeholder="Each"
          options={unitsOnce(units, form.getFieldValue("unitCode")).map((u) => ({
            value: u.code,
            label: u.description ? `${u.code} · ${u.description}` : u.code,
          }))}
        />
      )}
    </form.AppField>
  );
}

function CheckRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <div className="grid gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
    </div>
  );
}
