import { CurrentUser, NotificationRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { NotificationRepo } from "./NotificationRepo.ts";

/** The signed-in user's own notifications and push subscriptions. Requires `SqlClient`. */
export const NotificationHandlers = NotificationRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* NotificationRepo;
    return {
      listNotifications: (input) => CurrentUser.use((user) => repo.list(user.id, input)),
      markNotificationsRead: ({ ids }) => CurrentUser.use((user) => repo.markRead(user.id, ids)),
      getPushSetup: () => repo.pushSetup,
      subscribePush: (input) => CurrentUser.use((user) => repo.subscribe(user.id, input)),
      unsubscribePush: ({ endpoint }) =>
        CurrentUser.use((user) => repo.unsubscribe(user.id, endpoint)),
      sendTestPush: ({ endpoint }) => CurrentUser.use((user) => repo.sendTest(user.id, endpoint)),
    };
  }),
).pipe(Layer.provide(NotificationRepo.layer));
