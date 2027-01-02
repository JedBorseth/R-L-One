import { queriesOf, RlOneClient } from "@/rpc-client";

/** The bell (docs/notifications.md). */
export const notificationsKey = "notifications";

/** The latest notifications and the unread count. Live updates refresh it when one arrives. */
export const notificationsQuery = queriesOf(notificationsKey)("listNotifications", { limit: 30 });

export const markNotificationsReadMutation = RlOneClient.mutation("markNotificationsRead");
export const getPushSetupLookup = RlOneClient.lookup("getPushSetup");
export const subscribePushMutation = RlOneClient.mutation("subscribePush");
export const unsubscribePushMutation = RlOneClient.mutation("unsubscribePush");
export const sendTestPushMutation = RlOneClient.mutation("sendTestPush");

/** Alerts admins sent (Setup > Staff alerts). */
export const staffAlertsKey = "staffAlerts";
export const staffAlertsQuery = queriesOf(staffAlertsKey, notificationsKey)(
  "listStaffAlerts",
  undefined,
);
export const sendStaffAlertMutation = RlOneClient.mutation("sendStaffAlert");

/** What the signed-in user is notified about, which they set for themselves. */
export const notificationSettingsKey = "notificationSettings";
export const notificationSettingsQuery = queriesOf(notificationSettingsKey)(
  "getNotificationSettings",
  undefined,
);
export const setNotificationSettingsMutation = RlOneClient.mutation("setNotificationSettings");
