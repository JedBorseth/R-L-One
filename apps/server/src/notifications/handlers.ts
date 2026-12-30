import { CurrentUser, NotificationRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { NotificationRepo } from "./NotificationRepo.ts";
import { NotificationSettingsRepo } from "./SettingsRepo.ts";
import { StaffAlerts } from "./StaffAlerts.ts";

/** The signed-in user's own notifications and push subscriptions, and alerts to all. Requires `SqlClient`. */
export const NotificationHandlers = NotificationRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* NotificationRepo;
    const settings = yield* NotificationSettingsRepo;
    const alerts = yield* StaffAlerts;
    return {
      listNotifications: (input) => CurrentUser.use((user) => repo.list(user.id, input)),
      markNotificationsRead: ({ ids }) => CurrentUser.use((user) => repo.markRead(user.id, ids)),
      getNotificationSettings: () => CurrentUser.use((user) => settings.get(user.id)),
      setNotificationSettings: (patch) => CurrentUser.use((user) => settings.set(user.id, patch)),
      getPushSetup: () => repo.pushSetup,
      subscribePush: (input) => CurrentUser.use((user) => repo.subscribe(user.id, input)),
      unsubscribePush: ({ endpoint }) =>
        CurrentUser.use((user) => repo.unsubscribe(user.id, endpoint)),
      sendTestPush: ({ endpoint }) => CurrentUser.use((user) => repo.sendTest(user.id, endpoint)),
      listStaffAlerts: () => alerts.list,
      sendStaffAlert: (input) => alerts.send(input),
    };
  }),
).pipe(Layer.provide([NotificationRepo.layer, NotificationSettingsRepo.layer, StaffAlerts.layer]));
