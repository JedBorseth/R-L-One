import {
  channelsFor,
  type ListNotificationsInput,
  Notification,
  NotificationKind,
  type NotificationRecordKind,
  NotificationsPage,
  PushSetup,
  READ_NOTIFICATION_DAYS,
  type SubscribePushInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { afterCommit } from "../shared/afterCommit.ts";
import { type PushOutcome, PushSender } from "./PushSender.ts";
import { NotificationSettingsRepo } from "./SettingsRepo.ts";
import { generateVapidKeys, type PushTarget, pushRequest, type VapidKeys } from "./web-push.ts";

/** A notification to send. */
export interface NewNotification {
  readonly userId: string;
  readonly kind: NotificationKind;
  /** What to send it as if they turned `kind` off: a reply on a record they also watch. */
  readonly otherwise?: NotificationKind;
  /** Who did it; null when RL One itself sends it (a reminder). */
  readonly actorId: string | null;
  readonly actorName: string;
  readonly recordKind: NotificationRecordKind;
  readonly recordKey: string;
  readonly recordLabel: string;
  /** Empty when it has no page to open. */
  readonly path: string;
  /** The comment it is about, for a mention, a reply or a comment on a watched record. */
  readonly commentId: number | null;
  /** The CRM task it is about, for an assigned or due follow-up. */
  readonly crmTaskId?: number | null;
  readonly excerpt: string;
}

/** What the service worker gets (apps/web/public/sw.js): enough to show the notification. */
export interface PushMessage {
  readonly title: string;
  readonly body: string;
  /** The page to open, from the site's root; empty to only bring RL One to the front. */
  readonly url: string;
  /** Notifications with the same tag replace each other: one per record. */
  readonly tag: string;
  /** Unread notifications, for the app icon's badge. */
  readonly unread: number;
}

/** The longest excerpt kept with a notification. */
const EXCERPT_LENGTH = 200;

/** The start of a comment, on one line, for a notification. */
export const excerptOf = (body: string): string => {
  const line = body.replace(/\s+/g, " ").trim();
  return line.length <= EXCERPT_LENGTH ? line : `${line.slice(0, EXCERPT_LENGTH - 1).trimEnd()}…`;
};

const titleOf = (n: Pick<NewNotification, "kind" | "actorName" | "recordKind" | "recordLabel">) => {
  switch (n.kind) {
    case "mention":
      return `${n.actorName} mentioned you on ${n.recordLabel}`;
    case "reply":
    case "watched":
      return `${n.actorName} commented on ${n.recordLabel}`;
    case "change":
      return `${n.actorName} updated ${n.recordLabel}`;
    case "assigned":
      return n.recordKind === "quoteRequest"
        ? `${n.actorName} gave you ${n.recordLabel}`
        : `${n.actorName} gave you a follow-up on ${n.recordLabel}`;
    case "due":
      return `${
        n.recordKind === "quoteRequest"
          ? "Quote due"
          : n.recordKind === "supplierRequest"
            ? "Reply due"
            : "Follow-up due"
      }: ${n.recordLabel}`;
    case "problem":
      return `Problem reported: ${n.recordLabel}`;
    case "approval":
      // A request for something else only their role can do (docs/notifications.md).
      return n.recordKind === "quote" || n.recordKind === "spec"
        ? `Approval of ${n.recordLabel}`
        : `${n.actorName} needs you on ${n.recordLabel}`;
    case "newJob":
      return `${n.actorName} raised ${n.recordLabel}`;
    case "request":
      if (n.recordKind === "quote") return `${n.actorName} priced ${n.recordLabel}`;
      // The news of our own requests is in the excerpt.
      return n.recordKind === "quoteRequest" ||
        n.recordKind === "designRequest" ||
        n.recordKind === "supplierRequest"
        ? n.recordLabel
        : `Customer request: ${n.recordLabel}`;
    case "alert":
      return `Alert from ${n.recordLabel}`;
  }
};

/** One push for several notifications to the same person (`notify`'s `summary`). */
export type PushSummary = (
  notifications: ReadonlyArray<NewNotification>,
) => Omit<PushMessage, "unread">;

const NotificationRow = Schema.Struct({
  id: Schema.Number,
  kind: NotificationKind,
  actorName: Schema.NullOr(Schema.String),
  recordKind: Schema.String,
  recordKey: Schema.String,
  recordLabel: Schema.String,
  path: Schema.String,
  excerpt: Schema.String,
  images: Schema.Array(Schema.Number),
  createdAt: Schema.Date,
  readAt: Schema.NullOr(Schema.Date),
});
const decodeNotifications = Schema.decodeUnknownEffect(Schema.Array(NotificationRow));
const decodeUnread = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ unread: Schema.Number })),
);
const decodeCount = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Number })));

const SubscriptionRow = Schema.Struct({
  userId: Schema.String,
  endpoint: Schema.String,
  p256dh: Schema.String,
  auth: Schema.String,
});
const decodeSubscriptions = Schema.decodeUnknownEffect(Schema.Array(SubscriptionRow));

const KeysRow = Schema.Struct({
  publicKey: Schema.String,
  privateJwk: Schema.Record(Schema.String, Schema.Unknown),
});
const decodeKeys = Schema.decodeUnknownEffect(Schema.Array(KeysRow));

/**
 * Each member of staff's notifications (the bell), the browsers they get them pushed to, and
 * sending: `notify` keeps the notifications and pushes them to every browser the recipient
 * turned notifications on in (docs/notifications.md).
 */
export class NotificationRepo extends Context.Service<
  NotificationRepo,
  {
    readonly list: (
      userId: string,
      input: ListNotificationsInput,
    ) => Effect.Effect<NotificationsPage>;
    readonly markRead: (
      userId: string,
      ids: ReadonlyArray<number> | undefined,
    ) => Effect.Effect<{ readonly unread: number }>;
    readonly pushSetup: Effect.Effect<PushSetup>;
    readonly subscribe: (userId: string, input: SubscribePushInput) => Effect.Effect<void>;
    readonly unsubscribe: (userId: string, endpoint: string) => Effect.Effect<void>;
    readonly sendTest: (
      userId: string,
      endpoint: string,
    ) => Effect.Effect<{ readonly delivered: boolean }, ValidationFailed>;
    /**
     * Keeps `notifications` and pushes each to its recipient's browsers, once the call that
     * sends them has saved; with `summary`, a person given more than one gets that single push
     * for them all instead. Each recipient's settings decide what reaches their bell and their
     * browsers.
     */
    readonly notify: (
      notifications: ReadonlyArray<NewNotification>,
      summary?: PushSummary,
    ) => Effect.Effect<void>;
    /** Takes back the notifications a comment sent (it was deleted, or changed). */
    readonly withdraw: (commentId: number) => Effect.Effect<void>;
  }
>()("rl-one/notifications/NotificationRepo") {
  static readonly layer = Layer.effect(
    NotificationRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const settings = yield* NotificationSettingsRepo;

      const unreadCount = (userId: string) =>
        sql`
          SELECT count(*)::int AS n FROM notifications WHERE user_id = ${userId} AND read_at IS NULL
        `.pipe(
          Effect.flatMap(decodeCount),
          Effect.map((rows) => rows[0]?.n ?? 0),
          Effect.orDie,
        );

      const list = Effect.fn("NotificationRepo.list")(function* (
        userId: string,
        input: ListNotificationsInput,
      ) {
        const limit = input.limit ?? 20;
        // One statement: the bell on every page reads this. The count is always one row, so it
        // comes back with an empty page too (one row, its notification columns null).
        const found = yield* sql`
          SELECT p.*, c.unread
          FROM (SELECT count(*)::int AS unread FROM notifications
                WHERE user_id = ${userId} AND read_at IS NULL) c
          LEFT JOIN (
            SELECT n.id::float8 AS id, n.kind, u.name AS "actorName",
                   n.record_kind AS "recordKind", n.record_key AS "recordKey",
                   n.record_label AS "recordLabel", n.path, n.excerpt,
                   -- An alert's pictures. Compared as text: other kinds' keys aren't numbers.
                   coalesce((SELECT array_agg(i.id ORDER BY i.position)
                             FROM staff_alert_images i
                             WHERE n.kind = 'alert' AND i.alert_id::text = n.record_key),
                            '{}') AS images,
                   n.created_at AS "createdAt", n.read_at AS "readAt"
            FROM notifications n
            LEFT JOIN auth_user u ON u.id = n.actor_id
            WHERE n.user_id = ${userId}
              AND (n.read_at IS NULL
                   OR n.read_at > now() - make_interval(days => ${READ_NOTIFICATION_DAYS}))
              ${input.before === undefined ? sql`` : sql`AND n.id < ${input.before}`}
            ORDER BY n.id DESC
            LIMIT ${limit + 1}
          ) p ON true
          ORDER BY p.id DESC
        `.pipe(Effect.orDie);
        const [counted] = yield* decodeUnread(found).pipe(Effect.orDie);
        const rows = yield* decodeNotifications(found.filter((row) => row.id !== null)).pipe(
          Effect.orDie,
        );
        const shown = rows.slice(0, limit);
        return new NotificationsPage({
          notifications: shown.map(
            (row) =>
              new Notification({ ...row, recordKind: row.recordKind as NotificationRecordKind }),
          ),
          unread: counted?.unread ?? 0,
          nextBefore: rows.length > limit ? shown[shown.length - 1]!.id : null,
        });
      });

      const markRead = Effect.fn("NotificationRepo.markRead")(function* (
        userId: string,
        ids: ReadonlyArray<number> | undefined,
      ) {
        if (ids === undefined) {
          yield* sql`
            UPDATE notifications SET read_at = now() WHERE user_id = ${userId} AND read_at IS NULL
          `.pipe(Effect.orDie);
        } else if (ids.length > 0) {
          yield* sql`
            UPDATE notifications SET read_at = now()
            WHERE user_id = ${userId} AND read_at IS NULL AND id IN ${sql.in(ids)}
          `.pipe(Effect.orDie);
        }
        // Read notifications past READ_NOTIFICATION_DAYS have left the bell (`list`); this is
        // when they are deleted.
        yield* sql`
          DELETE FROM notifications
          WHERE user_id = ${userId}
            AND read_at < now() - make_interval(days => ${READ_NOTIFICATION_DAYS})
        `.pipe(Effect.orDie);
        return { unread: yield* unreadCount(userId) };
      });

      /** RL One's VAPID keys, made the first time they are needed. */
      const vapidKeys = Effect.gen(function* () {
        const existing = yield* sql`
          SELECT public_key AS "publicKey", private_jwk AS "privateJwk" FROM push_vapid_keys
        `.pipe(Effect.flatMap(decodeKeys), Effect.orDie);
        if (existing[0] !== undefined) {
          return existing[0] as unknown as VapidKeys;
        }
        const made = yield* Effect.promise(generateVapidKeys);
        // Two first callers at once: one insert wins and both read it back.
        yield* sql`
          INSERT INTO push_vapid_keys (id, public_key, private_jwk)
          VALUES (1, ${made.publicKey}, ${JSON.stringify(made.privateJwk)}::jsonb)
          ON CONFLICT (id) DO NOTHING
        `.pipe(Effect.orDie);
        const stored = yield* sql`
          SELECT public_key AS "publicKey", private_jwk AS "privateJwk" FROM push_vapid_keys
        `.pipe(Effect.flatMap(decodeKeys), Effect.orDie);
        return stored[0] as unknown as VapidKeys;
      });

      const pushSetup = vapidKeys.pipe(
        Effect.map((keys) => new PushSetup({ publicKey: keys.publicKey })),
        Effect.withSpan("NotificationRepo.pushSetup"),
      );

      const subscribe = Effect.fn("NotificationRepo.subscribe")(function* (
        userId: string,
        input: SubscribePushInput,
      ) {
        // A browser belongs to whoever subscribed it last: someone else signing in on a shared
        // computer takes it over.
        yield* sql`
          INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, device)
          VALUES (${input.endpoint}, ${userId}, ${input.p256dh}, ${input.auth}, ${input.device})
          ON CONFLICT (endpoint) DO UPDATE
          SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
              device = EXCLUDED.device, created_at = now()
        `.pipe(Effect.orDie);
      });

      const unsubscribe = Effect.fn("NotificationRepo.unsubscribe")(function* (
        userId: string,
        endpoint: string,
      ) {
        yield* sql`
          DELETE FROM push_subscriptions WHERE endpoint = ${endpoint} AND user_id = ${userId}
        `.pipe(Effect.orDie);
      });

      const sender = Effect.serviceOption(PushSender).pipe(
        Effect.map(Option.getOrElse(() => PushSender.fetch)),
      );

      /** Pushes `message` to one browser and forgets a subscription that has gone. */
      const pushTo = (
        { send }: PushSender["Service"],
        target: PushTarget,
        message: PushMessage,
        keys: VapidKeys,
      ) =>
        Effect.gen(function* () {
          const request = yield* Effect.promise(() => pushRequest(target, message, keys));
          const outcome: PushOutcome = yield* send(request);
          if (outcome === "gone") {
            yield* sql`DELETE FROM push_subscriptions WHERE endpoint = ${target.endpoint}`;
          } else if (outcome === "delivered") {
            yield* sql`
              UPDATE push_subscriptions SET last_sent_at = now() WHERE endpoint = ${target.endpoint}
            `;
          }
          return outcome;
        }).pipe(Effect.orDie);

      const sendTest = Effect.fn("NotificationRepo.sendTest")(function* (
        userId: string,
        endpoint: string,
      ) {
        const rows = yield* sql`
          SELECT user_id AS "userId", endpoint, p256dh, auth FROM push_subscriptions
          WHERE endpoint = ${endpoint} AND user_id = ${userId}
        `.pipe(Effect.flatMap(decodeSubscriptions), Effect.orDie);
        const target = rows[0];
        if (target === undefined) {
          return yield* new ValidationFailed({
            message: "Notifications aren't on in this browser. Turn them on first.",
          });
        }
        const outcome = yield* pushTo(
          yield* sender,
          target,
          {
            title: "RL One notifications are on",
            body: "This is how you'll hear when someone mentions you.",
            url: "/",
            tag: "rl-one-test",
            unread: yield* unreadCount(userId),
          },
          yield* vapidKeys,
        );
        return { delivered: outcome === "delivered" };
      });

      /** Pushes `notifications` to every browser their recipients turned push on in. */
      const pushAll = (
        push: PushSender["Service"],
        notifications: ReadonlyArray<NewNotification>,
        summary: PushSummary | undefined,
      ) =>
        Effect.gen(function* () {
          const userIds = [...new Set(notifications.map((n) => n.userId))];
          const subscriptions = yield* sql`
            SELECT user_id AS "userId", endpoint, p256dh, auth FROM push_subscriptions
            WHERE user_id IN ${sql.in(userIds)}
          `.pipe(Effect.flatMap(decodeSubscriptions), Effect.orDie);
          if (subscriptions.length === 0) return;

          const keys = yield* vapidKeys;
          const unread = new Map<string, number>();
          for (const userId of new Set(subscriptions.map((s) => s.userId))) {
            unread.set(userId, yield* unreadCount(userId));
          }
          const messages = (
            mine: ReadonlyArray<NewNotification>,
          ): Array<Omit<PushMessage, "unread">> =>
            summary !== undefined && mine.length > 1
              ? [summary(mine)]
              : mine.map((n) => ({
                  title: titleOf(n),
                  body: n.excerpt,
                  url: n.path,
                  tag: `${n.recordKind}:${n.recordKey}`,
                }));
          const jobs = subscriptions.flatMap((target) =>
            messages(notifications.filter((n) => n.userId === target.userId)).map((message) =>
              pushTo(push, target, { ...message, unread: unread.get(target.userId) ?? 0 }, keys),
            ),
          );
          yield* Effect.all(jobs, { concurrency: 10, discard: true });
        }).pipe(
          Effect.catchCause((cause) => Effect.logError("Notifications not pushed", cause)),
          Effect.withSpan("NotificationRepo.pushAll"),
        );

      const notify = Effect.fn("NotificationRepo.notify")(function* (
        notifications: ReadonlyArray<NewNotification>,
        summary?: PushSummary,
      ) {
        if (notifications.length === 0) return;
        const settingsOf = yield* settings.forUsers([
          ...new Set(notifications.map((n) => n.userId)),
        ]);
        const pushes: Array<NewNotification> = [];
        for (const wanted of notifications) {
          const mine = settingsOf(wanted.userId);
          const kind = [wanted.kind, wanted.otherwise].find(
            (k) => k !== undefined && channelsFor(mine, k).bell,
          );
          if (kind === undefined) continue;
          const n = { ...wanted, kind };
          yield* sql`
            INSERT INTO notifications (user_id, kind, actor_id, record_kind, record_key,
                                       record_label, path, comment_id, crm_task_id, excerpt)
            VALUES (${n.userId}, ${n.kind}, ${n.actorId}, ${n.recordKind}, ${n.recordKey},
                    ${n.recordLabel}, ${n.path}, ${n.commentId}, ${n.crmTaskId ?? null},
                    ${n.excerpt})
          `.pipe(Effect.orDie);
          if (channelsFor(mine, kind).push) pushes.push(n);
        }
        if (pushes.length > 0) yield* afterCommit(pushAll(yield* sender, pushes, summary));
      });

      const withdraw = Effect.fn("NotificationRepo.withdraw")(function* (commentId: number) {
        yield* sql`DELETE FROM notifications WHERE comment_id = ${commentId}`.pipe(Effect.orDie);
      });

      return {
        list,
        markRead,
        pushSetup,
        subscribe,
        unsubscribe,
        sendTest,
        notify,
        withdraw,
      };
    }),
  ).pipe(Layer.provide(NotificationSettingsRepo.layer));
}
