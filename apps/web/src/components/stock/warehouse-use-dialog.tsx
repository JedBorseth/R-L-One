import { poRefText, type StockPartKind } from "@rl-one/domain";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useListed } from "@/components/customers/code-choices";
import { DialogFor } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { formatNumber, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { partPalletsAtom, recordWarehouseUseAtom, stockKey } from "@/rpc/stock";
import { stockErrors } from "./rpc-errors";
import { movedOnPayload, stockDateProblem } from "./stock-date";
import { NoteField, StockDayField, StockForm, useBoxes } from "./stock-form";

/** The part the warehouse team took stock of. */
export interface WarehouseUsePart {
  readonly id: number;
  readonly partNo: string;
  readonly free: number;
  /** Board (trim) is taken by PO lot, not by pallet. */
  readonly kind?: StockPartKind;
}

/** Take free stock from the oldest pallet first unless a pallet is chosen. */
const OLDEST = "oldest";

/**
 * Used in warehouse: the quantity RL's own warehouse team took, from free stock oldest pallet
 * first or from a chosen pallet, with an optional note. It goes into the stock audit as
 * warehouse use, with who and when, apart from adjustments and shipments.
 */
export function WarehouseUseDialog({
  part,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly part: WarehouseUsePart | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={part} onClose={close} className="gap-0 p-0 sm:max-w-[480px]">
      {(chosen) => <WarehouseUseBody part={chosen} onDone={close} />}
    </DialogFor>
  );
}

function WarehouseUseBody({
  part,
  onDone,
}: {
  readonly part: WarehouseUsePart;
  readonly onDone: () => void;
}) {
  const save = useSave(recordWarehouseUseAtom, [stockKey], stockErrors);
  const free = useListed(partPalletsAtom(part.id)).filter((p) => p.worksOrderNo === null);
  const { values, box, pick } = useBoxes(() => ({
    quantity: "",
    palletId: OLDEST,
    movedOn: todayIso() as string,
    note: "",
  }));

  const take = async () => {
    const amount = Number(values.quantity.trim());
    if (!(Number.isFinite(amount) && amount > 0)) {
      return save.refuse("Enter how many the warehouse used.");
    }
    const chosen = free.find((p) => String(p.id) === values.palletId);
    const limit = chosen ? chosen.quantity : part.free;
    if (amount > limit) {
      return save.refuse(
        chosen
          ? `Pallet #${chosen.id} has ${formatNumber(chosen.quantity)}.`
          : `Only ${formatNumber(part.free)} free in stock.`,
      );
    }
    const dateProblem = stockDateProblem(values.movedOn);
    if (dateProblem) return save.refuse(dateProblem);
    const note = values.note.trim();
    const saved = await save.run({
      partId: part.id,
      quantity: amount,
      ...movedOnPayload(values.movedOn),
      ...(chosen && { palletId: chosen.id }),
      ...(note && { note }),
    });
    if (!saved) return;
    toast.success(`${formatNumber(amount)} ${part.partNo} used in warehouse`, {
      description: `Physical stock is now ${formatNumber(saved.value.physical)}.`,
    });
    onDone();
  };

  return (
    <StockForm
      title="Used in warehouse"
      hint={
        <>
          Take <span className="font-mono">{part.partNo}</span> out of stock for our own warehouse
          team. It is recorded as warehouse use, not as an adjustment or a shipment.{" "}
          {formatNumber(part.free)} free.
        </>
      }
      error={save.error}
      onSave={take}
      onCancel={onDone}
      save="Take out of stock"
      disabled={save.busy}
    >
      <InputField
        id="warehouse-use-quantity"
        label="Quantity used"
        inputMode="decimal"
        autoFocus
        placeholder="0"
        {...box("quantity")}
      />
      {free.length > 1 && (
        <FieldBox
          id="warehouse-use-pallet"
          label="Take from"
          hint="Stock held for a job is never taken."
        >
          <Choice
            {...pick("palletId")}
            options={[
              [OLDEST, part.kind === "board" ? "Oldest PO first" : "Oldest pallets first"],
              ...free.map(
                (p) =>
                  [
                    String(p.id),
                    part.kind === "board"
                      ? `${poRefText(p.poRef)} · ${formatNumber(p.quantity)} sheets`
                      : `Pallet #${p.id} · ${p.locationCode} · ${formatNumber(p.quantity)}`,
                  ] as const,
              ),
            ]}
            id="warehouse-use-pallet"
            className="w-full"
          />
        </FieldBox>
      )}
      <StockDayField id="warehouse-use-date" {...box("movedOn")} />
      <NoteField
        id="warehouse-use-note"
        label="Note (optional)"
        placeholder="e.g. Packing bench"
        {...box("note")}
      />
    </StockForm>
  );
}
