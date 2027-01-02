import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import { hasNoCost, unitPriceText } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useState } from "react";
import { toast } from "sonner";
import { condensedTable } from "@/components/data-table/condensed";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { formatBreakTotalIn } from "@/components/quotes/break-total";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useQuoteCurrency } from "@/lib/customer-currency";
import { describeExit } from "@/lib/errors";
import { formatCadIn, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { quoteWorkflowKeys, quotingSetupAtom, submitQuoteAtom } from "@/rpc/quote-workflow";
import { eitherOf, lastApprovalEvent, Note, useWhoApproves, who } from "./approval";
import { notesFilled } from "./notes-editor";
import { marginText, QuotePriceCautions } from "./price-cautions";
import { marginTone } from "./price-table";

/** Submits a quote for approval with a note; the caller has saved it. */
export function SubmitDialog({
  quote,
  open,
  onOpenChange,
  onChanged,
  beforeSubmit,
}: {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onChanged: (quote: Quote) => void;
  readonly beforeSubmit?: (() => Promise<Quote | null>) | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHead title={<>Submit quote {quote.reference} for approval</>}>
          {quote.needsApproval
            ? "An approver checks the prices and margins, then approves it or sends it back with comments. You're notified of the answer."
            : "This quote needs no approval. Submitted, it waits on Needs my approval and can't go to the customer until you or another approver approves it, or you withdraw it."}
        </DialogHead>
        {open && (
          <SubmitForm
            quote={quote}
            onClose={() => onOpenChange(false)}
            onChanged={onChanged}
            beforeSubmit={beforeSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SubmitForm({
  quote,
  onClose,
  onChanged,
  beforeSubmit,
}: {
  readonly quote: Quote;
  readonly onClose: () => void;
  readonly onChanged: (quote: Quote) => void;
  readonly beforeSubmit?: (() => Promise<Quote | null>) | undefined;
}) {
  const submit = useAtomSet(submitQuoteAtom, { mode: "promiseExit" });
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const noteId = useId();
  const currency = useQuoteCurrency(quote);
  const access = useAccess();
  const seeMargins = access.can("margins.view") && access.can("prices.view");
  const setup = useAtomValue(quotingSetupAtom);
  const minMargin = AsyncResult.isSuccess(setup) ? setup.value.settings.approval.minMarginPct : 0;
  const last = lastApprovalEvent(quote.events);
  const answered = last?.action === "changes" || last?.action === "rejected" ? last : null;
  const noBreaks = quote.breaks.length === 0;
  const noCustomer = quote.customerCode === null;

  const go = async () => {
    setPending(true);
    // Anything changed since the dialog opened is saved too (a no-op when nothing did).
    if (beforeSubmit && !(await beforeSubmit())) {
      setPending(false);
      return;
    }
    const exit = await submit({
      payload: { quoteNo: quote.quoteNo, ...(note.trim() === "" ? {} : { note: note.trim() }) },
      reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      const q = exit.value;
      toast.success(
        q.approvalStatus === "approved"
          ? "Auto-approved: under the approval limit"
          : `Quote ${quote.reference} submitted for approval`,
      );
      onChanged(q);
      onClose();
      return;
    }
    toast.error("Couldn't submit the quote", { description: describeExit(exit) ?? undefined });
  };

  return (
    <form className="grid gap-4" onSubmit={submits(go)}>
      {answered !== null && (
        <div
          role="note"
          className="bg-warning-soft text-warning-ink grid gap-1 rounded-md px-3 py-2 text-sm"
        >
          <p className="font-medium">
            {answered.action === "rejected" ? "Rejected" : "Sent back"} by {who(answered)}. Check
            that this is done before it goes again:
          </p>
          <Note text={answered.note} strong tone="warning" />
        </div>
      )}
      {noCustomer && (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          Pick a customer on the quote before submitting it for approval.
        </p>
      )}
      {noBreaks ? (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          This quote has no prices yet. Add a quantity and save it first.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className={cn("w-full text-sm", condensedTable)}>
            <thead className="text-muted-foreground bg-muted/50 text-xs">
              <tr>
                <th className="px-3 py-2 text-right font-medium">Quantity</th>
                <th className="px-3 py-2 text-right font-medium">Unit price</th>
                <th className="px-3 py-2 text-right font-medium">Total</th>
                {seeMargins && <th className="px-3 py-2 text-right font-medium">Margin</th>}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {quote.breaks.map((b) => (
                <tr key={b.seq} className="border-t">
                  <td className="px-3 py-1.5 text-right">{formatInteger(b.quantity)}</td>
                  <td className="px-3 py-1.5 text-right">
                    {formatCadIn(b.unitPrice, currency, unitPriceText)}
                  </td>
                  <td className="px-3 py-1.5 text-right">{formatBreakTotalIn(b, currency)}</td>
                  {seeMargins && (
                    <td
                      className={cn(
                        "px-3 py-1.5 text-right font-medium",
                        hasNoCost(b)
                          ? "text-warning-ink"
                          : b.marginPct !== null && marginTone(b.marginPct, minMargin),
                      )}
                    >
                      {marginText(b)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {quote.costMissingWhy !== null && (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          The margin can't be worked out: {quote.costMissingWhy}. The approver sees this and has to
          accept it.
        </p>
      )}
      <QuotePriceCautions quote={quote} />
      {!notesFilled(quote.notesDoc) && (
        <p className="text-muted-foreground text-sm">
          The customer requirements page is empty; the approver will see that.
        </p>
      )}
      <GoesTo />
      <Labelled id={noteId} label="Note to the approver">
        <Textarea
          id={noteId}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Target price, competitor, rush, anything unusual…"
        />
      </Labelled>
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
    return (
      <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
        Nobody in RL One can approve quotes at the moment. Ask an admin to give someone the Quoting
        or Manager role.
      </p>
    );
  }
  return (
    <p className="text-sm">
      Goes to <span className="font-medium">{eitherOf(approvers.able)}</span>. They're notified now,
      and each working morning while it waits.
    </p>
  );
}
