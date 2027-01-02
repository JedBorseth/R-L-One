import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { initials } from "@/lib/format";
import { myPreferencesAtom } from "@/rpc/access";
import { repCodesAtom } from "@/rpc/customers";

export function useRepNames(): ReadonlyMap<string, string> {
  const result = useAtomValue(repCodesAtom);
  return useMemo(
    () =>
      new Map(
        AsyncResult.getOrElse(result, () => []).map((r) => [r.code, r.description || r.code]),
      ),
    [result],
  );
}

export function RepLabel({ code }: { readonly code: string | null }) {
  const names = useRepNames();
  if (!code) return <span className="text-muted-foreground">—</span>;
  const name = names.get(code) ?? code;
  return (
    <span data-whole="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        aria-hidden
        className="bg-brand-soft text-foreground flex size-5 items-center justify-center rounded-full text-[9px] font-semibold"
      >
        {initials(name)}
      </span>
      <span className="text-foreground/90">{name}</span>
    </span>
  );
}

/** Undefined until their preferences load, null when they aren't a rep. */
export function useMyRepCode(): string | null | undefined {
  const result = useAtomValue(myPreferencesAtom);
  if (AsyncResult.isSuccess(result)) return result.value.repCode;
  return AsyncResult.isFailure(result) ? null : undefined;
}
