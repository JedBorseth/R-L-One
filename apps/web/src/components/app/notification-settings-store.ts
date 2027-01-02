import { createStore } from "@/lib/store";

export type NotificationSettingsTab = "settings" | "watching";

const open = createStore<NotificationSettingsTab | null>(null);

/** Opens the notification settings, which the top bar shows, or closes them with null. */
export const showNotificationSettings = open.set;
export const useNotificationSettingsTab = open.useValue;
