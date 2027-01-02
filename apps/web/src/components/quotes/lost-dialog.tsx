import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Quote, QuoteSummary } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Dialog, DialogContent } from "@/components/ui/dialog";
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
        <DialogHead title={<>Mark quote {quote.reference} lost</>}>
          Say why, so the win/loss reports can tell price from lead time from no answer.
        </DialogHead>
        {open && (
          <LostForm
            quotes={[quote]}
            before={{ reason: quote.lostReasonCode, note: quote.lostNote }}
            onCancel={() => onOpenChange(false)}
            onDone={(q) => q && onDone(q)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Mark several quotes lost, for one reason and with one note. */
export function LostQuotesDialog({
  quotes,
  open,
  onOpenChange,
  onDone,
}: {
  /** Drafts and sent quotes. */
  readonly quotes: ReadonlyArray<QuoteSummary>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone: () => void;
}) {
  const one = quotes.length === 1;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHead
          title={<>Mark {one ? `quote ${quotes[0]?.reference}` : `${quotes.length} quotes`} lost</>}
        >
          {!one && `${quotes.map((q) => q.reference).join(", ")}. `}
          {one ? "Its" : "Their"} open follow-ups close with {one ? "it" : "them"}.
        </DialogHead>
        {open && <LostForm quotes={quotes} onCancel={() => onOpenChange(false)} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function LostForm({
  quotes: given,
  before = { reason: null, note: "" },
  onCancel,
  onDone,
}: {
  readonly quotes: ReadonlyArray<Pick<QuoteSummary, "quoteNo" | "reference">>;
  /** The reason and note it was lost with before, if it was. */
  readonly before?: { readonly reason: string | null; readonly note: string };
  readonly onCancel: () => void;
  /** Every quote is lost now; with only one, that quote. */
  readonly onDone: (quote: Quote | undefined) => void;
}) {
  // The ones still to mark: a quote that was refused stays, to try again.
  const [quotes, setQuotes] = useState(given);
  const [problems, setProblems] = useState<ReadonlyArray<string>>([]);
  const reasons = useAtomValue(lostReasonsAtom);
  const setStatus = useAtomSet(setQuoteStatusAtom, { mode: "promiseExit" });
  const [reason, setReason] = useState<string>(before.reason ?? "");
  const [note, setNote] = useState(before.note);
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
    let marked: Quote | undefined;
    const refused: Array<{ readonly quote: (typeof quotes)[number]; readonly why: string }> = [];
    for (const quote of quotes) {
      const exit = await setStatus({
        payload: {
          quoteNo: quote.quoteNo,
          status: "lost",
          ...(reason === "" ? {} : { lostReasonCode: reason }),
          ...(note.trim() === "" ? {} : { note: note.trim() }),
        },
        reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
      });
      if (Exit.isSuccess(exit)) marked = exit.value;
      else {
        refused.push({ quote, why: `${quote.reference}: ${describeExit(exit) ?? "not saved"}` });
      }
    }
    setPending(false);
    if (refused.length === 0) {
      toast.success(
        given.length === 1
          ? `Quote ${given[0]?.reference} marked lost`
          : `${given.length} quotes marked lost`,
      );
      onDone(given.length === 1 ? marked : undefined);
      onCancel();
      return;
    }
    setQuotes(refused.map((r) => r.quote));
    setProblems(refused.map((r) => r.why));
  };

  return (
    <form className="grid gap-4" onSubmit={submits(submit)}>
      <Labelled id={reasonId} label="Why did we lose it?">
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
              <Choice
                value={reason}
                onChange={setReason}
                options={list.map((c) => [c.code, c.description || c.code])}
                placeholder="Pick a reason"
                id={reasonId}
                className="w-full"
              />
            ),
          )
          .render()}
      </Labelled>
      <Labelled
        id={noteId}
        label={
          <>
            Note{" "}
            {needReason && <span className="text-muted-foreground font-normal">(optional)</span>}
          </>
        }
      >
        <Textarea
          id={noteId}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Who they went with, their price, what would have won it…"
        />
      </Labelled>
      {problems.length > 0 && (
        <div role="alert" className="text-critical-ink text-sm">
          <p>Couldn't mark {problems.length === 1 ? "this quote" : "these quotes"} lost:</p>
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      <DialogButtons
        onCancel={onCancel}
        locked={pending}
        save={pending ? "Saving…" : "Mark lost"}
        destructive
        disabled={pending || AsyncResult.isInitial(reasons)}
      />
    </form>
  );
}
