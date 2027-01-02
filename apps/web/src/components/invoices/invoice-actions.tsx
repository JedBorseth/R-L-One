import type { InvoiceDetail } from "@rl-one/domain";
import {
  CircleSlashIcon,
  FileMinusIcon,
  FilePenIcon,
  HandCoinsIcon,
  PencilIcon,
} from "lucide-react";
import { type ComponentType, useState } from "react";
import { KeepOpen } from "@/components/keep-open";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { CreditReplacementButton } from "./credit-replacement";
import { InvoiceHoldDialog } from "./invoice-hold";
import { canAmendInvoice, canCredit, canEditInvoice, canHold, canVoid } from "./invoice-meta";
import { MarkSentButton } from "./mark-sent";
import { RebillButton } from "./rebill-button";
import { UndoInvoicePosted } from "./undo-posted";
import { VoidInvoiceDialog } from "./void-invoice-dialog";

const AmendInvoiceDialog = openedLater(() =>
  import("./amend-invoice-dialog").then((m) => m.AmendInvoiceDialog),
);
const CreditNoteDialog = openedLater(() =>
  import("./credit-note-dialog").then((m) => m.CreditNoteDialog),
);
const EditInvoiceDialog = openedLater(() =>
  import("./edit-invoice-dialog").then((m) => m.EditInvoiceDialog),
);

type Action = "edit" | "hold" | "amend" | "credit" | "void";

/**
 * What can be done with one document, each shown only where it applies. `onCredited` gets the
 * number of the credit note, or of the invoice billed again, to open.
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
  const [dialog, setDialog] = useState<Action | null>(null);
  const { can, canCall } = useAccess();
  // Editing and amending change prices, so they need `prices.view` as well.
  const may: Record<Action, boolean> = {
    edit: canEditInvoice(invoice) && canCall("updatePendingInvoice") && can("prices.view"),
    hold: canHold(invoice) && canCall("setInvoicePriceHold"),
    amend: canAmendInvoice(invoice) && canCall("amendIssuedInvoice") && can("prices.view"),
    credit: canCredit(invoice) && canCall("createCreditNote"),
    void: canVoid(invoice) && canCall("voidInvoice"),
  };
  const button = (action: Action, Icon: ComponentType, text: string) =>
    may[action] && (
      <Button size={size} variant="outline" onClick={() => setDialog(action)}>
        <Icon />
        {text}
      </Button>
    );
  const shown = (action: Action) => ({ when: may[action], open: dialog === action });
  const about = (action: Action) => ({
    invoice,
    open: dialog === action,
    onOpenChange: (open: boolean) => setDialog(open ? action : null),
  });
  return (
    <>
      {button("edit", PencilIcon, "Edit")}
      {button("hold", HandCoinsIcon, "Price hold")}
      {button("amend", FilePenIcon, "Amend")}
      {button("credit", FileMinusIcon, "Raise credit note")}
      <MarkSentButton invoice={invoice} size={size} />
      <CreditReplacementButton invoice={invoice} size={size} />
      <RebillButton invoice={invoice} size={size} onCreated={onCredited} />
      <UndoInvoicePosted invoice={invoice} size={size} />
      {button("void", CircleSlashIcon, "Void")}
      <KeepOpen
        {...shown("edit")}
        movedOn={`Invoice ${invoice.invoiceNo} was ${invoice.status} while you had it open, so it can't be edited here any more. What you typed is still here to copy.${
          canAmendInvoice(invoice)
            ? " Close this, then press Amend to change it with a reason."
            : ""
        }`}
      >
        <EditInvoiceDialog {...about("edit")} />
      </KeepOpen>
      <KeepOpen {...shown("hold")}>
        <InvoiceHoldDialog {...about("hold")} />
      </KeepOpen>
      <KeepOpen {...shown("amend")}>
        <AmendInvoiceDialog {...about("amend")} />
      </KeepOpen>
      <KeepOpen {...shown("credit")}>
        <CreditNoteDialog
          {...about("credit")}
          onCreated={(no) => {
            setDialog(null);
            onCredited(no);
          }}
        />
      </KeepOpen>
      <KeepOpen {...shown("void")}>
        <VoidInvoiceDialog {...about("void")} />
      </KeepOpen>
    </>
  );
}
