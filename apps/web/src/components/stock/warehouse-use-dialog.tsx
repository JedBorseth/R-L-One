import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { poRefText, type StockCategory, type StockPartKind } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatNumber, todayIso } from "@/lib/format";
import { partPalletsAtom, recordWarehouseUseAtom, stockKey } from "@/rpc/stock";
import { mutationErrorMessage } from "./rpc-errors";
import { movedOnPayload, STOCK_DATE_HINT, stockDateProblem } from "./stock-date";

/** The part the warehouse team took stock of. */
export interface WarehouseUsePart {
  readonly id: number;
  readonly partNo: string;
  readonly free: number;
  /** Board (trim) is taken by PO lot, not by pallet. */
  readonly kind?: StockPartKind;
}

/**
 * Who sees Used in warehouse on a part: stock boxes (Finish stock), trim (pallet bases and
 * shrouding) and any part marked as used in our warehouse.
 */
export const offersWarehouseUse = (part: {
  readonly category: StockCategory;
  readonly warehouseUse: boolean;
}) => part.warehouseUse || part.category === "finishedStock" || part.category === "trim";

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
  return (
    <Dialog open={part !== null} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[480px]">
        {part && <WarehouseUseBody part={part} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function WarehouseUseBody({
  part,
  onDone,
}: {
  readonly part: WarehouseUsePart;
  readonly onDone: () => void;
}) {
  const record = useAtomSet(recordWarehouseUseAtom, { mode: "promiseExit" });
  const pallets = AsyncResult.getOrElse(useAtomValue(partPalletsAtom(part.id)), () => []);
  const free = pallets.filter((p) => p.worksOrderNo === null);
  const [quantity, setQuantity] = useState("");
  const [palletId, setPalletId] = useState(OLDEST);
  const [movedOn, setMovedOn] = useState<string>(todayIso);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setError(null);
    const amount = Number(quantity.trim());
    if (quantity.trim() === "" || !Number.isFinite(amount) || amount <= 0) {
      setError("Enter how many the warehouse used.");
      return;
    }
    const chosen = free.find((p) => String(p.id) === palletId);
    const limit = chosen ? chosen.quantity : part.free;
    if (amount > limit) {
      setError(
        chosen
          ? `Pallet #${chosen.id} has ${formatNumber(chosen.quantity)}.`
          : `Only ${formatNumber(part.free)} free in stock.`,
      );
      return;
    }
    const dateProblem = stockDateProblem(movedOn);
    if (dateProblem) {
      setError(dateProblem);
      return;
    }
    setSaving(true);
    const exit = await record({
      payload: {
        partId: part.id,
        quantity: amount,
        ...movedOnPayload(movedOn),
        ...(chosen ? { palletId: chosen.id } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: [stockKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${formatNumber(amount)} ${part.partNo} used in warehouse`, {
        description: `Physical stock is now ${formatNumber(exit.value.physical)}.`,
      });
      onDone();
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <form onSubmit={submits(save)}>
      <DialogHead framed title="Used in warehouse">
        Take <span className="font-mono">{part.partNo}</span> out of stock for our own warehouse
        team. It is recorded as warehouse use, not as an adjustment or a shipment.{" "}
        {formatNumber(part.free)} free.
      </DialogHead>

      <div className="grid gap-5 px-6 py-5">
        <InputField
          id="warehouse-use-quantity"
          label="Quantity used"
          inputMode="decimal"
          autoFocus
          placeholder="0"
          value={quantity}
          onValue={setQuantity}
        />
        {free.length > 1 && (
          <Field>
            <FieldLabel htmlFor="warehouse-use-pallet">Take from</FieldLabel>
            <Choice
              value={palletId}
              onChange={setPalletId}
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
            <FieldDescription>Stock held for a job is never taken.</FieldDescription>
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="warehouse-use-date">Date</FieldLabel>
          <Input
            id="warehouse-use-date"
            type="date"
            className="w-40"
            max={todayIso()}
            value={movedOn}
            onChange={(e) => setMovedOn(e.target.value)}
          />
          <ClosedDateNote date={movedOn} />
          <FieldDescription>{STOCK_DATE_HINT}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="warehouse-use-note">Note (optional)</FieldLabel>
          <Textarea
            id="warehouse-use-note"
            rows={2}
            placeholder="e.g. Packing bench"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <Refusal message={error} />
      </div>

      <DialogButtons framed onCancel={onDone} save="Take out of stock" disabled={saving} />
    </form>
  );
}
