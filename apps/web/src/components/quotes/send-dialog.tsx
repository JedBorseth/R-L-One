import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CustomerCode, Quote } from "@rl-one/domain";
import { quoteEngine } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ClipboardCopyIcon } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger, formatMoney } from "@/lib/format";
import { contactsAtom } from "@/rpc/customers";
import { quoteKeys, sendQuoteMutation } from "@/rpc/quotes";
import { formatQuotedUnitPrice } from "./price-table";
import { copyBreaks } from "./quote-document";

/**
 * Record a send: who the quote went to, a note, and (kept by the server) the prices as they
 * went. Staff send the email themselves from their own mailbox; this is the log of it. A draft
 * becomes sent; a sent quote gets another entry.
 */
export function SendQuoteDialog({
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
  const first = quote.status === "draft";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {first ? "Send" : "Log another send of"} quote {quote.reference}
          </DialogTitle>
          <DialogDescription>
            Email the quote from your own mailbox (print it to PDF, or paste the quote text), then
            record who it went to. The prices as sent are kept with the record.
          </DialogDescription>
        </DialogHeader>
        {open && <SendForm quote={quote} onCancel={() => onOpenChange(false)} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

/** What pallets cost, as a line of the quote text. */
const palletText = ({ copy }: Quote): ReadonlyArray<string> =>
  copy.palletPrice === null
    ? []
    : copy.palletPrice === 0
      ? ["Pallets included.", ""]
      : [
          `Pallets are extra: ${formatMoney(copy.palletPrice)} per ${copy.palletSize.trim() ? `${copy.palletSize.trim()} ` : ""}pallet.`,
          "",
        ];

/** The quote as plain text, to paste into an email: the quantities ticked to send. */
export function quoteText(quote: Quote): string {
  const unit = quoteEngine(quote.quoteType).unit === "boxes" ? "boxes" : "pcs";
  const lines = [
    `Quote ${quote.reference}${quote.customerName ? ` for ${quote.customerName}` : ""}`,
    quote.title || quote.description,
    ...(quote.title && quote.description ? [quote.description] : []),
    "",
    ...copyBreaks(quote).map(
      (b) =>
        `${formatInteger(b.quantity)} ${unit}: ${b.unitPrice === null ? "—" : formatQuotedUnitPrice(b.unitPrice)} each (${formatMoney(b.total)})`,
    ),
    "",
    ...palletText(quote),
    `Prices in CAD, valid until ${formatDate(quote.validUntil)}.`,
    ...(quote.customerNotes.trim() ? ["", quote.customerNotes.trim()] : []),
  ];
  return lines.join("\n");
}

function SendForm({
  quote,
  onCancel,
  onDone,
}: {
  readonly quote: Quote;
  readonly onCancel: () => void;
  readonly onDone: (quote: Quote) => void;
}) {
  const send = useAtomSet(sendQuoteMutation, { mode: "promiseExit" });
  const [recipients, setRecipients] = useState("");
  const [touched, setTouched] = useState(false);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const toId = useId();
  const noteId = useId();
  const first = quote.status === "draft";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(quoteText(quote));
      toast.success("Quote text copied");
    } catch {
      toast.error("Couldn't copy: your browser blocked the clipboard");
    }
  };

  const submit = async () => {
    const list = recipients
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter((s) => s !== "");
    if (list.length === 0) {
      toast.error("Add who the quote went to");
      return;
    }
    setPending(true);
    const exit = await send({
      payload: {
        quoteNo: quote.quoteNo,
        recipients: list,
        ...(note.trim() === "" ? {} : { note: note.trim() }),
      },
      reactivityKeys: quoteKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(first ? `Quote ${quote.reference} sent` : "Send recorded");
      onDone(exit.value);
      onCancel();
      return;
    }
    toast.error("Couldn't record the send", { description: describeExit(exit) ?? undefined });
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {quote.customerCode !== null && quote.contactId !== null && !touched && (
        <ContactEmail
          customerCode={quote.customerCode as CustomerCode}
          contactId={quote.contactId}
          onEmail={setRecipients}
        />
      )}
      <SentPrices quote={quote} />
      <div className="grid gap-2">
        <Label htmlFor={toId}>Sent to</Label>
        <Input
          id={toId}
          value={recipients}
          onChange={(e) => {
            setTouched(true);
            setRecipients(e.target.value);
          }}
          placeholder="buyer@example.com, another@example.com"
          autoComplete="off"
        />
        <p className="text-muted-foreground text-xs">Email addresses, separated by commas.</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={noteId}>
          Note <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Textarea
          id={noteId}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="What you told them, follow-up date…"
        />
      </div>
      <DialogFooter className="gap-2 sm:justify-between">
        <Button type="button" variant="ghost" onClick={copy}>
          <ClipboardCopyIcon />
          Copy quote text
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : first ? "Mark sent" : "Record send"}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

/** The prices going out, and the quantities kept back (the Send ticks beside the prices). */
function SentPrices({ quote }: { readonly quote: Quote }) {
  const sent = copyBreaks(quote);
  const kept = quote.breaks.filter((b) => b.quantity > 0 && !sent.includes(b));
  return (
    <div className="bg-muted/60 grid gap-1 rounded-lg px-3 py-2 text-sm">
      <ul aria-label="Prices going out" className="flex flex-wrap gap-x-4 gap-y-0.5 tabular-nums">
        {sent.map((b) => (
          <li key={b.seq}>
            {formatInteger(b.quantity)}
            {b.unitPrice !== null && <> at {formatQuotedUnitPrice(b.unitPrice)}</>}
          </li>
        ))}
      </ul>
      {kept.length > 0 && (
        <p className="text-muted-foreground text-xs">
          Not sent: {kept.map((b) => formatInteger(b.quantity)).join(", ")}. Change the Send ticks
          beside the prices to send {kept.length === 1 ? "it" : "them"} too.
        </p>
      )}
    </div>
  );
}

/** Fills the recipients with the quote contact's email once the contacts load. */
function ContactEmail({
  customerCode,
  contactId,
  onEmail,
}: {
  readonly customerCode: CustomerCode;
  readonly contactId: number;
  readonly onEmail: (email: string) => void;
}) {
  const result = useAtomValue(contactsAtom(customerCode));
  const email = AsyncResult.isSuccess(result)
    ? (result.value.find((c) => c.id === contactId)?.email ?? "")
    : "";
  useEffect(() => {
    if (email !== "") onEmail(email);
  }, [email, onEmail]);
  return null;
}
