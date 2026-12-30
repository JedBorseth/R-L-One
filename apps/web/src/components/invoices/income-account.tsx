import { useAtomValue } from "@effect/atom-react";
import type { ReferenceCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { incomeAccountsAtom } from "@/rpc/invoices";

/** Select value for a line with no account. */
const NO_ACCOUNT = "__none";

/** The active income accounts (Setup > Codes), the default first. */
export function useIncomeAccounts(): ReadonlyArray<ReferenceCode> {
  const accounts = AsyncResult.getOrElse(useAtomValue(incomeAccountsAtom), () => []);
  return [...accounts].sort((a, b) => Number(isDefaultAccount(b)) - Number(isDefaultAccount(a)));
}

export const isDefaultAccount = (account: ReferenceCode) => account.attributes.isDefault === true;

/** The default income account's code: what goods lines are charged to. "" when none is set. */
export const defaultAccountOf = (accounts: ReadonlyArray<ReferenceCode>) =>
  accounts.find(isDefaultAccount)?.code ?? "";

/**
 * The income account a line is charged to, as accounting reads it: the code with its
 * description. For staff screens only; the customer's printed invoice never shows it.
 */
export function IncomeAccount({
  code,
  name,
}: {
  readonly code: string | null;
  readonly name: string;
}) {
  if (code === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="whitespace-nowrap">
      <span className="font-mono text-xs">{code}</span>
      {name && <span className="text-muted-foreground ml-1.5 text-xs">{name}</span>}
    </span>
  );
}

/**
 * Picks one of the active income accounts. `value` "" is no account: offered only when the
 * line has none yet (`allowNone`). An account since retired stays shown while it is the value.
 */
export function IncomeAccountSelect({
  value,
  onChange,
  label,
  accounts,
  allowNone = false,
  noneLabel = "No account",
  className = "w-full",
}: {
  readonly value: string;
  readonly onChange: (code: string) => void;
  readonly label: string;
  readonly accounts: ReadonlyArray<ReferenceCode>;
  readonly allowNone?: boolean;
  /** What no account means here, when the server then chooses one. */
  readonly noneLabel?: string;
  readonly className?: string;
}) {
  const known = accounts.some((a) => a.code === value);
  return (
    <Select
      value={value === "" ? NO_ACCOUNT : value}
      onValueChange={(next) => onChange(next === NO_ACCOUNT ? "" : next)}
    >
      <SelectTrigger size="sm" className={className} aria-label={label}>
        <SelectValue placeholder="No account" />
      </SelectTrigger>
      <SelectContent>
        {(allowNone || value === "") && <SelectItem value={NO_ACCOUNT}>{noneLabel}</SelectItem>}
        {value !== "" && !known && <SelectItem value={value}>{value}</SelectItem>}
        {accounts.map((a) => (
          <SelectItem key={a.code} value={a.code}>
            {a.description ? `${a.code} · ${a.description}` : a.code}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
