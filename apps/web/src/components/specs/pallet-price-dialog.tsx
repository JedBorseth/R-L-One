import { useAtomSet } from "@effect/atom-react";
import type { SpecDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { describeExit } from "@/lib/errors";
import { readPalletPrice } from "@/lib/pallet-charge";
import { setSpecPalletPriceMutation, specsKey } from "@/rpc/specs";

/**
 * What each pallet of the item costs the customer. Set in place at any status, like the minimum
 * order values: orders already entered keep the price they took.
 */
export function PalletPriceDialog({
  spec,
  open,
  onOpenChange,
}: {
  readonly spec: SpecDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Price per pallet</DialogTitle>
          <DialogDescription>
            Charged on its own, not in the item's price. New orders take it; orders already entered
            keep theirs. Each invoice bills the pallets that really shipped.
          </DialogDescription>
        </DialogHeader>
        {open && <PalletPriceForm spec={spec} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PalletPriceForm({
  spec,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}) {
  const id = useId();
  const save = useAtomSet(setSpecPalletPriceMutation, { mode: "promiseExit" });
  const [text, setText] = useState(spec.palletPrice === null ? "" : String(spec.palletPrice));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const palletPrice = readPalletPrice(text);

  const submit = async () => {
    if (palletPrice === undefined) return;
    setPending(true);
    setError(null);
    const exit = await save({
      payload: { specNo: spec.specNo, versionNo: spec.versionNo, palletPrice },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success("Price per pallet saved");
      onDone();
    } else setError(describeExit(exit));
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>Price per pallet ($)</Label>
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          className="w-36 text-right"
          aria-invalid={palletPrice === undefined || undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <p className="text-muted-foreground text-xs">
          0 for free pallets. Blank for no pallet charge.
        </p>
      </div>
      {error && <p className="text-critical-ink text-sm">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || palletPrice === undefined}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
