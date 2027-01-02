import type { Quote } from "@rl-one/domain";
import { hasNoCost, unitPriceText } from "@rl-one/domain/quoting";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, submits } from "@/components/dialog-parts";
import { formatBreakTotalIn } from "@/components/quotes/break-total";
import { useAccess } from "@/lib/access";
import { useQuoteCurrency } from "@/lib/customer-currency";
import { formatCadIn, formatInteger } from "@/lib/format";
import { inToast } from "@/lib/in-toast";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { quoteWorkflowKeys, submitQuoteAtom } from "@/rpc/quote-workflow";
import { eitherOf, lastApprovalEvent, NO_APPROVER, Note, useWhoApproves, who } from "./approval";
import { useMinMarginPct } from "./list-prices";
import { notesFilled } from "./notes-editor";
import { BreakTable, Callout, FormDialog, NoteField, Num, type QuoteDialogProps } from "./parts";
import { marginText, QuotePriceCautions } from "./price-cautions";
import { marginTone } from "./price-table";
import { noted } from "./quote-copy";

interface SubmitProps {
  readonly quote: Quote;
  readonly onDone: (quote: Quote) => void;
  readonly beforeSubmit?: (() => Promise<Quote | null>) | undefined;
}

/** Submits a quote for approval with a note; the caller has saved it. */
export function SubmitDialog({
  open,
  onOpenChange,
  ...submit
}: SubmitProps & Pick<QuoteDialogProps, "open" | "onOpenChange">) {
  const { quote } = submit;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      className="sm:max-w-lg"
      title={`Submit quote ${quote.reference} for approval`}
      about={
        quote.needsApproval
          ? "An approver checks the prices and margins, then approves it or sends it back with comments. You're notified of the answer."
          : "This quote needs no approval. Submitted, it waits on Needs my approval and can't go to the customer until you or another approver approves it, or you withdraw it."
      }
    >
      {(close) => <SubmitForm {...submit} onClose={close} />}
    </FormDialog>
  );
}

function SubmitForm({
  quote,
  onClose,
  onDone,
  beforeSubmit,
}: SubmitProps & { readonly onClose: () => void }) {
  const submit = useSave(
    submitQuoteAtom,
    quoteWorkflowKeys(quote.quoteNo),
    inToast("Couldn't submit the quote"),
  );
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = saving || submit.busy;
  const currency = useQuoteCurrency(quote);
  const access = useAccess();
  const seeMargins = access.can("margins.view") && access.can("prices.view");
  const minMargin = useMinMarginPct();
  const last = lastApprovalEvent(quote.events);
  const answered = last?.action === "changes" || last?.action === "rejected" ? last : null;
  const noBreaks = quote.breaks.length === 0;
  const noCustomer = quote.customerCode === null;

  const go = async () => {
    setSaving(true);
    // Anything changed since the dialog opened is saved too (a no-op when nothing did).
    const ready = !beforeSubmit || (await beforeSubmit()) !== null;
    setSaving(false);
    if (!ready) return;
    const saved = await submit.run({ quoteNo: quote.quoteNo, ...noted(note) });
    if (!saved) return;
    toast.success(
      saved.value.approvalStatus === "approved"
        ? "Auto-approved: under the approval limit"
        : `Quote ${quote.reference} submitted for approval`,
    );
    onDone(saved.value);
    onClose();
  };

  return (
    <form className="grid gap-4" onSubmit={submits(go)}>
      {answered !== null && (
        <Callout as="div" role="note" className="grid gap-1">
          <p className="font-medium">
            {answered.action === "rejected" ? "Rejected" : "Sent back"} by {who(answered)}. Check
            that this is done before it goes again:
          </p>
          <Note text={answered.note} strong tone="warning" />
        </Callout>
      )}
      {noCustomer && (
        <Callout>Pick a customer on the quote before submitting it for approval.</Callout>
      )}
      {noBreaks ? (
        <Callout>This quote has no prices yet. Add a quantity and save it first.</Callout>
      ) : (
        <BreakTable heads={["Quantity", "Unit price", "Total", seeMargins && "Margin"]}>
          {quote.breaks.map((b) => (
            <tr key={b.seq} className="border-t">
              <Num>{formatInteger(b.quantity)}</Num>
              <Num>{formatCadIn(b.unitPrice, currency, unitPriceText)}</Num>
              <Num>{formatBreakTotalIn(b, currency)}</Num>
              {seeMargins && (
                <Num
                  className={cn(
                    "font-medium",
                    hasNoCost(b)
                      ? "text-warning-ink"
                      : b.marginPct !== null && marginTone(b.marginPct, minMargin),
                  )}
                >
                  {marginText(b)}
                </Num>
              )}
            </tr>
          ))}
        </BreakTable>
      )}
      {quote.costMissingWhy !== null && (
        <Callout>
          The margin can't be worked out: {quote.costMissingWhy}. The approver sees this and has to
          accept it.
        </Callout>
      )}
      <QuotePriceCautions quote={quote} />
      {!notesFilled(quote.notesDoc) && (
        <p className="text-muted-foreground text-sm">
          The customer requirements page is empty; the approver will see that.
        </p>
      )}
      <GoesTo />
      <NoteField
        label="Note to the approver"
        rows={3}
        value={note}
        onType={setNote}
        placeholder="Target price, competitor, rush, anything unusual…"
      />
      <DialogButtons
        onCancel={onClose}
        locked={pending}
        save={pending ? "Submitting…" : "Submit for approval"}
        disabled={pending || noBreaks || noCustomer}
      />
    </form>
  );
}

/** Who the quote goes to, by name: they are notified as it is submitted. */
function GoesTo() {
  const approvers = useWhoApproves();
  if (approvers === undefined) return null;
  if (approvers.able.length === 0) {
    return <Callout>{NO_APPROVER}</Callout>;
  }
  return (
    <p className="text-sm">
      Goes to <span className="font-medium">{eitherOf(approvers.able)}</span>. They're notified now,
      and each working morning while it waits.
    </p>
  );
}
