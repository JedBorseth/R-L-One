import { useCallback, useSyncExternalStore } from "react";
import { DASHBOARD_IDS, type DashboardId } from "@/components/dashboard/views";

/*
 * The dashboard tab somebody last picked, kept in this browser per user, so the next visit
 * opens on it instead of their role's first.
 */

const storageKey = (userId: string) => `rl-one:dashboard:${userId}`;

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const read = (userId: string): DashboardId | undefined => {
  // Storage can be blocked, so every access may throw.
  try {
    const stored = localStorage.getItem(storageKey(userId));
    return DASHBOARD_IDS.find((id) => id === stored);
  } catch {
    return undefined;
  }
};

/** The tab last picked (none on the server's render) and how to remember another. */
export function useLastDashboard(
  userId: string,
): readonly [last: DashboardId | undefined, remember: (dashboard: DashboardId) => void] {
  const last = useSyncExternalStore(
    subscribe,
    () => read(userId),
    () => undefined,
  );
  const remember = useCallback(
    (dashboard: DashboardId) => {
      try {
        localStorage.setItem(storageKey(userId), dashboard);
      } catch {
        // The tabs work without remembering.
      }
      for (const listener of listeners) listener();
    },
    [userId],
  );
  return [last, remember];
}
