import { useAtomSet } from "@effect/atom-react";
import type { StockTransferResult } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { PrinterIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/format";
import { productionKey } from "@/rpc/production";
import { splitPalletAtom, stockKey } from "@/rpc/stock";
import { LoadTagLink } from "./load-tag-link";
import { mutationErrorMessage } from "./rpc-errors";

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
 * location and cost, and the rest stays on the original. Both then need a new load tag, which
 * the dialog offers to print.
 */
export function SplitPalletDialog({
  pallet,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly pallet: SplitPalletTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={pallet !== null} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[480px]">
        {pallet && <SplitPalletBody pallet={pallet} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SplitPalletBody({
  pallet,
  onDone,
}: {
  readonly pallet: SplitPalletTarget;
  readonly onDone: () => void;
}) {
  const split = useAtomSet(splitPalletAtom, { mode: "promiseExit" });
  const [quantity, setQuantity] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<StockTransferResult | null>(null);

  const save = async () => {
    setError(null);
    const amount = Number(quantity.trim());
    if (quantity.trim() === "" || !Number.isFinite(amount) || amount <= 0) {
      setError("Enter how many boxes come off the pallet.");
      return;
    }
    if (amount >= pallet.quantity) {
      setError(`The pallet has ${formatNumber(pallet.quantity)}: split off fewer than that.`);
      return;
    }
    setSaving(true);
    const exit = await split({
      payload: { palletId: pallet.id, quantity: amount },
      reactivityKeys: [stockKey, productionKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Pallet #${pallet.id} split`, {
        description: `${formatNumber(exit.value.from.quantity)} stay on #${exit.value.from.id}; ${formatNumber(exit.value.to.quantity)} on new pallet #${exit.value.to.id}.`,
      });
      setDone(exit.value);
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  if (done) {
    const jobNo = done.from.jobNo ?? pallet.jobNo;
    return (
      <div>
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle>Pallet split</DialogTitle>
          <DialogDescription>
            {formatNumber(done.from.quantity)} stay on pallet #{done.from.id} and{" "}
            {formatNumber(done.to.quantity)} are on new pallet #{done.to.id}. Print a new load tag
            for each, so the counts on the tags are right.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="bg-muted/30 border-t px-6 py-4">
          <Button type="button" variant="ghost" onClick={onDone}>
            Close
          </Button>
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
        </DialogFooter>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Split pallet #{pallet.id}</DialogTitle>
        <DialogDescription>
          <span className="font-mono">{pallet.partNo}</span>: {formatNumber(pallet.quantity)} on the
          pallet. Enter how many come off onto a new pallet; the rest stays on this one.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-5 px-6 py-5">
        <Field>
          <FieldLabel htmlFor="split-quantity">Boxes coming off</FieldLabel>
          <Input
            id="split-quantity"
            inputMode="decimal"
            autoFocus
            placeholder="0"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
          <FieldDescription>
            Both pallets keep the same job, customer hold and location. To ship part of a pallet you
            don't need to split it first: the BOL takes what ships and the rest stays on it.
          </FieldDescription>
        </Field>
        <Refusal message={error} />
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Split pallet
        </Button>
      </DialogFooter>
    </form>
  );
}
