import { useAtomSet } from "@effect/atom-react";
import type { InvoiceDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { UserRoundPenIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { openedLater } from "@/lib/preloadable";
import { invoicesKey, setCreditReplacementMutation } from "@/rpc/invoices";
import { rebilledLines } from "./rebill";

const ManualInvoiceDialog = openedLater(() =>
  import("./manual-invoice-dialog").then((m) => m.ManualInvoiceDialog),
);

/**
 * "Bill another customer" on a credit note: a manual invoice of the same lines for the customer
 * who should have been billed, which the credit note then names as what replaces it.
 */
export function RebillButton({
  invoice,
  size = "default",
  onCreated,
}: {
  readonly invoice: InvoiceDetail;
  readonly size?: "default" | "sm";
  readonly onCreated: (invoiceNo: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const { can, canCall } = useAccess();
  const link = useAtomSet(setCreditReplacementMutation, { mode: "promiseExit" });
  if (
    invoice.type !== "credit_note" ||
    invoice.creditedInvoiceNo === null ||
    invoice.replacementInvoiceNo !== null ||
    invoice.status === "void" ||
    !canCall("createManualInvoice") ||
    !canCall("setCreditReplacement") ||
    !can("prices.view")
  ) {
    return null;
  }
  const lines = rebilledLines(invoice);
  if (lines.length === 0) return null;

  const created = async (replacementInvoiceNo: number) => {
    const exit = await link({
      payload: { creditNoteNo: invoice.invoiceNo, replacementInvoiceNo, otherCustomer: true },
      reactivityKeys: [invoicesKey],
    });
    if (Exit.isFailure(exit)) {
      toast.error(
        `Invoice ${replacementInvoiceNo} was created, but credit note ${invoice.invoiceNo} does not name it yet. Use Replaced by.`,
        { description: describeExit(exit) },
      );
    }
    setOpen(false);
    onCreated(replacementInvoiceNo);
  };

  return (
    <>
      <Button size={size} variant="outline" onClick={() => setOpen(true)}>
        <UserRoundPenIcon />
        Bill another customer
      </Button>
      <ManualInvoiceDialog
        open={open}
        onOpenChange={setOpen}
        onCreated={(no) => void created(no)}
        rebills={{
          creditNoteNo: invoice.invoiceNo,
          currencyCode: invoice.currencyCode,
          haulier: invoice.haulier,
          noteNo: invoice.noteNo,
          lines,
        }}
      />
    </>
  );
}
