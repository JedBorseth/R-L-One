import { useAtomSet } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { quoteWorkflowKeys, takeBackQuoteApprovalAtom } from "@/rpc/quote-workflow";

/** Takes an approval back, with why; the quote waits for approval again. */
export function TakeBackDialog({
  quote,
  open,
  onOpenChange,
  onChanged,
}: {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onChanged: (quote: Quote) => void;
}) {
  const takeBack = useAtomSet(takeBackQuoteApprovalAtom, { mode: "promiseExit" });
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const noteId = useId();
  const go = async () => {
    setPending(true);
    const exit = await takeBack({
      payload: { quoteNo: quote.quoteNo, ...(note.trim() === "" ? {} : { note: note.trim() }) },
      reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Quote ${quote.reference} is waiting for approval again`);
      onOpenChange(false);
      setNote("");
      onChanged(exit.value);
      return;
    }
    toast.error("Couldn't take the approval back", {
      description: describeExit(exit) ?? undefined,
    });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHead title={<>Take back approval of quote {quote.reference}</>}>
          It waits for approval again, and can't go to the customer until then.
          {quote.status === "sent" && " The customer already has the prices sent."} Its author is
          told.
        </DialogHead>
        <form className="grid gap-4" onSubmit={submits(go)}>
          <Labelled
            id={noteId}
            label={
              <>
                Why <span className="text-muted-foreground font-normal">(optional)</span>
              </>
            }
          >
            <Textarea id={noteId} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Labelled>
          <DialogButtons
            onCancel={() => onOpenChange(false)}
            save={pending ? "Saving…" : "Take back approval"}
            disabled={pending}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
