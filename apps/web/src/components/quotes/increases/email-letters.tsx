import { useAtomSet } from "@effect/atom-react";
import type { PriceIncreaseLetter } from "@rl-one/domain";
import { MailIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { useMayEmail } from "@/components/email/email-access";
import { EmailLog, useDocumentEmails } from "@/components/email/email-log";
import { type EmailStep, EmailSteps } from "@/components/email/email-steps";
import { useMadePdf } from "@/components/pdf/kit/pdf-frame";
import { useLetterhead } from "@/components/pdf/use-letterhead";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { todayIso } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { endOn } from "@/lib/sentence";
import { documentEmailKeys, emailPriceLetterMutation } from "@/rpc/document-emails";
import { letterEmailText, letterHeading } from "./letter-wording";
import { makeLettersPdf } from "./pdf/use-letter-pdf";

const DocumentEmailDialog = openedLater(() =>
  import("@/components/email/document-email-dialog").then((m) => m.DocumentEmailDialog),
);

/** Only once the increase is approved: a draft's prices can still change. */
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
  const letters = useMemo(() => [letter], [letter]);
  const { company, pdf } = useLettersPdf(letters, user.name);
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

export function useLettersPdf(letters: ReadonlyArray<PriceIncreaseLetter>, signedBy: string) {
  const company = useLetterhead();
  const input = useMemo(
    () =>
      letters.length === 0 || company === undefined
        ? null
        : { letters, signedBy, printedOn: todayIso(), company },
    [letters, signedBy, company],
  );
  return { company, pdf: useMadePdf(input, makeLettersPdf) };
}

/** Hidden until someone has tried. */
export function LetterEmails({ letter }: { readonly letter: PriceIncreaseLetter }) {
  const emails = useDocumentEmails("price_increase", letter.increaseId, letter.customerCode);
  return emails.length === 0 ? null : (
    <section aria-label="Letter emails">
      <EmailLog emails={emails} />
    </section>
  );
}
