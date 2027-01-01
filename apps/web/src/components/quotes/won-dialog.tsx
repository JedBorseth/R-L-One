import { useAtomSet } from "@effect/atom-react";
import { awaitsConversion, type Quote } from "@rl-one/domain";
import { wonNote } from "@rl-one/domain/quoting";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { parseWholeQuantity, quantityProblem } from "@/lib/quantity";
import { quoteWorkflowKeys, setQuoteStatusAtom } from "@/rpc/quote-workflow";
import { QuotePriceCautions } from "./price-cautions";
import { useUndoDecision } from "./quote-status-menu";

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
        {open && <QuotePriceCautions quote={quote} />}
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
  const ids = { quantity: useId(), po: useId(), wanted: useId(), note: useId() };
  const [quantity, setQuantity] = useState("");
  const [customerPo, setCustomerPo] = useState("");
  const [wantedBy, setWantedBy] = useState("");
  const count = quantity.trim() === "" ? null : parseWholeQuantity(quantity);
  const badQuantity = quantity.trim() !== "" && !(count !== null && count > 0);
  const submit = async () => {
    if (badQuantity) return;
    const said = wonNote({
      quantity: count,
      customerPo,
      wantedBy: wantedBy === "" ? null : wantedBy,
      note,
    });
    setPending(true);
    const exit = await setStatus({
      payload: {
        quoteNo: quote.quoteNo,
        status: "won",
        ...(said === "" ? {} : { note: said }),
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
      <p className="text-muted-foreground text-sm">
        Fill in what they told you: the order starts from it. Leave out what you don't know.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="grid content-start gap-2">
          <Label htmlFor={ids.quantity}>Quantity</Label>
          <Input
            id={ids.quantity}
            inputMode="numeric"
            autoComplete="off"
            value={quantity}
            aria-invalid={badQuantity || undefined}
            onChange={(e) => setQuantity(e.target.value)}
          />
          {badQuantity && <p className="text-destructive text-xs">{quantityProblem(quantity)}.</p>}
        </div>
        <div className="grid content-start gap-2">
          <Label htmlFor={ids.po}>Their PO</Label>
          <Input
            id={ids.po}
            autoComplete="off"
            value={customerPo}
            onChange={(e) => setCustomerPo(e.target.value)}
          />
        </div>
        <div className="grid content-start gap-2">
          <Label htmlFor={ids.wanted}>Wanted by</Label>
          <Input
            id={ids.wanted}
            type="date"
            value={wantedBy}
            onChange={(e) => setWantedBy(e.target.value)}
          />
        </div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={ids.note}>
          What they said yes to{" "}
          <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Textarea
          id={ids.note}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Anything else whoever makes the order should know…"
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || badQuantity}>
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
  const { undo, pending } = useUndoDecision(onChanged);
  if (!awaitsConversion(quote)) return null;
  const won = quote.events.findLast((e) => e.action === "won");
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
        <Button size="sm" variant="outline" disabled={pending} onClick={() => void undo(quote)}>
          Not won yet
        </Button>
      )}
    </>
  );
}
