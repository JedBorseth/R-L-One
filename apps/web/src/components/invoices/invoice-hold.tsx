import { useAtomSet } from "@effect/atom-react";
import type { InvoiceSummary } from "@rl-one/domain";
import { PriceHoldDialog } from "@/components/app/price-hold";
import { invoiceKey, invoicesKey, setInvoicePriceHoldMutation } from "@/rpc/invoices";

/** Puts an invoice on hold for a price dispute, or with no reason takes the hold off. */
export const useSetHold = (invoiceNo: number) => {
  const set = useAtomSet(setInvoicePriceHoldMutation, { mode: "promiseExit" });
  return (reason: string | null) =>
    set({
      payload: { invoiceNo, reason },
      reactivityKeys: [invoicesKey, invoiceKey(invoiceNo)],
    });
};

export function InvoiceHoldDialog({
  invoice: { invoiceNo },
  open,
  onOpenChange,
}: {
  readonly invoice: InvoiceSummary;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <PriceHoldDialog
      title={`Hold invoice ${invoiceNo} for a price dispute`}
      open={open}
      onOpenChange={onOpenChange}
      hold={useSetHold(invoiceNo)}
    >
      It can't be issued until the hold is cleared. It can still be edited, to correct the price.
    </PriceHoldDialog>
  );
}
