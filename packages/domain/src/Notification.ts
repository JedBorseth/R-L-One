import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { CommentKind } from "./Comment.ts";
import { RowId, ValidationFailed } from "./Common.ts";

/**
 * Notifications (docs/notifications.md): the bell at the top right of every screen, and the
 * same news pushed to the phones and computers where someone turned notifications on.
 */

/**
 * Why someone is told: they were mentioned in a comment; somebody added to a conversation
 * they are in (they commented there, or were mentioned there, before); somebody else gave
 * them a CRM follow-up (`assigned`); or one of their follow-ups is due (`due`, the morning
 * reminder RL One sends itself).
 */
export const NotificationKind = Schema.Literals(["mention", "reply", "assigned", "due"]);
export type NotificationKind = typeof NotificationKind.Type;

/**
 * How long a notification stays on the bell once it has been read. After that it leaves the
 * bell (and is deleted); the comment or follow-up it was about stays where it is.
 */
export const READ_NOTIFICATION_DAYS = 7;

export class Notification extends Schema.Class<Notification>("Notification")({
  id: RowId,
  kind: NotificationKind,
  /** Who did it; null for a reminder, or if their account is gone. */
  actorName: Schema.NullOr(Schema.String),
  recordKind: CommentKind,
  recordKey: Schema.String,
  /** The record in words: "Quote 1234 · ZZ Boxes Ltd". */
  recordLabel: Schema.String,
  /** Where it opens in RL One: the record's page, at the comment, or the follow-ups list. */
  path: Schema.String,
  /** The start of the comment, or what the follow-up is and when it is due. */
  excerpt: Schema.String,
  createdAt: Schema.Date,
  readAt: Schema.NullOr(Schema.Date),
}) {}

export class NotificationsPage extends Schema.Class<NotificationsPage>("NotificationsPage")({
  /** Newest first. */
  notifications: Schema.Array(Notification),
  /** How many of the user's notifications are unread, on every page. */
  unread: Schema.Int,
  /** Pass as `before` for the next page; null when there is no more. */
  nextBefore: Schema.NullOr(RowId),
}) {}

export const ListNotificationsInput = Schema.Struct({
  before: Schema.optionalKey(RowId),
  limit: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
  ),
});
export type ListNotificationsInput = typeof ListNotificationsInput.Type;

/**
 * The push services browsers use: Chrome and Android (Google), Firefox (Mozilla), Safari and
 * iPhone (Apple), Edge (Microsoft). The backend sends to nowhere else.
 */
export const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
] as const;

/**
 * True when `endpoint` is an https address, on the default port, at one of
 * `PUSH_SERVICE_HOSTS` or a host under one.
 */
export const isPushEndpoint = (endpoint: string): boolean => {
  const match = /^https:\/\/([a-z0-9.-]+)\/[^\s#]*$/i.exec(endpoint);
  const host = match?.[1]?.toLowerCase();
  return (
    host !== undefined &&
    PUSH_SERVICE_HOSTS.some((known) => host === known || host.endsWith(`.${known}`))
  );
};

const PushEndpoint = Schema.String.pipe(
  Schema.check(Schema.isMaxLength(1000)),
  Schema.check(
    Schema.makeFilter((s: string) => isPushEndpoint(s) || "a browser push service address"),
  ),
);
/** A browser's key or secret, base64url. */
const PushKey = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{16,200}={0,2}$/)));

export const SubscribePushInput = Schema.Struct({
  endpoint: PushEndpoint,
  /** The browser's public key (`p256dh`). */
  p256dh: PushKey,
  /** The browser's auth secret. */
  auth: PushKey,
  /** What the device is, for the list of devices ("Chrome on Windows"). */
  device: Schema.String.pipe(Schema.check(Schema.isMaxLength(100))),
});
export type SubscribePushInput = typeof SubscribePushInput.Type;

export class PushSetup extends Schema.Class<PushSetup>("PushSetup")({
  /** RL One's public key (VAPID), base64url: what a browser subscribes with. */
  publicKey: Schema.String,
}) {}

export class NotificationRpcs extends RpcGroup.make(
  /**
   * The signed-in user's notifications, newest first, and how many are unread. Read ones are
   * left out `READ_NOTIFICATION_DAYS` after they were read.
   */
  Rpc.make("listNotifications", {
    payload: ListNotificationsInput,
    success: NotificationsPage,
  }),
  /** Marks the user's notifications read: those in `ids`, or every one when it is left out. */
  Rpc.make("markNotificationsRead", {
    payload: { ids: Schema.optionalKey(Schema.Array(RowId)) },
    success: Schema.Struct({ unread: Schema.Int }),
  }),
  /** RL One's public key, for a browser to subscribe to push notifications with. */
  Rpc.make("getPushSetup", {
    success: PushSetup,
  }),
  /** Sends the user's notifications to this browser as well. */
  Rpc.make("subscribePush", {
    payload: SubscribePushInput,
    error: ValidationFailed,
  }),
  /** Stops sending notifications to this browser. */
  Rpc.make("unsubscribePush", {
    payload: { endpoint: Schema.String.pipe(Schema.check(Schema.isMaxLength(1000))) },
  }),
  /** Sends a test notification to this browser; false if the push service refused it. */
  Rpc.make("sendTestPush", {
    payload: { endpoint: Schema.String.pipe(Schema.check(Schema.isMaxLength(1000))) },
    success: Schema.Struct({ delivered: Schema.Boolean }),
    error: ValidationFailed,
  }),
).middleware(Authentication) {}
