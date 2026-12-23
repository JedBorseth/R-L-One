import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { dieTypesAtom } from "@/rpc/tooling";

/**
 * The die types a die or tooling PO line can be given (Setup > Die types), in order: those in
 * use, plus `keep` (what it has now) even once retired, marked so.
 */
export function useDieTypeOptions(
  keep: string | null | undefined,
): ReadonlyArray<{ readonly value: string; readonly label: string }> {
  const types = AsyncResult.getOrElse(useAtomValue(dieTypesAtom), () => []);
  const options = types
    .filter((t) => !t.retired || t.code === keep)
    .map((t) => ({ value: t.code, label: t.retired ? `${t.name} (retired)` : t.name }));
  // A type the list hasn't loaded yet still shows as its code rather than going blank.
  if (keep && !options.some((o) => o.value === keep)) options.push({ value: keep, label: keep });
  return options;
}
