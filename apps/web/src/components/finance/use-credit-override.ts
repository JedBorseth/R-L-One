import { useAtomValue } from "@effect/atom-react";
import type { CreditOverride, CreditOverrideKind } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useAccess } from "@/lib/access";
import { openCreditOverridesAtom } from "@/rpc/finance";

const none: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<CreditOverride>, unknown>> = Atom.make(
  AsyncResult.success([]),
);

/**
 * The unused credit override (PCKs017) that lets the next order or despatch through for an
 * account on stop, or null. The server uses it up; this only tells the screen not to refuse.
 */
export function useOpenCreditOverride(
  customerCode: string | undefined,
  kind: CreditOverrideKind,
  onStop: boolean,
): CreditOverride | null {
  const allowed = useAccess().canCall("listCreditOverrides");
  const result = useAtomValue(
    customerCode && onStop && allowed ? openCreditOverridesAtom(customerCode) : none,
  );
  const rows = AsyncResult.isSuccess(result) ? result.value : [];
  return rows.find((o) => o.kind === kind) ?? null;
}
