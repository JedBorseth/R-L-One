import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { GoodsReceiptLine, IsoDate, SupplierReturn } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { Refusal } from "@/components/refusal";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { qty, todayIso } from "@/lib/format";
import { purchasingKey } from "@/rpc/purchasing";
import { partPalletsAtom, stockKey } from "@/rpc/stock";
import { returnToSupplierAtom } from "@/rpc/supplier-invoices";

/** Which pallets the goods came in on, and where to go and get them. */
function WhereTheGoodsAre({
  partId,
  palletIds,
}: {
  readonly partId: number;
  readonly palletIds: ReadonlyArray<number>;
}) {
  const pallets = AsyncResult.getOrElse(useAtomValue(partPalletsAtom(partId)), () => []);
  const received = pallets.filter((p) => palletIds.includes(p.id));
  if (received.length === 0) return null;
  return (
    <ul className="grid gap-0.5 text-sm" aria-label="Where the goods are">
      {received.map((p) => (
        <li key={p.id}>
          Pallet <span className="font-mono">#{p.id}</span> at {p.locationCode}: {qty(p.quantity)}{" "}
          on it
        </li>
      ))}
    </ul>
  );
}

/**
 * Send goods from a receipt line back to the supplier (OrderlineBOX `PCKt001err`): how many,
 * why, and whether the goods stay in stock (a credit only) or the supplier sends them again.
 */
export function ReturnToSupplierDialog({
  grnNo,
  line,
  open,
  onOpenChange,
  onReturned,
}: {
  readonly grnNo: number;
  readonly line: GoodsReceiptLine;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Once it is saved, with the return. */
  readonly onReturned?: (ret: SupplierReturn) => void;
}) {
  const id = useId();
  const send = useAtomSet(returnToSupplierAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [returnedOn, setReturnedOn] = useState(todayIso());
  const [retain, setRetain] = useState(false);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = Number(quantity);
  const { can } = useAccess();

  const run = async () => {
    if (!(amount > 0)) return setError("Enter the quantity going back.");
    if (!reason.trim()) return setError("Say why the goods are going back.");
    setBusy(true);
    setError(null);
    const exit = await send({
      payload: {
        grnLineId: line.id,
        quantity: amount,
        reason: reason.trim(),
        ...(retain ? { retainStock: true } : {}),
        ...(replace ? { expectReplacement: true } : {}),
        ...(returnedOn ? { returnedOn: returnedOn as IsoDate } : {}),
      },
      reactivityKeys: [purchasingKey, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      const returnId = exit.value.id;
      toast.success(`Return ${returnId} recorded`, {
        action: {
          label: "Returns note",
          onClick: () =>
            void navigate({
              to: "/supplier-returns/$returnId/print",
              params: { returnId: String(returnId) },
            }),
        },
      });
      setQuantity("");
      setReason("");
      onOpenChange(false);
      onReturned?.(exit.value);
      return;
    }
    setError(describeExit(exit));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md" dirty={quantity.trim() !== "" || reason.trim() !== ""}>
        <DialogHead title="Return to supplier">
          GRN {grnNo}, PO line {line.lineNo}: {line.description || line.partNo} (
          {qty(line.quantity)} received). The goods come off the receipt's pallets and off the PO
          line, unless they stay in stock. What the supplier has billed already is asked back as a
          credit note.
        </DialogHead>
        {open && !retain && line.partId !== null && can("stock.view") && (
          <WhereTheGoodsAre partId={line.partId} palletIds={line.palletIds} />
        )}
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <InputField
              id={`${id}-qty`}
              label="Quantity returned"
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={quantity}
              onValue={setQuantity}
            />
            <FieldBox id={`${id}-on`} label="Returned on">
              <Input
                id={`${id}-on`}
                type="date"
                value={returnedOn}
                onChange={(e) => setReturnedOn(e.target.value)}
              />
              <ClosedDateNote date={returnedOn} />
            </FieldBox>
          </div>
          <FieldBox id={`${id}-reason`} label="Reason">
            <Textarea
              id={`${id}-reason`}
              rows={2}
              placeholder="e.g. Wrong grade delivered"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FieldBox>
          <div className="flex items-start gap-2 text-sm">
            <Checkbox
              id={`${id}-retain`}
              checked={retain}
              onCheckedChange={(checked) => {
                setRetain(checked === true);
                if (checked === true) setReplace(false);
              }}
            />
            <Label htmlFor={`${id}-retain`} className="block font-normal">
              Keep the goods in stock
              <span className="text-muted-foreground block text-xs">
                Records the return for a credit only; nothing leaves stock.
              </span>
            </Label>
          </div>
          <div className="flex items-start gap-2 text-sm">
            <Checkbox
              id={`${id}-replace`}
              checked={replace}
              disabled={retain}
              onCheckedChange={(checked) => setReplace(checked === true)}
              aria-label="The supplier sends them again"
            />
            <Label htmlFor={`${id}-replace`} className="block font-normal">
              The supplier sends them again
              <span className="text-muted-foreground block text-xs">
                The PO line reopens for the replacement. Otherwise a follow-up asks for credit.
                Goods already billed are credited either way: the replacement is billed on its own.
              </span>
            </Label>
          </div>
        </div>
        <Refusal message={error} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          cancel="Close"
          save="Return goods"
          busy={busy}
          onSave={run}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Cancel a return recorded by mistake, customer's or supplier's, saying why. */
export function CancelReturnDialog({
  returnNo,
  open,
  onOpenChange,
  onCancel,
  children,
}: {
  readonly returnNo: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Cancels it; answers with what stopped it, or null when it is done. */
  readonly onCancel: (reason: string) => Promise<string | null>;
  /** What cancelling puts back. */
  readonly children: ReactNode;
}) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (!reason.trim()) return setError("Say why the return is cancelled.");
    setBusy(true);
    setError(null);
    const refused = await onCancel(reason.trim());
    setBusy(false);
    if (refused !== null) return setError(refused);
    toast.success(`Return ${returnNo} cancelled`);
    onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md" dirty={reason.trim() !== ""}>
        <DialogHead title={<>Cancel return {returnNo}?</>}>{children}</DialogHead>
        <InputField
          id={id}
          label="Reason"
          autoComplete="off"
          placeholder="e.g. Wrong quantity entered"
          value={reason}
          onValue={setReason}
        />
        <Refusal message={error} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          cancel="Keep return"
          save="Cancel return"
          destructive
          busy={busy}
          onSave={run}
        />
      </DialogContent>
    </Dialog>
  );
}
