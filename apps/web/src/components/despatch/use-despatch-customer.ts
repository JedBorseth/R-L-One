import { useAtomValue } from "@effect/atom-react";
import type { ShippingCustomer } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { shippingCustomerAtom } from "@/rpc/despatch";

/**
 * Read when the dialog opens, so an account on stop is flagged before anyone presses the button.
 * Whoever ships gets it, though they may not open the customer. Null while loading, or if it
 * failed.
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
