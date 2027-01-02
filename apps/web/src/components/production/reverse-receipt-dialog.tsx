import { useAtomValue } from "@effect/atom-react";
import { type JobCheckFacts, type JobReceipt, surprising } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { useSure } from "@/components/sure";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import { jobCheckFactsQuery } from "@/rpc/close-out";
import { amendJobReceiptAtom, productionKey, reverseJobReceiptAtom } from "@/rpc/production";
import { stockKey } from "@/rpc/stock";
import { describeFailure } from "./status";

interface ReceiptDialogProps {
  readonly receipt: JobReceipt | null;
  readonly woNo: number;
  readonly onOpenChange: (open: boolean) => void;
}

interface FieldsProps {
  readonly receipt: JobReceipt;
  readonly woNo: number;
  readonly onDone: () => void;
}

const ReceiptDialog = ({
  receipt,
  woNo,
  onOpenChange,
  form: Fields,
}: ReceiptDialogProps & { readonly form: (props: FieldsProps) => ReactNode }) => (
  <DialogFor on={receipt} onClose={() => onOpenChange(false)} className="sm:max-w-[460px]">
    {(shown) => <Fields receipt={shown} woNo={woNo} onDone={() => onOpenChange(false)} />}
  </DialogFor>
);

/**
 * Reverse a stock receipt: its stock comes back off the pallets it made. The server refuses
 * once any of them has been despatched, moved or split, and says so here.
 */
export const ReverseReceiptDialog = (props: ReceiptDialogProps) => (
  <ReceiptDialog {...props} form={ReverseFields} />
);

function ReverseFields({ receipt, woNo, onDone }: FieldsProps) {
  const reverse = useSave(reverseJobReceiptAtom, [productionKey, stockKey], describeFailure);
  const [reason, setReason] = useState("");
  const pallets = receipt.palletIds.length;

  const submit = async () => {
    if (!reason.trim()) return reverse.refuse("Say why the receipt is reversed.");
    if (!(await reverse.run({ receiptId: receipt.id, reason: reason.trim() }))) return;
    toast.success(`Reversed ${formatInteger(receipt.quantity)} off stock`, {
      description: `Job ${woNo}`,
    });
    onDone();
  };

  return (
    <form onSubmit={submits(submit)} className="grid gap-5">
      <DialogHead title="Reverse this receipt?">
        {formatInteger(receipt.quantity)} come back out of stock, off the{" "}
        {pallets === 1 ? "pallet" : `${pallets} pallets`} the receipt made. Only while nothing else
        has happened to {pallets === 1 ? "it" : "them"}.
      </DialogHead>
      <InputField
        id="reverse-reason"
        label="Reason"
        autoFocus
        placeholder="Booked to the wrong job, miscounted…"
        value={reason}
        onValue={setReason}
      />
      <Refusal message={reverse.error} />
      <DialogButtons
        onCancel={onDone}
        cancel="Keep it"
        save="Reverse receipt"
        destructive
        disabled={reverse.busy}
      />
    </form>
  );
}

/**
 * Amend a stock receipt (OrderlineBOX's amend of a BTS booking): the quantity it should have
 * put into stock. Less comes off its pallets from the first on; more goes on its last pallet
 * still in stock. The server refuses when its pallets no longer hold what is to come off.
 */
export const AmendReceiptDialog = (props: ReceiptDialogProps) => (
  <ReceiptDialog {...props} form={AmendFields} />
);

/**
 * Why an amended receipt looks wrong, or null: it would put more into stock than the job has
 * made, or, where what it made can't be read, far more than the receipt had.
 */
export const amendDoubt = (
  receipt: Pick<JobReceipt, "netQuantity" | "quantity">,
  quantity: number,
  facts: Pick<JobCheckFacts, "bookedToStockQty" | "madeQty"> | null,
): string | null => {
  if (quantity <= receipt.netQuantity) return null;
  if (facts === null) {
    return surprising(
      quantity,
      Math.max(receipt.netQuantity, receipt.quantity),
      (n) => `the ${n} booked`,
    );
  }
  const inStock = facts.bookedToStockQty - receipt.netQuantity + quantity;
  return inStock > facts.madeQty
    ? `That makes ${formatInteger(inStock)} in stock from this job, which has made ${formatInteger(facts.madeQty)}.`
    : null;
};

function AmendFields({ receipt, woNo, onDone }: FieldsProps) {
  const amend = useSave(amendJobReceiptAtom, [productionKey, stockKey], describeFailure);
  const { canCall } = useAccess();
  const facts = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("jobCheckFacts"), () => jobCheckFactsQuery(woNo))),
    () => null,
  );
  const sure = useSure();
  const [quantity, setQuantity] = useState(String(receipt.netQuantity));
  const [reason, setReason] = useState("");

  const submit = async () => {
    const value = Number(quantity);
    if (quantity.trim() === "" || !Number.isInteger(value) || value < 0)
      return amend.refuse(
        "Enter the whole number the receipt should have put into stock, 0 or more.",
      );
    if (value === receipt.netQuantity)
      return amend.refuse(`The receipt already put ${formatInteger(value)} into stock.`);
    if (!reason.trim()) return amend.refuse("Say why the receipt is amended.");
    if (!sure.ask(amendDoubt(receipt, value, facts))) return;
    const amended = { receiptId: receipt.id, quantity: value, reason: reason.trim() };
    if (!(await amend.run(amended))) return;
    toast.success(
      `Receipt amended from ${formatInteger(receipt.netQuantity)} to ${formatInteger(value)}`,
      { description: `Job ${woNo}` },
    );
    onDone();
  };

  return (
    <form onSubmit={submits(submit)} className="grid gap-5">
      <DialogHead title="Amend this receipt">
        It put {formatInteger(receipt.netQuantity)} into stock. The stock moves with the change:
        less comes off its pallets from the first on, more goes on its last pallet still in stock.
      </DialogHead>
      <InputField
        id="amend-quantity"
        label="Quantity it should be"
        autoFocus
        inputMode="decimal"
        value={quantity}
        onValue={setQuantity}
      />
      <InputField
        id="amend-reason"
        label="Reason"
        placeholder="Miscounted, a pallet was short…"
        value={reason}
        onValue={setReason}
      />
      <Refusal message={amend.error} />
      {sure.notice}
      <DialogButtons onCancel={onDone} save="Amend receipt" disabled={amend.busy} />
    </form>
  );
}
