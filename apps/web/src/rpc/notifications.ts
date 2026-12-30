import { RlOneClient } from "@/rpc-client";

/** The bell (docs/notifications.md). */
export const notificationsKey = "notifications";

/** The latest notifications and the unread count. Live updates refresh it when one arrives. */
export const notificationsQuery = RlOneClient.query(
  "listNotifications",
  { limit: 30 },
  { reactivityKeys: [notificationsKey] },
);

export const markNotificationsReadMutation = RlOneClient.mutation("markNotificationsRead");
export const getPushSetupLookup = RlOneClient.lookup("getPushSetup");
export const subscribePushMutation = RlOneClient.mutation("subscribePush");
export const unsubscribePushMutation = RlOneClient.mutation("unsubscribePush");
export const sendTestPushMutation = RlOneClient.mutation("sendTestPush");

/** Alerts admins sent to everyone (Setup > Alerts to everyone). */
export const staffAlertsKey = "staffAlerts";
export const staffAlertsQuery = RlOneClient.query("listStaffAlerts", undefined, {
  reactivityKeys: [staffAlertsKey, notificationsKey],
});
export const sendStaffAlertMutation = RlOneClient.mutation("sendStaffAlert");

/** What the signed-in user is notified about, which they set for themselves. */
export const notificationSettingsKey = "notificationSettings";
export const notificationSettingsQuery = RlOneClient.query("getNotificationSettings", undefined, {
  reactivityKeys: [notificationSettingsKey],
});
export const setNotificationSettingsMutation = RlOneClient.mutation("setNotificationSettings");
