import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { contactsAtom } from "@/rpc/customers";

const NO_CONTACT = "none";

/** One of the customer's contacts, or none. Needs `contacts.view`. */
export function CustomerContactSelect({
  customerCode,
  value,
  onChange,
  disabled,
  id,
  label = "Contact",
}: {
  readonly customerCode: CustomerCode;
  readonly value: number | null;
  readonly onChange: (contactId: number | null) => void;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
  /** What it is called, to a screen reader. */
  readonly label?: string | undefined;
}) {
  const result = useAtomValue(contactsAtom(customerCode));
  const contacts = AsyncResult.isSuccess(result) ? result.value : [];
  const known = value === null || contacts.some((c) => c.id === value);
  return (
    <Select
      value={value === null ? NO_CONTACT : String(value)}
      onValueChange={(v) => onChange(v === NO_CONTACT ? null : Number(v))}
      disabled={disabled}
    >
      <SelectTrigger id={id} className="h-9 w-full" aria-label={label}>
        <SelectValue placeholder="No contact" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_CONTACT}>
          {contacts.length || AsyncResult.isInitial(result) ? "No contact" : "No contacts on file"}
        </SelectItem>
        {contacts.map((c) => (
          <SelectItem key={c.id} value={String(c.id)}>
            {[c.forename, c.surname].filter(Boolean).join(" ")}
            {c.jobTitle && <span className="text-muted-foreground"> · {c.jobTitle}</span>}
          </SelectItem>
        ))}
        {!known && value !== null && (
          <SelectItem value={String(value)}>Contact #{value}</SelectItem>
        )}
      </SelectContent>
    </Select>
  );
}
