import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { COMMENT_KIND_PERMISSIONS, COMMENT_KINDS, type CommentKind } from "./Comment.ts";
import { RowId, ValidationFailed } from "./Common.ts";
import { areOutsideRoles, type Permission, Role } from "./Permissions.ts";

/**
 * Notifications (docs/notifications.md): the bell at the top right of every screen, and the
 * same news pushed to the phones and computers where someone turned notifications on.
 */

/**
 * Why someone is told: they were mentioned in a comment; somebody added to a conversation
 * they are in (they commented there, or were mentioned there, before); somebody commented on
 * a record they watch (`watched`), or changed it in a way that matters (`change`: a quote
 * won, an order cancelled); somebody else gave them a CRM follow-up (`assigned`); or one of
 * their follow-ups is due (`due`, the morning reminder RL One sends itself); or a shop floor
 * tablet reported a problem of a kind they are set to hear about (`problem`, docs/floor-problems.md);
 * or a quote waits for their approval, or theirs was answered, or a colleague asks for a step only
 * their role may do (`approval`); or somebody raised a
 * job, for Production staff (`newJob`); or a customer sent a quote or order request from their
 * status page, or there is news of a quote request or a supplier's reply (`request`); or an admin
 * sent them an alert (`alert`).
 */
export const NOTIFICATION_KINDS = [
  "mention",
  "reply",
  "watched",
  "change",
  "assigned",
  "due",
  "problem",
  "approval",
  "newJob",
  "request",
  "alert",
] as const;
export const NotificationKind = Schema.Literals(NOTIFICATION_KINDS);
export type NotificationKind = typeof NotificationKind.Type;

/** What always reaches the bell, whatever someone's settings: only its push turns off. */
export const ALWAYS_ON_BELL = [
  "mention",
  "alert",
] as const satisfies ReadonlyArray<NotificationKind>;

/** Whether `kind` always reaches the bell. */
export const alwaysOnBell = (kind: NotificationKind): boolean =>
  (ALWAYS_ON_BELL as ReadonlyArray<NotificationKind>).includes(kind);

/**
 * What a notification can be about: the records with comments, supplier quote requests, and a
 * staff alert.
 */
export const NotificationRecordKind = Schema.Literals([
  ...COMMENT_KINDS,
  "supplierRequest",
  "alert",
]);
export type NotificationRecordKind = typeof NotificationRecordKind.Type;

/** The permission each kind of record needs to be read: nobody hears of one they can't open. */
export const NOTIFICATION_RECORD_PERMISSIONS: {
  readonly [Kind in Exclude<NotificationRecordKind, "alert">]: Permission;
} = {
  ...(COMMENT_KIND_PERMISSIONS satisfies { readonly [Kind in CommentKind]: Permission }),
  supplierRequest: "purchasing.view",
};

/** Where a kind of notification goes: the bell, and the person's devices as a push. */
export const NotificationChannels = Schema.Struct({ bell: Schema.Boolean, push: Schema.Boolean });
export type NotificationChannels = typeof NotificationChannels.Type;

/**
 * What someone is notified about, which each person sets for themselves. The defaults
 * (`DEFAULT_NOTIFICATION_SETTINGS`) are everything on but the push for new jobs, and nothing
 * watched automatically.
 */
export const NotificationSettings = Schema.Struct({
  /** Always on in the bell, so nobody misses being asked something: only its push turns off. */
  mention: NotificationChannels,
  reply: NotificationChannels,
  watched: NotificationChannels,
  change: NotificationChannels,
  assigned: NotificationChannels,
  due: NotificationChannels,
  problem: NotificationChannels,
  approval: NotificationChannels,
  newJob: NotificationChannels,
  request: NotificationChannels,
  /** Always on in the bell, as mentions are. */
  alert: NotificationChannels,
  /** Watch each quote, sales order and item they create. */
  autoWatchCreate: Schema.Boolean,
  /** Watch each record they comment on. */
  autoWatchComment: Schema.Boolean,
  /** Watch each new order of their customers: for people linked to a rep code. */
  autoWatchCustomers: Schema.Boolean,
});
export type NotificationSettings = typeof NotificationSettings.Type;

const both: NotificationChannels = { bell: true, push: true };
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  mention: both,
  reply: both,
  watched: both,
  change: both,
  assigned: both,
  due: both,
  problem: both,
  approval: both,
  // Many a day: on the bell, and on a phone for whoever wants it.
  newJob: { bell: true, push: false },
  request: both,
  alert: both,
  autoWatchCreate: false,
  autoWatchComment: false,
  autoWatchCustomers: false,
};

/** What to change; anything left out stays as it is. */
export const NotificationSettingsPatch = Schema.Struct({
  mention: Schema.optionalKey(NotificationChannels),
  reply: Schema.optionalKey(NotificationChannels),
  watched: Schema.optionalKey(NotificationChannels),
  change: Schema.optionalKey(NotificationChannels),
  assigned: Schema.optionalKey(NotificationChannels),
  due: Schema.optionalKey(NotificationChannels),
  problem: Schema.optionalKey(NotificationChannels),
  approval: Schema.optionalKey(NotificationChannels),
  newJob: Schema.optionalKey(NotificationChannels),
  request: Schema.optionalKey(NotificationChannels),
  alert: Schema.optionalKey(NotificationChannels),
  autoWatchCreate: Schema.optionalKey(Schema.Boolean),
  autoWatchComment: Schema.optionalKey(Schema.Boolean),
  autoWatchCustomers: Schema.optionalKey(Schema.Boolean),
});
export type NotificationSettingsPatch = typeof NotificationSettingsPatch.Type;

/**
 * Where a kind of notification really goes for someone: mentions and alerts always reach the
 * bell, and a push needs the bell on.
 */
export const channelsFor = (
  settings: NotificationSettings,
  kind: NotificationKind,
): NotificationChannels => {
  const bell = alwaysOnBell(kind) || settings[kind].bell;
  return { bell, push: bell && settings[kind].push };
};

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
  recordKind: NotificationRecordKind,
  recordKey: Schema.String,
  /** The record in words: "Quote 1234 · ZZ Boxes Ltd"; for an alert, who it is from. */
  recordLabel: Schema.String,
  /**
   * Where it opens in RL One: the record's page, at the comment, or the follow-ups list. Empty
   * for an alert, which has no page.
   */
  path: Schema.String,
  /**
   * The start of the comment, what changed, or what the follow-up is and when it is due; all of
   * an alert's message.
   */
  excerpt: Schema.String,
  /** An alert's pictures, in order, each read from `staffAlertImageUrl`; none for the rest. */
  images: Schema.Array(RowId),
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

/** Who an alert is from when its sender's name isn't shown. */
export const SYSTEM_SENDER = "SYSTEM";

/** The longest alert, in characters: the bell and a phone show all of it. */
export const STAFF_ALERT_MAX_LENGTH = 500;

/** Who an alert shows as from: `SYSTEM_SENDER`, or the admin sending it. */
export const StaffAlertFrom = Schema.Literals(["system", "me"]);
export type StaffAlertFrom = typeof StaffAlertFrom.Type;

/**
 * Who an alert is for, when it isn't for everyone: whoever holds one of `roles`, and each of
 * `userIds` whatever their roles.
 */
export const StaffAlertAudience = Schema.Struct({
  roles: Schema.Array(Role),
  userIds: Schema.Array(Schema.NonEmptyString),
});
export type StaffAlertAudience = typeof StaffAlertAudience.Type;

/**
 * Who of `staff` (everyone with a role whose account isn't disabled) an alert reaches. To
 * everyone (`to` undefined) it is company news, so someone outside the company, who holds only
 * an outside role, gets none; they get one only when their role or they themselves are picked.
 * The screen shows this list before sending and the server sends to it.
 */
export const staffAlertRecipients = <
  Staff extends { readonly id: string; readonly roles: ReadonlyArray<string> },
>(
  staff: ReadonlyArray<Staff>,
  to: StaffAlertAudience | undefined,
): ReadonlyArray<Staff> =>
  staff.filter((person) =>
    to === undefined
      ? person.roles.length > 0 && !areOutsideRoles(person.roles as ReadonlyArray<Role>)
      : to.userIds.includes(person.id) ||
        person.roles.some((role) => (to.roles as ReadonlyArray<string>).includes(role)),
  );

/** How many pictures an alert can carry. */
export const STAFF_ALERT_MAX_IMAGES = 4;

/**
 * The most an alert's pictures can weigh together. They travel inside the RPC, as a proof of
 * delivery does, so the screen shrinks a photo before sending it.
 */
export const STAFF_ALERT_IMAGES_MAX_BYTES = 5 * 1024 * 1024;

export const StaffAlertImageType = Schema.Literals(["image/jpeg", "image/png", "image/webp"]);
export type StaffAlertImageType = typeof StaffAlertImageType.Type;

/** A picture to send with an alert. */
export const StaffAlertImageUpload = Schema.Struct({
  fileName: Schema.String.check(Schema.isMaxLength(200)),
  contentType: StaffAlertImageType,
  /** The picture's bytes (base64 on the wire). */
  data: Schema.Uint8ArrayFromBase64,
});
export type StaffAlertImageUpload = typeof StaffAlertImageUpload.Type;

/** Where the pictures of alerts are read from: `GET /files/alerts/<id>`. */
export const STAFF_ALERT_IMAGES_PATH = "/files/alerts";

/** Where the browser reads picture `id` of an alert; only those it was sent to, and admins, may. */
export const staffAlertImageUrl = (id: number): string => `${STAFF_ALERT_IMAGES_PATH}/${id}`;

export const SendStaffAlertInput = Schema.Struct({
  message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(STAFF_ALERT_MAX_LENGTH)),
  from: StaffAlertFrom,
  /** Who it is for; left out, everyone. */
  to: Schema.optionalKey(StaffAlertAudience),
  /** Pictures shown under the message, at most `STAFF_ALERT_MAX_IMAGES`. */
  images: Schema.optionalKey(
    Schema.Array(StaffAlertImageUpload).check(Schema.isMaxLength(STAFF_ALERT_MAX_IMAGES)),
  ),
});
export type SendStaffAlertInput = typeof SendStaffAlertInput.Type;

/** Someone an alert went to. */
export const StaffAlertRecipient = Schema.Struct({
  name: Schema.String,
  /** Whether it has left their unread notifications. */
  read: Schema.Boolean,
});
export type StaffAlertRecipient = typeof StaffAlertRecipient.Type;

/** An alert an admin sent. */
export class StaffAlert extends Schema.Class<StaffAlert>("StaffAlert")({
  id: RowId,
  message: Schema.String,
  /** `me`: it showed the name of whoever sent it (`sentBy`). */
  from: StaffAlertFrom,
  /** The admin who sent it, for admins to see even when it was from SYSTEM. */
  sentBy: Schema.String,
  sentAt: Schema.Date,
  /** Whether it was for everyone; if not, `toRoles` and `toPeople` say who was picked. */
  toEveryone: Schema.Boolean,
  toRoles: Schema.Array(Role),
  /** How many people were picked by name. */
  toPeople: Schema.Int,
  /** How many people it went to, and how many of them have yet to read it. */
  sentTo: Schema.Int,
  unread: Schema.Int,
  /** Exactly who it went to, by name. */
  recipients: Schema.Array(StaffAlertRecipient),
  /** Its pictures, in order, each read from `staffAlertImageUrl`. */
  images: Schema.Array(RowId),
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
  /** What the signed-in user is notified about. */
  Rpc.make("getNotificationSettings", {
    success: NotificationSettings,
  }),
  /** Changes what the signed-in user is notified about; what is left out stays as it is. */
  Rpc.make("setNotificationSettings", {
    payload: NotificationSettingsPatch,
    success: NotificationSettings,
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
  /** The latest alerts admins sent, newest first, with exactly who each went to. */
  Rpc.make("listStaffAlerts", {
    success: Schema.Array(StaffAlert),
  }),
  /**
   * Sends an alert, with any pictures, to everyone who uses RL One (a role, and not disabled),
   * the sender included, or only to the roles and people picked (`to`): on their bell, and
   * pushed to their devices. Refused when nobody would get it, or a picture isn't one.
   */
  Rpc.make("sendStaffAlert", {
    payload: SendStaffAlertInput,
    success: StaffAlert,
    error: ValidationFailed,
  }),
).middleware(Authentication) {}
