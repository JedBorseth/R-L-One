import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, submits } from "@/components/dialog-parts";
import { inToast } from "@/lib/in-toast";
import { useSave } from "@/lib/use-save";
import { quoteWorkflowKeys, takeBackQuoteApprovalAtom } from "@/rpc/quote-workflow";
import { Aside, FormDialog, NoteField, type QuoteDialogProps } from "./parts";
import { noted } from "./quote-copy";

/** Takes an approval back, with why; the quote waits for approval again. */
export function TakeBackDialog({ quote, open, onOpenChange, onDone }: QuoteDialogProps) {
  const takeBack = useSave(
    takeBackQuoteApprovalAtom,
    quoteWorkflowKeys(quote.quoteNo),
    inToast("Couldn't take the approval back"),
  );
  const [note, setNote] = useState("");
  const go = async () => {
    const saved = await takeBack.run({ quoteNo: quote.quoteNo, ...noted(note) });
    if (!saved) return;
    toast.success(`Quote ${quote.reference} is waiting for approval again`);
    onOpenChange(false);
    setNote("");
    onDone(saved.value);
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Take back approval of quote ${quote.reference}`}
      about={
        <>
          It waits for approval again, and can't go to the customer until then.
          {quote.status === "sent" && " The customer already has the prices sent."} Its author is
          told.
        </>
      }
    >
      <form className="grid gap-4" onSubmit={submits(go)}>
        <NoteField label={<Aside label="Why" />} rows={2} value={note} onType={setNote} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          save={takeBack.busy ? "Saving…" : "Take back approval"}
          disabled={takeBack.busy}
        />
      </form>
    </FormDialog>
  );
}
