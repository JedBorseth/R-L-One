import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useId, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { lostReasonsAtom, quoteWorkflowKeys, setQuoteStatusAtom } from "@/rpc/quote-workflow";

/** Mark a quote lost with a reason. OWNER: quote workflow web agent. */
export interface LostQuoteDialogProps {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone: (quote: Quote) => void;
}

export function LostQuoteDialog({ quote, open, onOpenChange, onDone }: LostQuoteDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark quote {quote.reference} lost</DialogTitle>
          <DialogDescription>
            Say why, so the win/loss reports can tell price from lead time from no answer.
          </DialogDescription>
        </DialogHeader>
        {open && <LostForm quote={quote} onCancel={() => onOpenChange(false)} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function LostForm({
  quote,
  onCancel,
  onDone,
}: {
  readonly quote: Quote;
  readonly onCancel: () => void;
  readonly onDone: (quote: Quote) => void;
}) {
  const reasons = useAtomValue(lostReasonsAtom);
  const setStatus = useAtomSet(setQuoteStatusAtom, { mode: "promiseExit" });
  const [reason, setReason] = useState<string>(quote.lostReasonCode ?? "");
  const [note, setNote] = useState(quote.lostNote);
  const [pending, setPending] = useState(false);
  const reasonId = useId();
  const noteId = useId();

  const codes = AsyncResult.isSuccess(reasons) ? reasons.value : [];
  const needReason = codes.length > 0;

  // Default to the first reason once the list arrives.
  useEffect(() => {
    if (reason === "" && codes[0]) setReason(codes[0].code);
  }, [codes, reason]);

  const submit = async () => {
    if (needReason && reason === "") {
      toast.error("Pick a reason");
      return;
    }
    setPending(true);
    const exit = await setStatus({
      payload: {
        quoteNo: quote.quoteNo,
        status: "lost",
        ...(reason === "" ? {} : { lostReasonCode: reason }),
        ...(note.trim() === "" ? {} : { note: note.trim() }),
      },
      reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Quote ${quote.reference} marked lost`);
      onDone(exit.value);
      onCancel();
      return;
    }
    toast.error("Couldn't mark the quote lost", { description: describeExit(exit) ?? undefined });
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
        <Label htmlFor={reasonId}>Why did we lose it?</Label>
        {AsyncResult.builder(reasons)
          .onInitial(() => <Skeleton className="h-9 w-full" />)
          .onFailure(() => (
            <p className="text-critical-ink text-sm">Couldn't load the lost reasons.</p>
          ))
          .onSuccess((list) =>
            list.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                No lost reasons are set up yet (Setup → Codes, "Lost reason"). Write the reason in
                the note.
              </p>
            ) : (
              <Select value={reason} onValueChange={setReason}>
                <SelectTrigger id={reasonId} className="w-full">
                  <SelectValue placeholder="Pick a reason" />
                </SelectTrigger>
                <SelectContent>
                  {list.map((c) => (
                    <SelectItem key={c.code} value={c.code}>
                      {c.description || c.code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ),
          )
          .render()}
      </div>
      <div className="grid gap-2">
        <Label htmlFor={noteId}>
          Note {needReason && <span className="text-muted-foreground font-normal">(optional)</span>}
        </Label>
        <Textarea
          id={noteId}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Who they went with, their price, what would have won it…"
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="destructive"
          disabled={pending || AsyncResult.isInitial(reasons)}
        >
          {pending ? "Saving…" : "Mark lost"}
        </Button>
      </DialogFooter>
    </form>
  );
}
