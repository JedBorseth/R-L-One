import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode, Quote, QuoteSendMethod } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { contactsAtom } from "@/rpc/customers";

/** The ways a quote reaches a customer, as the sent log names them. */
export const SEND_METHODS: Record<QuoteSendMethod, string> = {
  email: "By email",
  in_person: "In person",
  phone: "By phone",
  other: "Another way",
};
const methods = Object.keys(SEND_METHODS) as ReadonlyArray<QuoteSendMethod>;

/**
 * Who a quote went to, as typed: split at commas, semicolons and new lines. Addresses may also
 * be apart by spaces only; a name keeps its own.
 */
export const recipientsOf = (typed: string): ReadonlyArray<string> =>
  typed
    .split(/[,;\n]+/)
    .flatMap((part) => (part.includes("@") ? part.split(/\s+/) : [part]))
    .map((part) => part.trim())
    .filter((part) => part !== "");

/** Who the quote's contact is, once loaded; blank without one. */
export interface QuoteContact {
  readonly name: string;
  readonly email: string;
}
export const NO_CONTACT: QuoteContact = { name: "", email: "" };

/**
 * Reports the contact of the first of `quotes` that has one. The account's own email is never
 * used in its place: that is accounts payable, not whoever asked for the price.
 */
export function LoadQuoteContact({
  quotes,
  onContact,
}: {
  readonly quotes: ReadonlyArray<Pick<Quote, "customerCode" | "contactId">>;
  readonly onContact: (contact: QuoteContact) => void;
}) {
  const quote = quotes.find((q) => q.customerCode !== null && q.contactId !== null);
  if (!quote || quote.customerCode === null) return null;
  return (
    <LoadContact
      customerCode={quote.customerCode as CustomerCode}
      contactId={quote.contactId}
      onContact={onContact}
    />
  );
}

function LoadContact({
  customerCode,
  contactId,
  onContact,
}: {
  readonly customerCode: CustomerCode;
  readonly contactId: number | null;
  readonly onContact: (contact: QuoteContact) => void;
}) {
  const result = useAtomValue(contactsAtom(customerCode));
  const found = AsyncResult.isSuccess(result)
    ? result.value.find((c) => c.id === contactId)
    : undefined;
  const name = found ? [found.forename, found.surname].filter(Boolean).join(" ") : "";
  const email = found?.email ?? "";
  useEffect(() => {
    if (name !== "" || email !== "") onContact({ name, email });
  }, [name, email, onContact]);
  return null;
}

/** Said under an empty recipient box: nobody is picked to send the quote to. */
export function NoRecipient({ contact }: { readonly contact: QuoteContact }) {
  if (contact.email !== "") return null;
  return (
    <p role="note" className="text-warning-ink text-sm">
      {contact.name === ""
        ? "No contact is picked on this quote. Type the buyer's address, or pick the contact on the quote first."
        : `${contact.name} has no email address on file. Type it here, or add it to the contact.`}
    </p>
  );
}

/** How a quote staff sent themselves went, and who to. */
export interface SentHow {
  readonly method: QuoteSendMethod;
  /** As typed; null until then, when it is the quote's contact. */
  readonly to: string | null;
}

/** Who it went to: what was typed, else the quote's contact (their email, or their name). */
export const sentTo = (how: SentHow, contact: QuoteContact): string =>
  how.to ?? (how.method === "email" ? contact.email : contact.name);

/** What is missing before the send can be recorded; null when nothing is. */
export const sentHowProblem = (how: SentHow, contact: QuoteContact): string | null =>
  how.method === "email" && recipientsOf(sentTo(how, contact)).length === 0
    ? "Add the email address the quote went to, or pick another way it went"
    : null;

/** `SentHow` as state, starting at email to the quote's contact. */
export const useSentHow = () => useState<SentHow>({ method: "email", to: null });

/** The How and Sent to fields of a send staff made themselves. */
export function SentHowFields({
  how,
  contact,
  onChange,
}: {
  readonly how: SentHow;
  readonly contact: QuoteContact;
  readonly onChange: (how: SentHow) => void;
}) {
  const howId = useId();
  const toId = useId();
  const email = how.method === "email";
  return (
    <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <div className="grid content-start gap-2">
        <Label htmlFor={howId}>How</Label>
        <Select
          value={how.method}
          onValueChange={(v) => onChange({ ...how, method: v as QuoteSendMethod })}
        >
          <SelectTrigger id={howId} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {methods.map((m) => (
              <SelectItem key={m} value={m}>
                {SEND_METHODS[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid content-start gap-2">
        <Label htmlFor={toId}>
          Sent to
          {!email && <span className="text-muted-foreground font-normal">(optional)</span>}
        </Label>
        <Input
          id={toId}
          value={sentTo(how, contact)}
          onChange={(e) => onChange({ ...how, to: e.target.value })}
          placeholder={email ? "buyer@example.com, another@example.com" : "Who you gave it to"}
          autoComplete="off"
        />
        <p className="text-muted-foreground text-xs">
          {email ? "Email addresses, separated by commas." : "A name, or several with commas."}
        </p>
        {email && sentTo(how, contact) === "" && <NoRecipient contact={contact} />}
      </div>
    </div>
  );
}
