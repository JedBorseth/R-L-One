import { useAtomValue } from "@effect/atom-react";
import {
  type DocumentEmail,
  type DocumentEmailing,
  EMAIL_LINK_DAYS,
  EMAIL_PDF_MAX_BYTES,
  type EmailedDocument,
  type EmailRecipientSource,
  goesAsLink,
  STAFF_EMAIL_DOMAIN,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ClipboardCopyIcon, LinkIcon, MailWarningIcon, SendIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { type PdfState, usePdfViewer } from "@/components/pdf/kit/pdf-frame";
import { recipientsOf } from "@/components/quotes/sent-how";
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
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { documentEmailingAtom } from "@/rpc/document-emails";
import type { EmailStep } from "./email-steps";

/** The one address RL One emails from (the server's rule; shown here only). */
export const ORDERS_MAILBOX = "orders@rlpackaging.ca";

/** What the sender wrote, checked, with the PDF as it was previewed. */
export interface EmailMessage {
  readonly recipients: ReadonlyArray<string>;
  readonly subject: string;
  readonly body: string;
  /** Empty for an email without a PDF. */
  readonly pdf: Uint8Array;
  /** Where RL One is open, for a link to a file too big to attach. */
  readonly site: string;
}

interface Props {
  readonly document: EmailedDocument;
  /** The documents' numbers, as `getDocumentEmailing` takes them. */
  readonly numbers: ReadonlyArray<number>;
  /** Whose letter, for a price increase. */
  readonly customerCode?: string;
  /** What it is, in a sentence: "invoice 500123". */
  readonly name: string;
  readonly subject: string;
  /** The message to start from. It follows the options until the sender types over it. */
  readonly body: string;
  /** The PDF that goes with it, shown before it is sent. Left out for an email without one. */
  readonly pdf?: PdfState;
  /** The PDF's file name, without ".pdf". */
  readonly pdfName?: string;
  /** The other files that go with it. */
  readonly files?: ReadonlyArray<{ readonly fileName: string; readonly sizeBytes: number }>;
  /** Choices of its own, above the message. */
  readonly options?: ReactNode;
  /** Why it can't be sent as it stands. */
  readonly blocked?: string | null;
  /** Offers the message to copy, for a text or an email of one's own. */
  readonly copyable?: boolean;
  /** Which of several emails this is, looked over one after another. */
  readonly step?: EmailStep;
  readonly send: (message: EmailMessage) => Promise<Exit.Exit<DocumentEmail, unknown>>;
}

/**
 * Email a document from orders@: who to (the contact marked for it), the subject, the message
 * and the PDF as it will go, all to look over first. Nothing is sent until Send email is
 * pressed. When it doesn't go out the dialog says why and stays open.
 */
export function DocumentEmailDialog({
  title,
  description,
  open,
  onOpenChange,
  ...form
}: Props & {
  readonly title: string;
  readonly description: ReactNode;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={form.pdf ? "sm:max-w-5xl" : "sm:max-w-lg"}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {form.step && form.step.of > 1 && (
            <p className="text-muted-foreground text-sm font-medium">
              Email {form.step.at} of {form.step.of}
            </p>
          )}
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {open && (
          <EmailForm
            {...form}
            onClose={() => onOpenChange(false)}
            onSent={() => (form.step ? form.step.next(true) : onOpenChange(false))}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

const SOURCE: { readonly [S in EmailRecipientSource]: string } = {
  marked: "marked for this on the contact",
  delivery: "the delivery address's contact",
  order: "the contact on the order",
  item: "the contact on the item",
  account: "the account's own email",
};

/** A staff address, on file by mistake as where a customer's or supplier's papers go. */
const isOwnAddress = (email: string) =>
  email.trim().toLowerCase().endsWith(`@${STAFF_EMAIL_DOMAIN}`);

/** Who the address offered is, and where it came from. */
const offeredText = ({ recipients }: DocumentEmailing): string => {
  const [first] = recipients;
  if (first === undefined) {
    return "No address on file for this. Type one, or mark a contact to get these.";
  }
  const names = [...new Set(recipients.map((r) => r.name).filter((n) => n !== ""))];
  return `${names.length === 0 ? "This is" : `${names.join(", ")}:`} ${SOURCE[first.source]}. Commas separate addresses.`;
};

function EmailForm({
  document,
  numbers,
  customerCode,
  name,
  subject: firstSubject,
  body: firstBody,
  pdf,
  pdfName = name,
  files = [],
  options,
  blocked = null,
  copyable = false,
  step,
  send,
  onClose,
  onSent,
}: Props & { readonly onClose: () => void; readonly onSent: () => void }) {
  const ids = { to: useId(), subject: useId(), body: useId() };
  const result = useAtomValue(documentEmailingAtom(document, numbers, customerCode));
  const emailing = AsyncResult.isSuccess(result) ? result.value : null;
  // Null until typed over: what loads (or an option changes) shows until then.
  const [typedTo, setTo] = useState<string | null>(null);
  const [typedSubject, setSubject] = useState<string | null>(null);
  const [typedBody, setBody] = useState<string | null>(null);
  const [notSent, setNotSent] = useState<DocumentEmail | null>(null);
  const [pending, setPending] = useState(false);
  useDirtyDialog(typedTo !== null || typedSubject !== null || typedBody !== null);
  useSavingDialog(pending);
  const to = typedTo ?? emailing?.recipients.map((r) => r.email).join(", ") ?? "";
  const subject = typedSubject ?? firstSubject;
  const body = typedBody ?? firstBody;
  const lastSent = emailing?.emails.findLast((e) => e.outcome === "sent");
  const tooBig = pdf?.status === "ready" && pdf.blob.size > EMAIL_PDF_MAX_BYTES;
  const stopped =
    blocked ??
    (tooBig
      ? `This PDF is too big to email from here.${numbers.length > 1 ? " Untick some to send fewer at once, or download" : " Download"} it and send it from your own mailbox.`
      : null);
  const going = [
    ...(pdf?.status === "ready" ? [{ fileName: `${pdfName}.pdf`, sizeBytes: pdf.blob.size }] : []),
    ...files,
  ];
  const asLink = goesAsLink(going.map((f) => f.sizeBytes));
  const linked = tooBig ? [] : going.filter((_, i) => asLink[i]).map((f) => f.fileName);

  const submit = async () => {
    const recipients = recipientsOf(to);
    const problem =
      recipients.length === 0
        ? `Add who to email ${name} to`
        : subject.trim() === ""
          ? "Give the email a subject"
          : body.trim() === ""
            ? "The email has no text"
            : null;
    if (problem !== null) {
      toast.error(problem);
      return;
    }
    setPending(true);
    setNotSent(null);
    const bytes =
      pdf?.status === "ready" ? new Uint8Array(await pdf.blob.arrayBuffer()) : new Uint8Array();
    const exit = await send({
      recipients,
      subject: subject.trim(),
      body,
      pdf: bytes,
      site: window.location.origin,
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      toast.error(`Couldn't email ${name}`, { description: describeExit(exit) ?? undefined });
      return;
    }
    if (exit.value.outcome !== "sent") {
      // Nothing went out, so nothing was recorded as sent: say why and stay open.
      setNotSent(exit.value);
      return;
    }
    toast.success(`Emailed ${name}`, { description: exit.value.detail || undefined });
    onSent();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      toast.success("Message copied: paste it into an email or a text");
    } catch {
      toast.error("Couldn't copy: your browser blocked the clipboard");
    }
  };

  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className={cn("grid min-w-0 gap-4", pdf && "lg:grid-cols-2")}>
        <div className="grid min-w-0 content-start gap-4">
          {lastSent && (
            <p className="bg-muted/60 rounded-lg px-3 py-2 text-sm" data-testid="already-emailed">
              Emailed {dateTime(lastSent.sentAt)}
              {lastSent.sentByName && <> by {lastSent.sentByName}</>}
              {lastSent.recipients.length > 0 && <> to {lastSent.recipients.join(", ")}</>}.
            </p>
          )}
          <div className="grid gap-2">
            <Label htmlFor={ids.to}>To</Label>
            <Input
              id={ids.to}
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="buyer@example.com, another@example.com"
              autoComplete="off"
            />
            {typedTo === null && emailing?.recipients.some((r) => isOwnAddress(r.email)) && (
              <p role="note" className="text-warning-ink text-xs font-medium">
                The address on file is one of RL Packaging's own, so this won't reach them. Type
                theirs here, and put it on their record.
              </p>
            )}
            {emailing && (
              <p className="text-muted-foreground text-xs">
                {offeredText(emailing)} It goes from {ORDERS_MAILBOX}.{" "}
                {emailing.copyTo === null
                  ? "Replies come back there."
                  : `You get a copy at ${emailing.copyTo}, and replies come to you.`}
              </p>
            )}
          </div>
          {options}
          <div className="grid gap-2">
            <Label htmlFor={ids.subject}>Subject</Label>
            <Input
              id={ids.subject}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={ids.body}>Message</Label>
            <Textarea
              id={ids.body}
              rows={12}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="text-sm"
            />
          </div>
        </div>
        {pdf && <PdfPreview pdf={pdf} fileName={pdfName} name={name} />}
      </div>
      {linked.length > 0 && (
        <Alert>
          <LinkIcon />
          <AlertTitle>Too big to attach, so it goes as a link</AlertTitle>
          <AlertDescription>
            The email has a link to download {linked.join(", ")}. It works for {EMAIL_LINK_DAYS}{" "}
            days, for anyone who has it.
          </AlertDescription>
        </Alert>
      )}
      {stopped !== null && (
        <Alert>
          <MailWarningIcon />
          <AlertTitle>Can't email it yet</AlertTitle>
          <AlertDescription>{stopped}</AlertDescription>
        </Alert>
      )}
      {notSent !== null && (
        <Alert variant={notSent.outcome === "failed" ? "destructive" : "default"}>
          <MailWarningIcon />
          <AlertTitle>{notSent.outcome === "failed" ? "Couldn't send" : "Not sent"}</AlertTitle>
          <AlertDescription>
            {notSent.detail || "The email didn't go out."} Nothing was recorded as sent.
          </AlertDescription>
        </Alert>
      )}
      <DialogFooter className="gap-2 sm:justify-between">
        {copyable ? (
          <Button type="button" variant="ghost" onClick={() => void copy()}>
            <ClipboardCopyIcon />
            Copy message
          </Button>
        ) : (
          <span />
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {step && step.of > 1 ? "Stop here" : "Cancel"}
          </Button>
          {step && step.of > 1 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => step.next(false)}
              disabled={pending}
            >
              Skip
            </Button>
          )}
          <Button
            type="submit"
            disabled={
              pending ||
              stopped !== null ||
              emailing === null ||
              (pdf !== undefined && pdf.status !== "ready")
            }
          >
            <SendIcon />
            {pending ? "Sending…" : "Send email"}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

/** The PDF as it will go, with a download for sending it another way. */
function PdfPreview({
  pdf,
  fileName,
  name,
}: {
  readonly pdf: PdfState;
  readonly fileName: string;
  readonly name: string;
}) {
  const view = usePdfViewer(pdf, { fileName, title: `Preview of ${name}` });
  return (
    <div className="grid min-w-0 content-start gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{fileName}.pdf</span>
        {view.download}
      </div>
      <div className="[&_iframe]:h-[26rem] [&_iframe]:min-h-0">{view.frame}</div>
    </div>
  );
}
