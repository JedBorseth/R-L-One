import type { Quote } from "@rl-one/domain";
import { wonNote } from "@rl-one/domain/quoting";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, submits } from "@/components/dialog-parts";
import { inToast } from "@/lib/in-toast";
import { parseWholeQuantity, quantityProblem } from "@/lib/quantity";
import { useSave } from "@/lib/use-save";
import { quoteWorkflowKeys, setQuoteStatusAtom } from "@/rpc/quote-workflow";
import { Aside, FormDialog, LineField, NoteField, type QuoteDialogProps } from "./parts";
import { QuotePriceCautions } from "./price-cautions";

/** Mark a quote won before anybody converts it: it waits in To convert. */
export function WonQuoteDialog({ quote, onDone, ...dialog }: QuoteDialogProps) {
  return (
    <FormDialog
      {...dialog}
      title={`Mark quote ${quote.reference} won`}
      about="It goes to To convert, for whoever makes the item and the order. Its follow-ups close."
    >
      {(close) => (
        <>
          <QuotePriceCautions quote={quote} />
          <WonForm quote={quote} onCancel={close} onDone={onDone} />
        </>
      )}
    </FormDialog>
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
  const win = useSave(
    setQuoteStatusAtom,
    quoteWorkflowKeys(quote.quoteNo),
    inToast("Couldn't mark the quote won"),
  );
  const [note, setNote] = useState("");
  const [quantity, setQuantity] = useState("");
  const [customerPo, setCustomerPo] = useState("");
  const [wantedBy, setWantedBy] = useState("");
  const count = quantity.trim() === "" ? null : parseWholeQuantity(quantity);
  const badQuantity = quantity.trim() !== "" && !(count !== null && count > 0);
  const submit = async () => {
    if (badQuantity) return;
    const said = wonNote({ quantity: count, customerPo, wantedBy: wantedBy || null, note });
    const saved = await win.run({
      quoteNo: quote.quoteNo,
      status: "won",
      ...(said === "" ? {} : { note: said }),
    });
    if (!saved) return;
    toast.success(`Quote ${quote.reference} won: waiting to be converted`);
    onDone(saved.value);
  };
  return (
    <form className="grid gap-4" onSubmit={submits(submit)}>
      <p className="text-muted-foreground text-sm">
        Fill in what they told you: the order starts from it. Leave out what you don't know.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <LineField
          label="Quantity"
          fieldClass="content-start"
          inputMode="numeric"
          autoComplete="off"
          value={quantity}
          aria-invalid={badQuantity || undefined}
          onType={setQuantity}
        >
          {badQuantity && <p className="text-destructive text-xs">{quantityProblem(quantity)}.</p>}
        </LineField>
        <LineField
          label="Their PO"
          fieldClass="content-start"
          autoComplete="off"
          value={customerPo}
          onType={setCustomerPo}
        />
        <LineField
          label="Wanted by"
          fieldClass="content-start"
          type="date"
          value={wantedBy}
          onType={setWantedBy}
        />
      </div>
      <NoteField
        label={<Aside label="What they said yes to" />}
        rows={3}
        value={note}
        onType={setNote}
        placeholder="Anything else whoever makes the order should know…"
      />
      <DialogButtons
        onCancel={onCancel}
        locked={win.busy}
        save={win.busy ? "Saving…" : "Mark won"}
        disabled={win.busy || badQuantity}
      />
    </form>
  );
}
