import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { ScriptOnce } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useCallback, useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { myPreferencesAtom, setCompactViewMutation, staffKey } from "@/rpc/access";

/*
 * Compact view: smaller rows, titles and gaps on the office screens, for whoever turns it on.
 *
 * The choice is kept on the server with the rest of the person's preferences, so it follows
 * them between computers, and mirrored in a cookie, so the server renders the page the way it
 * will stay and nothing jumps on load. It shows as `data-density="compact"` on <html>, which
 * `styles.css` turns into the `compact:` variant and the sizes the shared pieces use.
 *
 * It is on unless the person turned it off: office staff work in dense, table-like screens, as
 * they did in OrderlineBOX. No cookie yet (a new computer) renders compact too.
 */

const COOKIE = "rl-one-compact";
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

const readCookie = createIsomorphicFn()
  .server(() => getCookie(COOKIE) !== "0")
  .client(() => !document.cookie.split("; ").includes(`${COOKIE}=0`));

const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const remember = (compact: boolean) => {
  if (readCookie() === compact) return;
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API isn't in every browser staff use.
  document.cookie = `${COOKIE}=${compact ? "1" : "0"}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax`;
  for (const listener of listeners) listener();
};

/** Changes on their way to the server: until they land, what it says is out of date. */
let saving = 0;

/** Whether the signed-in user has compact view on, and how to change it. */
export function useCompactView(): {
  readonly compact: boolean;
  readonly setCompact: (compact: boolean) => void;
} {
  const compact = useSyncExternalStore(subscribe, readCookie, readCookie);
  const save = useAtomSet(setCompactViewMutation, { mode: "promiseExit" });
  const setCompact = useCallback(
    (next: boolean) => {
      remember(next);
      saving += 1;
      void save({ payload: { compact: next }, reactivityKeys: [staffKey] }).then((exit) => {
        saving -= 1;
        if (Exit.isFailure(exit)) {
          remember(!next);
          toast.error("Couldn't save compact view. Try again.");
        }
      });
    },
    [save],
  );
  return { compact, setCompact };
}

/**
 * Applies compact view while it is mounted, and takes up what the server has kept. Only the
 * office shell renders it, so the shop-floor, driver, sign-in and customer pages stay roomy.
 */
export function CompactView() {
  const { compact } = useCompactView();
  const preferences = useAtomValue(myPreferencesAtom);
  useEffect(() => {
    if (saving > 0 || !AsyncResult.isSuccess(preferences) || preferences.waiting) return;
    remember(preferences.value.compactView);
  }, [preferences]);
  useLayoutEffect(() => {
    if (!compact) return;
    document.documentElement.dataset.density = "compact";
    return () => {
      delete document.documentElement.dataset.density;
    };
  }, [compact]);
  // On the server's render: before the first paint, not once the page hydrates.
  return compact ? (
    <ScriptOnce>{'document.documentElement.dataset.density="compact"'}</ScriptOnce>
  ) : null;
}
