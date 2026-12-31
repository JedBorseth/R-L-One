import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  openParts,
  partLetter,
  QUOTE_PDF_MAX_BYTES,
  type Quote,
  type QuoteEmail,
  setPriceProblem,
} from "@rl-one/domain";
import type { QuotingContext } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ClipboardCopyIcon, MailWarningIcon, SendIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { ORDERS_MAILBOX } from "@/components/email/document-email-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useQuoteCurrency } from "@/lib/customer-currency";
import { describeExit } from "@/lib/errors";
import { formatCadIn, formatInteger } from "@/lib/format";
import { quotingSetupAtom } from "@/rpc/quote-workflow";
import { emailQuoteMutation, quoteKeys, sendQuoteMutation } from "@/rpc/quotes";
import { ExpiredNotice } from "./expired-notice";
import type { QuotePdfInput } from "./pdf/quote-pdf-data";
import { blobBytes, makeQuotePdf, useQuotePdfInput } from "./pdf/use-quote-pdf";
import { QuotePriceCautions } from "./price-cautions";
import { cadTotal, cadUnit, copyBreaks } from "./quote-copy";
import { quotesText } from "./quote-text";
import {
  LoadQuoteContact,
  NO_CONTACT,
  NoRecipient,
  recipientsOf,
  SentHowFields,
  sentHowProblem,
  sentTo,
  useSentHow,
} from "./sent-how";
import {
  LoadQuotes,
  quoteFileName,
  useCanPrintQuotes,
  useQuotingContext,
} from "./workflow/print-page";

/**
 * Send the quote and record the send: how it went, who to, a note, and (kept by the server) the
 * prices as they went. Either RL One emails the quote text from orders@, with the customer's
 * copy attached as a PDF made here in the browser, and records the send once it has gone, or
 * staff send it from their own mailbox, hand it over or read it out, and record it here. A draft
 * becomes sent; a sent quote gets another entry.
 */
export function SendQuoteDialog({
  quote,
  open,
  onOpenChange,
  onDone,
  onChanged,
  onRequoted,
}: {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone: (quote: Quote) => void;
  /** An expired draft was dated today; the dialog stays open. */
  readonly onChanged: (quote: Quote) => void;
  /** An expired sent quote was requoted instead. */
  readonly onRequoted: (quote: Quote) => void;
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
            Email it from {ORDERS_MAILBOX} here, or give it to the customer yourself (from your own
            mailbox, in person or by phone) and record how it went. The prices as sent are kept with
            the record.
          </DialogDescription>
        </DialogHeader>
        {open && <ExpiredNotice quote={quote} onRedated={onChanged} onRequoted={onRequoted} />}
        {open && (
          // Dated today, the quote text to send is written again.
          <SendForm
            key={quote.quoteDate}
            quote={quote}
            onCancel={() => onOpenChange(false)}
            onDone={onDone}
          />
        )}
      </DialogContent>
    </Dialog>
  );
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
  const emailQuote = useAtomSet(emailQuoteMutation, { mode: "promiseExit" });
  const [mode, setMode] = useState<"record" | "email">("record");
  const [how, setHow] = useSentHow();
  const [contact, setContact] = useState(NO_CONTACT);
  const [note, setNote] = useState("");
  /** Every part of the multi-part quote it is in goes with it; its own number alone. */
  const parts = quote.set === null || quote.status === "lost" ? [] : openParts(quote.set.parts);
  const references = parts.length > 1 ? parts.map((p) => p.reference) : [quote.reference];
  const [subject, setSubject] = useState(
    `${references.length > 1 ? "Quotes" : "Quote"} ${references.join(", ")}`,
  );
  const setProblem =
    quote.set === null ? null : setPriceProblem({ priceBy: quote.set.priceBy, parts });
  const keys = [quote, ...parts].flatMap((q) => quoteKeys(q.quoteNo));
  /** The message as staff changed it; null while it is still the quote text. */
  const [typed, setTyped] = useState<string | null>(null);
  const [notSent, setNotSent] = useState<QuoteEmail | null>(null);
  const [pending, setPending] = useState(false);
  const canPrint = useCanPrintQuotes();
  const { user } = useAccess();
  const [pdfInput, setPdfInput] = useState<PdfInputState>("loading");
  const toId = useId();
  const noteId = useId();
  const subjectId = useId();
  const bodyId = useId();
  const first = quote.status === "draft";
  const emailing = mode === "email";
  /** Who the email from orders@ goes to: always addresses, whatever I sent it myself says. */
  const emailTo = how.to ?? contact.email;

  /** The quote text; null until what the customer's copy says has loaded. */
  const text = useMemo(() => {
    if (typeof pdfInput === "string") return null;
    return quotesText({
      items: pdfInput.items,
      settings: pdfInput.settings,
      accountInUsd: pdfInput.customer?.currencyCode === "USD",
      showUsd: pdfInput.showUsd,
    });
  }, [pdfInput]);
  const body = typed ?? text ?? "";

  const copy = async () => {
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Quote text copied");
    } catch {
      toast.error("Couldn't copy: your browser blocked the clipboard");
    }
  };

  const record = async (list: ReadonlyArray<string>) => {
    setPending(true);
    const exit = await send({
      payload: {
        quoteNo: quote.quoteNo,
        method: how.method,
        recipients: list,
        ...(note.trim() === "" ? {} : { note: note.trim() }),
      },
      reactivityKeys: keys,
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

  const email = async (list: ReadonlyArray<string>) => {
    if (typed === null && text === null) {
      toast.error(
        pdfInput === "failed"
          ? "Couldn't load the quote text. Reload to try again."
          : "The quote text is still loading. Try again in a moment.",
      );
      return;
    }
    if (subject.trim() === "" || body.trim() === "") {
      toast.error(subject.trim() === "" ? "Give the email a subject" : "The email has no text");
      return;
    }
    let pdf: Uint8Array | null = null;
    if (canPrint) {
      if (pdfInput === "loading") {
        toast.error("The PDF is still loading. Try again in a moment.");
        return;
      }
      if (pdfInput === "failed") {
        toast.error("Couldn't load what the PDF prints. Reload to try again.");
        return;
      }
      setPending(true);
      try {
        const made = await makeQuotePdf(
          pdfInput,
          quoteFileName(parts.length > 1 ? parts : [quote]),
        );
        pdf = await blobBytes(made.blob);
      } catch (error) {
        setPending(false);
        toast.error("Couldn't make the PDF", {
          description: error instanceof Error ? error.message : undefined,
        });
        return;
      }
      if (pdf.byteLength > QUOTE_PDF_MAX_BYTES) {
        setPending(false);
        toast.error("The PDF is too big to email", {
          description: "Download it from the customer's copy and send it from your own mailbox.",
        });
        return;
      }
    }
    setPending(true);
    setNotSent(null);
    const exit = await emailQuote({
      payload: {
        quoteNo: quote.quoteNo,
        recipients: list,
        subject: subject.trim(),
        body,
        ...(note.trim() === "" ? {} : { note: note.trim() }),
        ...(pdf === null ? {} : { pdf }),
      },
      reactivityKeys: keys,
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      toast.error("Couldn't send the quote", { description: describeExit(exit) ?? undefined });
      return;
    }
    const { quote: updated, email: sent } = exit.value;
    if (sent.outcome !== "sent") {
      // Nothing went out, so nothing was recorded on the quote: say why and stay open.
      setNotSent(sent);
      return;
    }
    toast.success(`Quote ${quote.reference} emailed`, {
      description: sent.detail || undefined,
    });
    onDone(updated);
    onCancel();
  };

  const submit = () => {
    const list = recipientsOf(emailing ? emailTo : sentTo(how, contact));
    if (setProblem !== null) {
      toast.error("The parts can't go to the customer yet", { description: setProblem });
      return;
    }
    const problem = emailing
      ? list.length === 0
        ? "Add who to email the quote to"
        : null
      : sentHowProblem(how, contact);
    if (problem) {
      toast.error(problem);
      return;
    }
    void (emailing ? email(list) : record(list));
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <LoadQuoteContact quotes={[quote]} onContact={setContact} />
      <LoadPdfInput quote={quote} onInput={setPdfInput} />
      <Tabs
        value={mode}
        onValueChange={(v) => {
          setMode(v === "email" ? "email" : "record");
          setNotSent(null);
        }}
      >
        <TabsList aria-label="How the quote goes">
          <TabsTrigger value="record">I sent it myself</TabsTrigger>
          <TabsTrigger value="email">Email from orders@</TabsTrigger>
        </TabsList>
      </Tabs>
      <SentPrices quote={quote} />
      <QuotePriceCautions quote={quote} sent />
      {parts.length > 1 && (
        <p role="note" className="bg-muted/60 rounded-lg px-3 py-2 text-sm">
          It goes with the other parts of the multi-part quote, and each is recorded as sent:{" "}
          {parts.map((p) => `${partLetter(p.seq)} (${p.reference})`).join(", ")}.
        </p>
      )}
      {setProblem !== null && (
        <p role="alert" className="text-critical-ink text-sm">
          {setProblem}.
        </p>
      )}
      {emailing ? (
        <div className="grid gap-2">
          <Label htmlFor={toId}>To</Label>
          <Input
            id={toId}
            value={emailTo}
            onChange={(e) => setHow({ ...how, to: e.target.value })}
            placeholder="buyer@example.com, another@example.com"
            autoComplete="off"
          />
          <p className="text-muted-foreground text-xs">
            Email addresses, separated by commas. It goes from {ORDERS_MAILBOX}. You get a copy at{" "}
            {user.email}, and replies come to you.
          </p>
          {emailTo === "" && <NoRecipient contact={contact} />}
        </div>
      ) : (
        <SentHowFields how={how} contact={contact} onChange={setHow} />
      )}
      {emailing && (
        <>
          <div className="grid gap-2">
            <Label htmlFor={subjectId}>Subject</Label>
            <Input
              id={subjectId}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={bodyId}>Message</Label>
            <Textarea
              id={bodyId}
              rows={10}
              value={body}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={pdfInput === "failed" ? "Couldn't load the quote text" : "Loading…"}
              className="font-mono text-xs"
            />
            <p className="text-muted-foreground text-xs">
              The quote text, as Copy quote text gives it. Change anything before you send.{" "}
              {canPrint
                ? "The customer's copy goes with it as a PDF."
                : "Your role can't see the customer's copy, so no PDF goes with it."}
            </p>
          </div>
        </>
      )}
      <div className="grid gap-2">
        <Label htmlFor={noteId}>
          Note <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Textarea
          id={noteId}
          rows={emailing ? 2 : 3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={
            emailing ? "For the sent log, not the email" : "What you told them, follow-up date…"
          }
        />
      </div>
      {notSent !== null && (
        <Alert variant={notSent.outcome === "failed" ? "destructive" : "default"}>
          <MailWarningIcon />
          <AlertTitle>{notSent.outcome === "failed" ? "Couldn't send" : "Not sent"}</AlertTitle>
          <AlertDescription>
            {notSent.detail || "The email didn't go out."} Nothing was recorded on the quote.
          </AlertDescription>
        </Alert>
      )}
      <DialogFooter className="gap-2 sm:justify-between">
        {emailing ? (
          <span />
        ) : (
          <Button type="button" variant="ghost" onClick={copy} disabled={text === null}>
            <ClipboardCopyIcon />
            {pdfInput === "failed" ? "Couldn't load the quote text" : "Copy quote text"}
          </Button>
        )}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          {emailing ? (
            <Button type="submit" disabled={pending}>
              <SendIcon />
              {pending ? "Sending…" : "Send email"}
            </Button>
          ) : (
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : first ? "Mark sent" : "Record send"}
            </Button>
          )}
        </div>
      </DialogFooter>
    </form>
  );
}

/** What the customer's copy says (the quote text and the PDF): loading, loaded, or failed. */
type PdfInputState = QuotePdfInput | "loading" | "failed";

/** Loads what the customer's copy of `quote` prints, and reports it through `onInput`. */
function LoadPdfInput({
  quote,
  onInput,
}: {
  readonly quote: Quote;
  readonly onInput: (input: PdfInputState) => void;
}) {
  const setup = useAtomValue(quotingSetupAtom);
  const ctx = useQuotingContext();
  const failed = AsyncResult.isFailure(setup);
  useEffect(() => {
    if (failed) onInput("failed");
  }, [failed, onInput]);
  return ctx === null ? null : (
    <LoadQuotes nos={[quote.quoteNo]} fallback={null}>
      {(quotes) => <PdfInput quote={quote} quotes={quotes} ctx={ctx} onInput={onInput} />}
    </LoadQuotes>
  );
}

function PdfInput({
  quote,
  quotes: loaded,
  ctx,
  onInput,
}: {
  readonly quote: Quote;
  /** It and the other parts of the multi-part quote it is in. */
  readonly quotes: ReadonlyArray<Quote>;
  readonly ctx: QuotingContext;
  readonly onInput: (input: PdfInputState) => void;
}) {
  const quotes = useMemo(
    () =>
      loaded
        .map((q) => (q.quoteNo === quote.quoteNo ? quote : q))
        .sort((a, b) => letterOf(a) - letterOf(b)),
    [loaded, quote],
  );
  const input = useQuotePdfInput({ quotes, ctx });
  useEffect(() => {
    onInput(input ?? "loading");
  }, [input, onInput]);
  return null;
}

const letterOf = (q: Quote) => q.set?.parts.find((p) => p.quoteNo === q.quoteNo)?.seq ?? 0;

/** The prices going out, and the quantities kept back (the Send ticks beside the prices). */
function SentPrices({ quote }: { readonly quote: Quote }) {
  const sent = copyBreaks(quote);
  const kept = quote.breaks.filter((b) => b.quantity > 0 && !sent.includes(b));
  // As the customer's copy prints them: each, or per M.
  const currency = useQuoteCurrency(quote);
  const price = (v: number) =>
    quote.copy.priceUnit === "per_m"
      ? `${formatCadIn(v * 1000, currency, cadTotal)} per M`
      : formatCadIn(v, currency, cadUnit);
  return (
    <div className="bg-muted/60 grid gap-1 rounded-lg px-3 py-2 text-sm">
      <ul aria-label="Prices going out" className="flex flex-wrap gap-x-4 gap-y-0.5 tabular-nums">
        {sent.map((b) => (
          <li key={b.seq}>
            {formatInteger(b.quantity)}
            {b.unitPrice !== null && <> at {price(b.unitPrice)}</>}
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
