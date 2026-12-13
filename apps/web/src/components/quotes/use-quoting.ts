import { useAtomValue } from "@effect/atom-react";
import type { QuotingSetup } from "@rl-one/domain";
import { makeQuotingContext, type QuotingContext } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo, useState } from "react";
import { todayIso } from "@/lib/format";
import { quotingSetupAtom } from "@/rpc/quoting-setup";

/**
 * The quoting engine's context in the browser (docs/quoting.md, "Web"): `getQuotingSetup`
 * loaded once and turned into a `QuotingContext` with `makeQuotingContext`.
 */

/** Settings defaults and no price books: what the engine sees before the setup loads. */
const EMPTY_SETUP = { settings: {}, rates: {}, books: [] } as const;

/** The setup query as an AsyncResult, to show a skeleton or an error while it loads. */
export function useQuotingSetup() {
  return useAtomValue(quotingSetupAtom);
}

/** The context for a loaded setup, memoized on the setup and today's date. */
export function useQuotingContextFor(setup: QuotingSetup | undefined): QuotingContext {
  // Today is read once per screen so the context (and every price) stays stable.
  const [today] = useState(todayIso);
  return useMemo(() => makeQuotingContext(setup ?? EMPTY_SETUP, today), [setup, today]);
}

/**
 * The `QuotingContext` quote type forms and rates editors receive as `ctx`. Until the setup
 * has loaded (or when it fails) it is built from the settings defaults with no price books,
 * so board prices come back unpriced; use `useQuotingSetup()` to wait for the real one.
 */
export function useQuotingContext(): QuotingContext {
  const result = useQuotingSetup();
  return useQuotingContextFor(AsyncResult.isSuccess(result) ? result.value : undefined);
}
