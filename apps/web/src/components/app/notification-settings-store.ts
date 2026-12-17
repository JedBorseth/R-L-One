import { useSyncExternalStore } from "react";

/*
 * Whether the notification settings are open. The bell, the user menu and ⌘K all open them, and
 * the top bar shows them.
 */

export type NotificationSettingsTab = "settings" | "watching";

let open: NotificationSettingsTab | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Opens the notification settings, or closes them with null. */
export const showNotificationSettings = (tab: NotificationSettingsTab | null) => {
  open = tab;
  for (const listener of listeners) listener();
};

export const useNotificationSettingsTab = () =>
  useSyncExternalStore(
    subscribe,
    () => open,
    () => null,
  );
