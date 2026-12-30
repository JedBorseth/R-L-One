import {
  ALWAYS_ON_BELL,
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
  NotificationSettingsPatch,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const SettingsRow = Schema.Struct({ userId: Schema.String, stored: Schema.Unknown });
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(SettingsRow));
const decodeStored = Schema.decodeUnknownOption(NotificationSettingsPatch);

/** The defaults with what someone changed; what no longer decodes counts as the defaults. */
const merged = (stored: unknown): NotificationSettings => ({
  ...DEFAULT_NOTIFICATION_SETTINGS,
  ...Option.getOrElse(decodeStored(stored), () => ({})),
});

/**
 * What each person is notified about (docs/notifications.md, "Settings"), kept in
 * `staff_preferences.notifications` as what differs from the defaults.
 */
export class NotificationSettingsRepo extends Context.Service<
  NotificationSettingsRepo,
  {
    /** Each user's settings; the defaults for those who never changed any. */
    readonly forUsers: (
      userIds: ReadonlyArray<string>,
    ) => Effect.Effect<(userId: string) => NotificationSettings>;
    readonly get: (userId: string) => Effect.Effect<NotificationSettings>;
    readonly set: (
      userId: string,
      patch: NotificationSettingsPatch,
    ) => Effect.Effect<NotificationSettings>;
  }
>()("rl-one/notifications/NotificationSettingsRepo") {
  static readonly layer = Layer.effect(
    NotificationSettingsRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const forUsers = Effect.fn("NotificationSettingsRepo.forUsers")(function* (
        userIds: ReadonlyArray<string>,
      ) {
        const rows =
          userIds.length === 0
            ? []
            : yield* sql`
                SELECT user_id AS "userId", notifications AS stored FROM staff_preferences
                WHERE user_id IN ${sql.in(userIds)}
              `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
        const settings = new Map(rows.map((row) => [row.userId, merged(row.stored)]));
        return (userId: string) => settings.get(userId) ?? DEFAULT_NOTIFICATION_SETTINGS;
      });

      const get = (userId: string) =>
        forUsers([userId]).pipe(Effect.map((settingsOf) => settingsOf(userId)));

      const set = Effect.fn("NotificationSettingsRepo.set")(function* (
        userId: string,
        patch: NotificationSettingsPatch,
      ) {
        // Mentions and alerts stay on in the bell. Merged in the database, so two changes sent together
        // both hold; `updated_by` stays the admin who set the rest of the preferences.
        const changes = JSON.stringify({
          ...patch,
          ...Object.fromEntries(
            ALWAYS_ON_BELL.flatMap((kind) => {
              const channels = patch[kind];
              return channels === undefined ? [] : [[kind, { ...channels, bell: true }]];
            }),
          ),
        });
        yield* sql`
          INSERT INTO staff_preferences (user_id, notifications, updated_by)
          VALUES (${userId}, ${changes}::jsonb, ${userId})
          ON CONFLICT (user_id) DO UPDATE
          SET notifications = staff_preferences.notifications || EXCLUDED.notifications
        `.pipe(Effect.orDie);
        return yield* get(userId);
      });

      return { forUsers, get, set };
    }),
  );
}
