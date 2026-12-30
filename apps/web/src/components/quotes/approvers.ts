import { useAtomValue } from "@effect/atom-react";
import type { StaffDirectoryEntry } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { staffDirectoryAtom } from "@/rpc/access";

/** Who answers quotes under a list of named approvers, and which of them can't. */
export interface QuoteApprovers {
  /** Everyone who can approve now: the named ones who may, else anyone who may. */
  readonly able: ReadonlyArray<StaffDirectoryEntry>;
  /** Named, but not able to approve: their roles, or no active account. */
  readonly unable: ReadonlyArray<{ readonly email: string; readonly why: "role" | "account" }>;
  /** Nobody named can approve, so anyone who may approve quotes does (the server's rule). */
  readonly anyone: boolean;
}

/** `QuoteApprovers` for the named `emails`; undefined until the staff directory has loaded. */
export function useQuoteApprovers(emails: ReadonlyArray<string>): QuoteApprovers | undefined {
  const staff = AsyncResult.getOrElse(useAtomValue(staffDirectoryAtom), () => undefined);
  if (staff === undefined) return undefined;
  const key = (email: string) => email.trim().toLowerCase();
  const byEmail = new Map(staff.map((person) => [key(person.email), person]));
  const named = emails.map((email) => ({ email, person: byEmail.get(key(email)) }));
  const able = named.flatMap(({ person }) => (person?.approvesQuotes ? [person] : []));
  const anyone = emails.length > 0 && able.length === 0;
  return {
    able: anyone ? staff.filter((person) => person.approvesQuotes) : able,
    unable: named
      .filter(({ person }) => !person?.approvesQuotes)
      .map(({ email, person }) => ({ email, why: person ? "role" : "account" })),
    anyone,
  };
}
