import { useAtomSet } from "@effect/atom-react";
import type { SalesOrderLine } from "@rl-one/domain";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { usePriceUnits } from "@/hooks/use-price-units";
import { describeExit } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import { rollBackOrderLinePricesAtom, salesOrdersKey } from "@/rpc/orders";
import { priceIncreasesKey } from "@/rpc/price-increases";

/**
 * Puts order lines back to their price before the customer increase they carry: the
 * exception the owner makes for one or several orders after an increase took effect
 * (go-live questionnaire Q7). The reason, who and when are kept on each line.
 */
export function RollBackDialog({
  lines,
  open,
  onOpenChange,
  onDone,
}: {
  readonly lines: ReadonlyArray<SalesOrderLine>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone?: () => void;
}) {
  const rollBack = useAtomSet(rollBackOrderLinePricesAtom, { mode: "promiseExit" });
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonId = useId();
  const { unitPrice } = usePriceUnits();
  const increases = [...new Set(lines.map((l) => l.priceIncreaseName).filter(Boolean))];

  const close = (next: boolean) => {
    if (pending) return;
    if (!next) {
      setReason("");
      setError(null);
    }
    onOpenChange(next);
  };

  const confirm = async () => {
    const [first, ...rest] = lines.map((l) => l.id);
    if (first === undefined) return;
    setPending(true);
    setError(null);
    const exit = await rollBack({
      payload: { lineIds: [first, ...rest], reason: reason.trim() },
      reactivityKeys: [salesOrdersKey, priceIncreasesKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        lines.length === 1
          ? `Line ${lines[0]!.lineNo} of order ${lines[0]!.orderNo} is back to its old price`
          : `${formatInteger(lines.length)} lines are back to their old prices`,
      );
      setReason("");
      onOpenChange(false);
      onDone?.();
      return;
    }
    setError(describeExit(exit));
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Roll back to the old price?</DialogTitle>
          <DialogDescription>
            {increases.length > 0
              ? `Undoes "${increases.join('", "')}" on `
              : "Undoes the increase on "}
            {lines.length === 1 ? "this line" : `these ${formatInteger(lines.length)} lines`} only,
            as an exception. The price list and other orders keep the new prices.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
          {lines.map((l) => (
            <li key={l.id} className="flex justify-between gap-3">
              <span>
                Order {l.orderNo} line {l.lineNo} · {l.partNo}
              </span>
              <span className="tabular">
                {l.price === null ? "—" : unitPrice(l.price, l.priceUnitCode, l)} →{" "}
                <strong>
                  {l.price === null
                    ? "—"
                    : unitPrice(l.preIncreasePrice ?? l.price, l.priceUnitCode, l)}
                </strong>
              </span>
            </li>
          ))}
        </ul>
        <div className="space-y-1.5">
          <Label htmlFor={reasonId}>Reason</Label>
          <Textarea
            id={reasonId}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why this order keeps the old price"
            rows={2}
          />
        </div>
        {error && <p className="text-critical-ink text-sm">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={confirm}
            disabled={pending || reason.trim() === "" || lines.length === 0}
          >
            {pending ? "Rolling back…" : "Roll back"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
