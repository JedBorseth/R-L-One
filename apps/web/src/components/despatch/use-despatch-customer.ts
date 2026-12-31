import { useAtomValue } from "@effect/atom-react";
import type { ShippingCustomer } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { shippingCustomerAtom } from "@/rpc/despatch";

/**
 * The customer being despatched to, read when the dialog opens: its credit status, so an
 * account on stop is flagged before anyone presses the button (the server refuses it too), its
 * usual delivery terms, instructions and addresses, and whether it asks for a PO. Whoever ships
 * gets it, though they may not open the customer. Null while loading, or if it failed (`failed`).
 */
export function useDespatchCustomer(customerCode: string | undefined): {
  readonly customer: ShippingCustomer | null;
  readonly failed: boolean;
} {
  const allowed = useAccess().canCall("getShippingCustomer");
  const result = useAtomValue(
    queryIf(allowed && customerCode !== undefined && customerCode !== "", () =>
      shippingCustomerAtom(customerCode ?? ""),
    ),
  );
  return {
    customer: AsyncResult.getOrElse(result, () => null),
    failed: AsyncResult.isFailure(result),
  };
}
