import { useAtomValue } from "@effect/atom-react";
import type { Customer } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { despatchCustomerAtom } from "@/rpc/despatch";

/**
 * The customer being despatched to, read when the dialog opens: its credit status, so an
 * account on stop is flagged before anyone presses the button (the server refuses it too), its
 * usual delivery terms, and whether it asks for a PO. Null while loading or for staff who
 * can't read customers.
 */
export function useDespatchCustomer(customerCode: string | undefined): Customer | null {
  const allowed = useAccess().canCall("getCustomer");
  const result = useAtomValue(
    queryIf(allowed && customerCode !== undefined && customerCode !== "", () =>
      despatchCustomerAtom(customerCode ?? ""),
    ),
  );
  return AsyncResult.getOrElse(result, () => null);
}
