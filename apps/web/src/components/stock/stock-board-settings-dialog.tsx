import { bandPrice, type StockBoardLine } from "@rl-one/domain";
import { useId } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { DialogButtons, DialogFor, DialogHead } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { fillsBox } from "@/lib/fills-box";
import { formatNumber } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { purchasingKey } from "@/rpc/purchasing";
import { setStockBoardSettingsAtom, stockKey } from "@/rpc/stock";
import { MsfInput, StockSheetPrice } from "./stock-board-review";
import { useBoxes } from "./stock-form";

const NUMBER = /^\s*\d+(\.\d+)?\s*$/;

/** The standard order's supplier select: the size's usual supplier. */
const USUAL = "usual";

const blankOr = (v: string) => (v.trim() === "" ? null : Number(v));

/**
 * A stock sheet size's re-order settings: minimum and re-order level (with the levels its usage
 * suggests), the weeks of cover to order and the most to hold, and sheets per bundle.
 */
export function StockBoardSettingsDialog({
  line,
  onOpenChange,
}: {
  readonly line: StockBoardLine | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={line} onClose={close} className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
      {(chosen) => <SettingsForm line={chosen} onDone={close} />}
    </DialogFor>
  );
}

function SettingsForm({
  line,
  onDone,
}: {
  readonly line: StockBoardLine;
  readonly onDone: () => void;
}) {
  const id = useId();
  const save = useSave(setStockBoardSettingsAtom, [stockKey, purchasingKey]);
  const { values, put, box, pick } = useBoxes({
    min: String(line.minStock),
    reorder: String(line.reorderLevel),
    cover: String(line.ownCoverWeeks ?? ""),
    max: String(line.ownMaxCoverWeeks ?? ""),
    bundle: String(line.orderMultiple ?? ""),
    standardSheets: line.standardOrderSheets ?? undefined,
    standardSupplier: line.standardOrderSupplierCode ?? USUAL,
  });
  const { min, reorder, cover, max, standardSheets, standardSupplier } = values;
  const suggested = line.suggestedMinStock !== null && line.suggestedReorderLevel !== null;
  const showMoney = useAccess().can("costs.view");
  const standardCode = standardSupplier === USUAL ? line.supplierCode : standardSupplier;
  const standardOption = line.suppliers.find((s) => s.supplierCode === standardCode);
  const usual = line.suppliers.find((s) => s.supplierCode === line.supplierCode);

  const submit = async () => {
    for (const [label, value, optional] of [
      ["minimum", min, false],
      ["re-order level", reorder, false],
      ["weeks to order", cover, true],
      ["most weeks of cover", max, true],
      ["sheets per bundle", values.bundle, true],
    ] as const) {
      if (!(optional && value.trim() === "") && !NUMBER.test(value)) {
        return save.refuse(
          `Enter the ${label} as a number${optional ? ", or leave it blank" : ""}.`,
        );
      }
    }
    const bundle = blankOr(values.bundle);
    if (bundle !== null && (!Number.isInteger(bundle) || bundle < 1)) {
      return save.refuse("Enter the sheets per bundle as a whole number.");
    }
    if (
      standardSheets !== undefined &&
      (!Number.isInteger(standardSheets) || !(standardSheets > 0))
    ) {
      return save.refuse(
        "Enter the standard order as a whole number of sheets, or leave it blank for none.",
      );
    }
    const saved = await save.run({
      partId: line.partId,
      minStock: Number(min),
      reorderLevel: Number(reorder),
      coverWeeks: blankOr(cover),
      maxCoverWeeks: blankOr(max),
      orderMultiple: bundle,
      standardOrderSheets: standardSheets ?? null,
      standardOrderSupplierCode: standardSupplier === USUAL ? null : standardSupplier,
    });
    if (!saved) return;
    toast.success(`Re-order settings for ${line.grade} saved`);
    onDone();
  };

  return (
    <>
      <DialogHead title="Re-order settings">
        {line.grade} · {line.partNo}. Uses {formatNumber(line.usage.weeklySheets)} sheets a week
        over the last 13 weeks.
      </DialogHead>
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            id={`${id}-min`}
            label="Minimum (sheets)"
            inputMode="numeric"
            {...box("min")}
          />
          <InputField
            id={`${id}-reorder`}
            label="Re-order level (sheets)"
            inputMode="numeric"
            {...box("reorder")}
          />
        </div>
        {suggested ? (
          <div className="bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm">
            <span>
              From usage: minimum {formatNumber(line.suggestedMinStock!)}, re-order level{" "}
              {formatNumber(line.suggestedReorderLevel!)}
            </span>
            <Button
              variant="outline"
              size="sm"
              {...fillsBox}
              onClick={() =>
                put({
                  min: String(line.suggestedMinStock),
                  reorder: String(line.suggestedReorderLevel),
                })
              }
            >
              Use these
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            No board of this size issued in the last 52 weeks, so there is no usage to suggest
            levels from.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <InputField
            id={`${id}-cover`}
            label="Weeks to order"
            hint="On top of the lead time; blank for the supplier's."
            inputMode="decimal"
            placeholder={formatNumber(line.coverWeeks)}
            {...box("cover")}
          />
          <InputField
            id={`${id}-max`}
            label="Most weeks of cover"
            hint="An order past it is flagged."
            inputMode="decimal"
            placeholder={formatNumber(line.maxCoverWeeks)}
            {...box("max")}
          />
          <InputField
            id={`${id}-bundle`}
            label="Sheets per bundle"
            hint="Suggestions round up to it."
            inputMode="numeric"
            placeholder="None"
            {...box("bundle")}
          />
        </div>
        <fieldset className="grid gap-3 border-t pt-4" aria-label="Standard order">
          <legend className="text-sm font-medium">Standard order</legend>
          <p className="text-muted-foreground -mt-1 text-sm">
            What is usually ordered of this size. Re-ordering it starts from this; blank for none.
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            <FieldBox id={`${id}-std-sheets`} label="Sheets">
              <Input
                id={`${id}-std-sheets`}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                className="tabular"
                placeholder="None"
                value={standardSheets ?? ""}
                onChange={(e) =>
                  put({
                    standardSheets: e.target.value === "" ? undefined : e.target.valueAsNumber,
                  })
                }
              />
            </FieldBox>
            <FieldBox id={`${id}-std-msf`} label="MSF">
              <MsfInput
                id={`${id}-std-msf`}
                sheets={standardSheets}
                sheetFt2={line.sheetFt2}
                orderMultiple={line.orderMultiple}
                onSheets={(sheets) => put({ standardSheets: sheets })}
                label="Standard order MSF"
              />
            </FieldBox>
            <FieldBox id={`${id}-std-supplier`} label="Supplier">
              <Choice
                {...pick("standardSupplier")}
                options={[
                  [USUAL, <>Usual{usual ? ` (${usual.supplierName})` : ""}</>],
                  ...line.suppliers.map((s) => [s.supplierCode, s.supplierName] as const),
                  standardSupplier !== USUAL &&
                    !line.suppliers.some((s) => s.supplierCode === standardSupplier) &&
                    standardSupplier,
                ]}
                id={`${id}-std-supplier`}
                className="w-full"
              />
            </FieldBox>
          </div>
          {showMoney && standardSheets !== undefined && standardSheets > 0 && (
            <div className="bg-muted/50 rounded-lg px-3 py-2" data-testid="standard-order-price">
              <StockSheetPrice
                sheets={standardSheets}
                sheetFt2={line.sheetFt2}
                pricePerMsf={
                  standardOption
                    ? bandPrice(standardOption.bands, standardSheets * line.sheetFt2)
                    : null
                }
                currency={standardOption}
                priceBook={standardOption?.priceBook}
              />
            </div>
          )}
        </fieldset>
        <Refusal message={save.error} plain />
      </div>
      <DialogButtons
        onCancel={onDone}
        locked={save.busy}
        save="Save"
        busy={save.busy}
        onSave={submit}
      />
    </>
  );
}
