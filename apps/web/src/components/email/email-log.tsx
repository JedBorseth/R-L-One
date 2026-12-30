import { useAtomValue } from "@effect/atom-react";
import type { DocumentEmail, EmailedDocument } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { MailIcon, MailWarningIcon } from "lucide-react";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { documentEmailingAtom } from "@/rpc/document-emails";

/** The emails of a document, newest first; empty until loaded. */
export const useDocumentEmails = (
  document: EmailedDocument,
  number: number,
  customerCode?: string,
): ReadonlyArray<DocumentEmail> => {
  const result = useAtomValue(documentEmailingAtom(document, [number], customerCode));
  return AsyncResult.isSuccess(result) ? result.value.emails.toReversed() : [];
};

/**
 * Who a document was emailed to, by whom and when, with the attempts that didn't go out and
 * why. The addresses are left out for staff who may not see contact details.
 */
export function EmailLog({ emails }: { readonly emails: ReadonlyArray<DocumentEmail> }) {
  return (
    <ul className="grid gap-2" aria-label="Emails">
      {emails.map((email) => {
        const sent = email.outcome === "sent";
        const Icon = sent ? MailIcon : MailWarningIcon;
        const to = email.recipients.join(", ");
        return (
          <li
            key={email.id}
            className={cn(
              "grid gap-1 rounded-lg border px-3 py-2 text-sm",
              !sent && "text-muted-foreground border-dashed",
            )}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Icon
                className={cn(
                  "text-muted-foreground size-3.5",
                  email.outcome === "failed" && "text-destructive",
                )}
              />
              <span className="font-medium break-all">
                {sent
                  ? to
                    ? `Emailed to ${to}`
                    : "Emailed"
                  : `${email.outcome === "failed" ? "Email failed" : "Email not sent"}${to ? `: ${to}` : ""}`}
              </span>
              <span className="text-muted-foreground ml-auto text-xs">
                {dateTime(email.sentAt)}
                {email.sentByName ? ` · ${email.sentByName}` : ""}
              </span>
            </div>
            <p className="text-muted-foreground text-xs">
              Subject: {email.subject}
              {email.cc.length > 0 && <> · Copy to {email.cc.join(", ")}</>}
            </p>
            {email.attachments.length > 0 && (
              <p className="text-muted-foreground text-xs">With {email.attachments.join(", ")}</p>
            )}
            {email.detail && <p className="text-muted-foreground text-xs">{email.detail}</p>}
          </li>
        );
      })}
    </ul>
  );
}
