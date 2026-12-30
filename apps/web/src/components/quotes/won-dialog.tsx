import { useAtomSet } from "@effect/atom-react";
import { awaitsConversion, type Quote } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { quoteWorkflowKeys, setQuoteStatusAtom } from "@/rpc/quote-workflow";

/** Mark a quote won before anybody converts it: it waits in To convert. */
export function WonQuoteDialog({
  quote,
  open,
  onOpenChange,
  onDone,
}: {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone: (quote: Quote) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark quote {quote.reference} won</DialogTitle>
          <DialogDescription>
            It goes to To convert, for whoever makes the item and the order. Its follow-ups close.
          </DialogDescription>
        </DialogHeader>
        {open && <WonForm quote={quote} onCancel={() => onOpenChange(false)} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function WonForm({
  quote,
  onCancel,
  onDone,
}: {
  readonly quote: Quote;
  readonly onCancel: () => void;
  readonly onDone: (quote: Quote) => void;
}) {
  const setStatus = useAtomSet(setQuoteStatusAtom, { mode: "promiseExit" });
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const noteId = useId();
  const submit = async () => {
    setPending(true);
    const exit = await setStatus({
      payload: {
        quoteNo: quote.quoteNo,
        status: "won",
        ...(note.trim() === "" ? {} : { note: note.trim() }),
      },
      reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Quote ${quote.reference} won: waiting to be converted`);
      onDone(exit.value);
      return;
    }
    toast.error("Couldn't mark the quote won", { description: describeExit(exit) });
  };
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={noteId}>
          What they said yes to{" "}
          <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Textarea
          id={noteId}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="The quantity, their PO number, when they want it…"
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Mark won"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** What a won quote waiting for conversion says of itself: who won it, their note, and undo. */
export function AwaitingConversion({
  quote,
  onChanged,
}: {
  readonly quote: Quote;
  readonly onChanged: (quote: Quote) => void;
}) {
  const access = useAccess();
  const setStatus = useAtomSet(setQuoteStatusAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  if (!awaitsConversion(quote)) return null;
  const won = quote.events.findLast((e) => e.action === "won");
  const undo = async () => {
    setPending(true);
    const exit = await setStatus({
      payload: { quoteNo: quote.quoteNo, status: quote.sentAt === null ? "draft" : "sent" },
      reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Quote ${quote.reference} is not won yet`);
      onChanged(exit.value);
      return;
    }
    toast.error("Couldn't change the quote", { description: describeExit(exit) });
  };
  return (
    <>
      <span className="min-w-0 flex-1">
        Won
        {won
          ? ` ${formatDate(won.createdAt)}${won.createdByName ? ` by ${won.createdByName}` : ""}`
          : ""}
        , waiting to be converted to an item and order.
        {won && won.note.trim() !== "" && (
          <span className="mt-0.5 block font-medium whitespace-pre-wrap">{won.note}</span>
        )}
      </span>
      {access.canCall("setQuoteStatus") && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => void undo()}>
          Not won yet
        </Button>
      )}
    </>
  );
}
