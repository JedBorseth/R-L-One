import { useCallback, useSyncExternalStore } from "react";
import { readStored, store } from "@/components/dashboard/panel";
import { DASHBOARD_IDS, type DashboardId } from "@/components/dashboard/views";

const storageKey = (userId: string) => `rl-one:dashboard:${userId}`;

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const read = (userId: string): DashboardId | undefined => {
  const stored = readStored(storageKey(userId));
  return DASHBOARD_IDS.find((id) => id === stored);
};

/**
 * The dashboard tab last picked, kept in this browser per user so the next visit opens on it
 * (none on the server's render), and how to remember another.
 */
export function useLastDashboard(userId: string) {
  const last = useSyncExternalStore(
    subscribe,
    () => read(userId),
    () => undefined,
  );
  const remember = useCallback(
    (dashboard: DashboardId) => {
      store(storageKey(userId), dashboard);
      for (const listener of listeners) listener();
    },
    [userId],
  );
  return [last, remember] as const;
}
