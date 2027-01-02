import type { StockTransferResult } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { PrinterIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { productionKey } from "@/rpc/production";
import { splitPalletAtom, stockKey } from "@/rpc/stock";
import { LoadTagLink } from "./load-tag-link";
import { stockErrors } from "./rpc-errors";

/** The finished pallet being split. */
export interface SplitPalletTarget {
  readonly id: number;
  readonly partNo: string;
  readonly quantity: number;
  /** The job whose load tags the pallet prints from; null when none. */
  readonly jobNo: number | null;
}

/**
 * Split a finished pallet: the boxes taken off go onto a new pallet with the same job, hold,
 * location and cost, and the rest stays on the original. Both then need a new load tag.
 */
export function SplitPalletDialog({
  pallet,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly pallet: SplitPalletTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={pallet} onClose={close} className="gap-0 p-0 sm:max-w-[480px]">
      {(chosen) => <SplitPalletBody pallet={chosen} onDone={close} />}
    </DialogFor>
  );
}

function SplitPalletBody({
  pallet,
  onDone,
}: {
  readonly pallet: SplitPalletTarget;
  readonly onDone: () => void;
}) {
  const save = useSave(splitPalletAtom, [stockKey, productionKey], stockErrors);
  const [quantity, setQuantity] = useState("");
  const [done, setDone] = useState<StockTransferResult | null>(null);

  const split = async () => {
    const amount = Number(quantity.trim());
    if (!(Number.isFinite(amount) && amount > 0)) {
      return save.refuse("Enter how many boxes come off the pallet.");
    }
    if (amount >= pallet.quantity) {
      return save.refuse(
        `The pallet has ${formatNumber(pallet.quantity)}: split off fewer than that.`,
      );
    }
    const saved = await save.run({ palletId: pallet.id, quantity: amount });
    if (!saved) return;
    const { from, to } = saved.value;
    toast.success(`Pallet #${pallet.id} split`, {
      description: `${formatNumber(from.quantity)} stay on #${from.id}; ${formatNumber(to.quantity)} on new pallet #${to.id}.`,
    });
    setDone(saved.value);
  };

  if (done) {
    const jobNo = done.from.jobNo ?? pallet.jobNo;
    return (
      <div>
        <DialogHead framed title="Pallet split">
          {formatNumber(done.from.quantity)} stay on pallet #{done.from.id} and{" "}
          {formatNumber(done.to.quantity)} are on new pallet #{done.to.id}. Print a new load tag for
          each, so the counts on the tags are right.
        </DialogHead>
        <DialogButtons framed onCancel={onDone} cancel="Close">
          {jobNo === null ? (
            <LoadTagLink palletIds={[done.from.id, done.to.id]}>Print both load tags</LoadTagLink>
          ) : (
            <Button asChild>
              <Link
                to="/production/$woNo/labels"
                params={{ woNo: String(jobNo) }}
                search={{ pallets: `${done.from.id},${done.to.id}` }}
              >
                <PrinterIcon />
                Print both load tags
              </Link>
            </Button>
          )}
        </DialogButtons>
      </div>
    );
  }

  return (
    <form onSubmit={submits(split)}>
      <DialogHead framed title={`Split pallet #${pallet.id}`}>
        <span className="font-mono">{pallet.partNo}</span>: {formatNumber(pallet.quantity)} on the
        pallet. Enter how many come off onto a new pallet; the rest stays on this one.
      </DialogHead>
      <div className="grid gap-5 px-6 py-5">
        <InputField
          label="Boxes coming off"
          hint="Both pallets keep the same job, customer hold and location. To ship part of a pallet you don't need to split it first: the BOL takes what ships and the rest stays on it."
          inputMode="decimal"
          autoFocus
          placeholder="0"
          value={quantity}
          onValue={setQuantity}
        />
        <Refusal message={save.error} />
      </div>
      <DialogButtons framed onCancel={onDone} save="Split pallet" busy={save.busy} />
    </form>
  );
}
