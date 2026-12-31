import type { InvoiceDetail, InvoiceSummary } from "@rl-one/domain";
import {
  CircleSlashIcon,
  FileMinusIcon,
  FilePenIcon,
  HandCoinsIcon,
  PencilIcon,
} from "lucide-react";
import { useState } from "react";
import { NeedsRole } from "@/components/app/needs-role";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { AmendInvoiceDialog, canAmendInvoice } from "./amend-invoice-dialog";
import { CreditNoteDialog } from "./credit-note-dialog";
import { CreditReplacementButton } from "./credit-replacement";
import { canEditInvoice, EditInvoiceDialog } from "./edit-invoice-dialog";
import { canHold, InvoiceHoldDialog } from "./invoice-checks";
import { MarkSentButton } from "./mark-sent";
import { RebillButton } from "./rebill-button";
import { UndoInvoicePosted } from "./undo-posted";
import { VoidInvoiceDialog } from "./void-invoice-dialog";

/** An issued or posted invoice (despatch or manual) can be credited. */
export const canCredit = (invoice: InvoiceSummary) =>
  invoice.type !== "credit_note" && (invoice.status === "issued" || invoice.status === "posted");

/**
 * A pending manual invoice can be voided, and a credit note until accounting posts it. A despatch
 * invoice is cancelled with its despatch, and an issued invoice is corrected by a credit note.
 */
export const canVoid = (invoice: InvoiceSummary) =>
  (invoice.type !== "invoice" && invoice.status === "pending") ||
  (invoice.type === "credit_note" && invoice.status === "issued");

/**
 * "Edit" and "Price hold" (pending), "Amend" (issued, not posted), "Raise credit note", "Undo
 * posting" (posted), "Mark sent", "Replaced by" and "Bill another customer" (credit notes) and
 * "Void" for one document, shown only where they apply. `onCredited` gets the number of the credit
 * note, or of the invoice billed again, to open.
 */
export function InvoiceActions({
  invoice,
  size = "default",
  onCredited,
}: {
  readonly invoice: InvoiceDetail;
  readonly size?: "default" | "sm";
  readonly onCredited: (creditNoteNo: number) => void;
}) {
  const [dialog, setDialog] = useState<"edit" | "hold" | "amend" | "credit" | "void" | null>(null);
  const { can, canCall } = useAccess();
  // Editing changes prices, so it needs `prices.view` as well.
  const editable = canEditInvoice(invoice) && canCall("updatePendingInvoice") && can("prices.view");
  // Amending an issued invoice (PCKs025) changes prices too.
  const amendable = canAmendInvoice(invoice) && canCall("amendIssuedInvoice") && can("prices.view");
  const credit = canCredit(invoice) && canCall("createCreditNote");
  const voidable = canVoid(invoice) && canCall("voidInvoice");
  const holdable = canHold(invoice) && canCall("setInvoicePriceHold");
  return (
    <>
      {editable && (
        <Button size={size} variant="outline" onClick={() => setDialog("edit")}>
          <PencilIcon />
          Edit
        </Button>
      )}
      {holdable && (
        <Button size={size} variant="outline" onClick={() => setDialog("hold")}>
          <HandCoinsIcon />
          Price hold
        </Button>
      )}
      {amendable && (
        <Button size={size} variant="outline" onClick={() => setDialog("amend")}>
          <FilePenIcon />
          Amend
        </Button>
      )}
      {credit && (
        <Button size={size} variant="outline" onClick={() => setDialog("credit")}>
          <FileMinusIcon />
          Raise credit note
        </Button>
      )}
      <MarkSentButton invoice={invoice} size={size} />
      <CreditReplacementButton invoice={invoice} size={size} />
      <RebillButton invoice={invoice} size={size} onCreated={onCredited} />
      <UndoInvoicePosted invoice={invoice} size={size} />
      {voidable && (
        <Button size={size} variant="outline" onClick={() => setDialog("void")}>
          <CircleSlashIcon />
          Void
        </Button>
      )}
      {editable && (
        <EditInvoiceDialog
          invoice={invoice}
          open={dialog === "edit"}
          onOpenChange={(open) => setDialog(open ? "edit" : null)}
        />
      )}
      {holdable && (
        <InvoiceHoldDialog
          invoiceNo={invoice.invoiceNo}
          open={dialog === "hold"}
          onOpenChange={(open) => setDialog(open ? "hold" : null)}
        />
      )}
      {amendable && (
        <AmendInvoiceDialog
          invoice={invoice}
          open={dialog === "amend"}
          onOpenChange={(open) => setDialog(open ? "amend" : null)}
        />
      )}
      {credit && (
        <CreditNoteDialog
          invoice={invoice}
          open={dialog === "credit"}
          onOpenChange={(open) => setDialog(open ? "credit" : null)}
          onCreated={(no) => {
            setDialog(null);
            onCredited(no);
          }}
        />
      )}
      {voidable && (
        <VoidInvoiceDialog
          invoice={invoice}
          open={dialog === "void"}
          onOpenChange={(open) => setDialog(open ? "void" : null)}
        />
      )}
    </>
  );
}

/** For somebody who may not correct an issued invoice: who can, where the buttons would be. */
export function WhoCorrectsInvoice({ invoice }: { readonly invoice: InvoiceDetail }) {
  const { canCall } = useAccess();
  if (!canCredit(invoice) || canCall("createCreditNote")) return null;
  return <NeedsRole what="Crediting an issued invoice" permission="invoices.credit" />;
}
