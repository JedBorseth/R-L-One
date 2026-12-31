import { useAtomSet } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { SendIcon } from "lucide-react";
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
import { quoteKeys, sendQuoteMutation } from "@/rpc/quotes";
import { QuotePriceCautions } from "./price-cautions";
import {
  LoadQuoteContact,
  NO_CONTACT,
  recipientsOf,
  SentHowFields,
  sentHowProblem,
  sentTo,
  useSentHow,
} from "./sent-how";

/** The drafts on a customer's copy that can be marked sent, for staff who may. */
export const useDraftsToMark = (quotes: ReadonlyArray<Quote>): ReadonlyArray<Quote> => {
  const canMark = useAccess().canCall("sendQuote");
  return canMark ? quotes.filter((q) => q.status === "draft" && !q.needsApproval) : [];
};

const named = (quotes: ReadonlyArray<Quote>) =>
  quotes.length === 1 ? `quote ${quotes[0]?.reference}` : `${quotes.length} quotes`;

/** The button that opens the dialog. */
export function MarkSentButton({
  drafts,
  onClick,
}: {
  readonly drafts: ReadonlyArray<Quote>;
  readonly onClick: () => void;
}) {
  if (drafts.length === 0) return null;
  return (
    <Button variant="outline" onClick={onClick}>
      <SendIcon />
      {drafts.length === 1 ? "Mark sent" : `Mark ${drafts.length} sent`}
    </Button>
  );
}

/**
 * Marks the drafts on a customer's copy sent: how they went, who to and a note, once for all of
 * them. Each goes the way every send does (`sendQuote`), so it is in the sent log and the
 * customer's contact log, and its follow-ups are raised. `asked` is after a print or a download:
 * the copy may have gone to the customer, or not yet.
 */
export function MarkSentDialog({
  drafts,
  asked,
  open,
  onOpenChange,
}: {
  readonly drafts: ReadonlyArray<Quote>;
  readonly asked: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && <MarkSentForm drafts={drafts} asked={asked} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function MarkSentForm({
  drafts: given,
  asked,
  onClose,
}: {
  readonly drafts: ReadonlyArray<Quote>;
  readonly asked: boolean;
  readonly onClose: () => void;
}) {
  // As it opened: the list empties as they are marked.
  const [drafts] = useState(given);
  const send = useAtomSet(sendQuoteMutation, { mode: "promiseExit" });
  const [how, setHow] = useSentHow();
  const [contact, setContact] = useState(NO_CONTACT);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [problems, setProblems] = useState<ReadonlyArray<string>>([]);
  const noteId = useId();

  const submit = async () => {
    const problem = sentHowProblem(how, contact);
    if (problem) return setProblems([problem]);
    setProblems([]);
    setPending(true);
    const failed: Array<string> = [];
    const sentSets = new Set<number>();
    for (const q of drafts) {
      // One send covers every part of a multi-part quote.
      if (q.set !== null) {
        if (sentSets.has(q.set.id)) continue;
        sentSets.add(q.set.id);
      }
      const exit = await send({
        payload: {
          quoteNo: q.quoteNo,
          method: how.method,
          recipients: recipientsOf(sentTo(how, contact)),
          ...(note.trim() === "" ? {} : { note: note.trim() }),
        },
        reactivityKeys: [q, ...(q.set?.parts ?? [])].flatMap((p) => quoteKeys(p.quoteNo)),
      });
      if (Exit.isFailure(exit)) failed.push(`${q.reference}: ${describeExit(exit)}`);
    }
    setPending(false);
    if (failed.length === 0) {
      toast.success(
        drafts.length === 1
          ? `Quote ${drafts[0]?.reference} marked sent`
          : `${drafts.length} quotes marked sent`,
      );
      onClose();
      return;
    }
    // The ones that worked are no longer drafts, so pressing again would refuse them.
    if (drafts.length === 1) return setProblems(failed);
    toast.error("Couldn't mark every quote sent", { description: failed.join("\n") });
    onClose();
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <LoadQuoteContact quotes={drafts} onContact={setContact} />
      <DialogHeader>
        <DialogTitle>
          {asked ? `Did ${named(drafts)} go to the customer?` : `Mark ${named(drafts)} sent`}
        </DialogTitle>
        <DialogDescription>
          {asked && (drafts.length === 1 ? "It is still a draft. " : "They are still drafts. ")}
          Marking {drafts.length === 1 ? "it" : "them"} sent keeps the prices as they went and
          raises the follow-ups.
        </DialogDescription>
      </DialogHeader>
      {drafts.map((q) => (
        <QuotePriceCautions key={q.quoteNo} quote={q} sent named={drafts.length > 1} />
      ))}
      <SentHowFields how={how} contact={contact} onChange={setHow} />
      <div className="grid gap-2">
        <Label htmlFor={noteId}>
          Note <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Textarea
          id={noteId}
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="What you told them"
        />
      </div>
      {problems.length > 0 && (
        <ul role="alert" className="text-critical-ink text-sm">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          {asked ? "Not yet" : "Cancel"}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Marking…" : "Mark sent"}
        </Button>
      </DialogFooter>
    </form>
  );
}
