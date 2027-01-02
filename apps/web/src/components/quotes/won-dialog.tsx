import { useAtomSet } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import { wonNote } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { parseWholeQuantity, quantityProblem } from "@/lib/quantity";
import { quoteWorkflowKeys, setQuoteStatusAtom } from "@/rpc/quote-workflow";
import { QuotePriceCautions } from "./price-cautions";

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
        <DialogHead title={<>Mark quote {quote.reference} won</>}>
          It goes to To convert, for whoever makes the item and the order. Its follow-ups close.
        </DialogHead>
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
    <form className="grid gap-4" onSubmit={submits(submit)}>
      <p className="text-muted-foreground text-sm">
        Fill in what they told you: the order starts from it. Leave out what you don't know.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <Labelled id={ids.quantity} label="Quantity" className="content-start">
          <Input
            id={ids.quantity}
            inputMode="numeric"
            autoComplete="off"
            value={quantity}
            aria-invalid={badQuantity || undefined}
            onChange={(e) => setQuantity(e.target.value)}
          />
          {badQuantity && <p className="text-destructive text-xs">{quantityProblem(quantity)}.</p>}
        </Labelled>
        <Labelled id={ids.po} label="Their PO" className="content-start">
          <Input
            id={ids.po}
            autoComplete="off"
            value={customerPo}
            onChange={(e) => setCustomerPo(e.target.value)}
          />
        </Labelled>
        <Labelled id={ids.wanted} label="Wanted by" className="content-start">
          <Input
            id={ids.wanted}
            type="date"
            value={wantedBy}
            onChange={(e) => setWantedBy(e.target.value)}
          />
        </Labelled>
      </div>
      <Labelled
        id={ids.note}
        label={
          <>
            What they said yes to{" "}
            <span className="text-muted-foreground font-normal">(optional)</span>
          </>
        }
      >
        <Textarea
          id={ids.note}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Anything else whoever makes the order should know…"
        />
      </Labelled>
      <DialogButtons
        onCancel={onCancel}
        locked={pending}
        save={pending ? "Saving…" : "Mark won"}
        disabled={pending || badQuantity}
      />
    </form>
  );
}
