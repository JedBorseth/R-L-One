import { useAtomValue } from "@effect/atom-react";
import type { SpecSummary } from "@rl-one/domain";
import { CustomerCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { itemSearchQuery } from "@/rpc/specs";

const MATCHES = 8;

/**
 * An item's number, typed or found: by its number, the customer's name for it, or its
 * description. The matches show under the box while it is typed in, and once one is picked its
 * description stays there, so a wrong number shows before it is saved.
 */
export function ItemNumberField({
  label,
  value,
  customerCode,
  placeholder = "Number, name or customer ref",
  autoFocus,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  /** Whose items to look through; null for everyone's. */
  readonly customerCode: string | null;
  readonly placeholder?: string;
  /** For a line just added, whose item is typed next. */
  readonly autoFocus?: boolean;
  readonly onChange: (specNo: string) => void;
}) {
  const [typing, setTyping] = useState(false);
  const search = useSettled(value.trim(), 200);
  const canSearch = useAccess().canCall("listSpecs");
  return (
    <div className="grid content-start gap-1">
      <Input
        aria-label={label}
        autoFocus={autoFocus}
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onFocus={() => setTyping(true)}
        // After a click on a match has landed.
        onBlur={() => setTimeout(() => setTyping(false), 150)}
        onChange={(e) => onChange(e.target.value)}
      />
      {canSearch && search.length >= 2 && (
        <Matches
          search={search}
          customerCode={customerCode}
          listing={typing}
          label={label}
          onPick={(specNo) => {
            onChange(specNo);
            setTyping(false);
          }}
        />
      )}
    </div>
  );
}

const nameOf = (item: SpecSummary) =>
  [item.customerRef, item.description].filter((text) => text !== "").join(" · ");

function Matches({
  search,
  customerCode,
  listing,
  label,
  onPick,
}: {
  readonly search: string;
  readonly customerCode: string | null;
  readonly listing: boolean;
  readonly label: string;
  readonly onPick: (specNo: string) => void;
}) {
  const result = useAtomValue(
    itemSearchQuery(search, customerCode === null ? null : CustomerCode.make(customerCode)),
  );
  if (!AsyncResult.isSuccess(result)) return null;
  const found = result.value.find((s) => String(s.specNo) === search.toUpperCase());
  if (found && (!listing || result.value.length === 1)) {
    return <p className="text-muted-foreground truncate text-xs">{nameOf(found)}</p>;
  }
  if (!listing) return null;
  if (result.value.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">
        {customerCode === null ? "No item matches." : "None of the customer's items matches."}
      </p>
    );
  }
  return (
    <ul aria-label={`${label} matches`} className="grid gap-0.5 rounded-md border p-1 text-sm">
      {result.value.slice(0, MATCHES).map((item) => (
        <li key={item.specNo}>
          <button
            type="button"
            className={cn(
              "hover:bg-accent flex w-full min-w-0 items-baseline gap-2 rounded-sm px-2 py-1 text-left",
              item === found && "bg-accent",
            )}
            // Before the box loses the cursor, which closes the list.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(String(item.specNo))}
          >
            <span className="font-mono text-xs">{item.specNo}</span>
            <span className="text-muted-foreground min-w-0 truncate text-xs">{nameOf(item)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
