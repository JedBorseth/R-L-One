import { useAtomSet } from "@effect/atom-react";
import type { CompanySettings, PriceIncreaseLetter } from "@rl-one/domain";
import { MailIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { DocumentEmailDialog } from "@/components/email/document-email-dialog";
import { useMayEmail } from "@/components/email/email-access";
import { EmailLog, useDocumentEmails } from "@/components/email/email-log";
import { type EmailStep, EmailSteps } from "@/components/email/email-steps";
import { signOff } from "@/components/email/sign-off";
import { useMadePdf } from "@/components/pdf/kit/pdf-frame";
import { useLetterhead } from "@/components/pdf/use-letterhead";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { documentEmailKeys, emailPriceLetterMutation } from "@/rpc/document-emails";
import { letterHeading, longDate } from "./letter-wording";
import { makeLettersPdf } from "./pdf/use-letter-pdf";

/**
 * Email customers their price increase letters, one after another, each looked over and sent or
 * skipped. Only once the increase is approved: a draft's prices can still change.
 */
export function EmailLettersButton({
  letters,
}: {
  readonly letters: ReadonlyArray<PriceIncreaseLetter>;
}) {
  const mayEmail = useMayEmail("price_increase");
  const [open, setOpen] = useState(false);
  if (!mayEmail || letters.length === 0 || letters.some((l) => l.status !== "applied")) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <MailIcon />
        {letters.length === 1 ? "Email letter" : "Email letters"}
      </Button>
      {open && (
        <EmailSteps items={letters} onClose={() => setOpen(false)}>
          {(letter, step, stop) => (
            <EmailLetter key={letter.customerCode} letter={letter} step={step} onClose={stop} />
          )}
        </EmailSteps>
      )}
    </>
  );
}

/** What the email says; the letter itself is the PDF. */
export const letterEmailText = (
  letter: PriceIncreaseLetter,
  senderName: string,
  company: CompanySettings | null,
): string =>
  [
    "Hello,",
    "",
    `Attached is our letter about a price adjustment effective ${longDate(letter.effectiveDate)}${
      letter.items.length > 0 ? ", with your new prices" : ""
    }.`,
    "",
    "If you have any questions, please reply to this email or give us a call.",
    "",
    signOff(senderName, company),
  ].join("\n");

function EmailLetter({
  letter,
  step,
  onClose,
}: {
  readonly letter: PriceIncreaseLetter;
  readonly step: EmailStep;
  readonly onClose: () => void;
}) {
  const { user } = useAccess();
  const send = useAtomSet(emailPriceLetterMutation, { mode: "promiseExit" });
  const company = useLetterhead();
  const input = useMemo(
    () =>
      company === undefined
        ? null
        : { letters: [letter], signedBy: user.name, printedOn: todayIso(), company },
    [letter, user.name, company],
  );
  const pdf = useMadePdf(input, makeLettersPdf);
  const { increaseId, customerCode, customerName } = letter;
  return (
    <DocumentEmailDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={`Email ${customerName}`}
      description={`Their letter for ${endOn(letter.increaseName)} Look it over: nothing goes until you press Send email.`}
      document="price_increase"
      numbers={[increaseId]}
      customerCode={customerCode}
      name={`the letter to ${customerName}`}
      subject={letterHeading(letter)}
      body={letterEmailText(letter, user.name, company ?? null)}
      pdf={pdf}
      pdfName={`Price letter ${customerName}`}
      step={step}
      send={(message) =>
        send({
          payload: { ...message, id: increaseId, customerCode },
          reactivityKeys: documentEmailKeys("price_increase", [increaseId]),
        })
      }
    />
  );
}

/** Who one customer's letter was emailed to. Hidden until someone has tried. */
export function LetterEmails({ letter }: { readonly letter: PriceIncreaseLetter }) {
  const emails = useDocumentEmails("price_increase", letter.increaseId, letter.customerCode);
  return emails.length === 0 ? null : (
    <section aria-label="Letter emails">
      <EmailLog emails={emails} />
    </section>
  );
}
