import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { Authentication } from "./Auth.ts";
import { COMMENT_KIND_PERMISSIONS, COMMENT_KINDS, type CommentKind } from "./Comment.ts";
import { RowId, ValidationFailed } from "./Common.ts";
import { areOutsideRoles, type Permission, Role } from "./Permissions.ts";

/** docs/notifications.md. */

/**
 * Why someone is told:
 * - `reply`: in a conversation they commented in, or were mentioned in, before;
 * - `watched`, `change`: a comment on a record they watch, or a change to it that matters;
 * - `assigned`, `due`: a CRM follow-up given to them, or due today;
 * - `problem`: from the shop floor, of a kind they hear about (docs/floor-problems.md);
 * - `approval`: a quote waits for theirs, or was answered, or a colleague asks for a step only
 *   their role may do;
 * - `newJob`: for Production staff;
 * - `request`: a customer's from their status page, or news of a quote request or a supplier's
 *   reply;
 * - `alert`: from an admin.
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

/** Whatever someone's settings: only its push turns off. */
export const ALWAYS_ON_BELL = [
  "mention",
  "alert",
] as const satisfies ReadonlyArray<NotificationKind>;

export const alwaysOnBell = (kind: NotificationKind): boolean =>
  (ALWAYS_ON_BELL as ReadonlyArray<NotificationKind>).includes(kind);

/** The records with comments, and two without. */
export const NotificationRecordKind = Schema.Literals([
  ...COMMENT_KINDS,
  "supplierRequest",
  "alert",
]);
export type NotificationRecordKind = typeof NotificationRecordKind.Type;

/** Nobody hears of a record they can't open. */
export const NOTIFICATION_RECORD_PERMISSIONS: {
  readonly [Kind in Exclude<NotificationRecordKind, "alert">]: Permission;
} = {
  ...(COMMENT_KIND_PERMISSIONS satisfies { readonly [Kind in CommentKind]: Permission }),
  supplierRequest: "purchasing.view",
};

/** `push`: to the person's devices. */
export const NotificationChannels = Schema.Struct({ bell: Schema.Boolean, push: Schema.Boolean });
export type NotificationChannels = typeof NotificationChannels.Type;

/** Each person sets these for themselves. */
export const NotificationSettings = Schema.Struct({
  /** Always on in the bell, so nobody misses being asked something. */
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
  /** Always on in the bell. */
  alert: NotificationChannels,
  /** Each quote, sales order and item they create. */
  autoWatchCreate: Schema.Boolean,
  autoWatchComment: Schema.Boolean,
  /** Each new order of their customers: for people linked to a rep code. */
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
  // Many a day: pushed only for whoever wants it.
  newJob: { bell: true, push: false },
  request: both,
  alert: both,
  autoWatchCreate: false,
  autoWatchComment: false,
  autoWatchCustomers: false,
};

/** Anything left out stays as it is. */
export const NotificationSettingsPatch = NotificationSettings.mapFields(
  Struct.map(Schema.optionalKey),
);
export type NotificationSettingsPatch = typeof NotificationSettingsPatch.Type;

/** Mentions and alerts always reach the bell, and a push needs the bell on. */
export const channelsFor = (
  settings: NotificationSettings,
  kind: NotificationKind,
): NotificationChannels => {
  const bell = alwaysOnBell(kind) || settings[kind].bell;
  return { bell, push: bell && settings[kind].push };
};

/** After that it leaves the bell, and is deleted. */
export const READ_NOTIFICATION_DAYS = 7;

export class Notification extends Schema.Class<Notification>("Notification")({
  id: RowId,
  kind: NotificationKind,
  actorName: Schema.NullOr(Schema.String),
  recordKind: NotificationRecordKind,
  recordKey: Schema.String,
  /** "Quote 1234 · ZZ Boxes Ltd"; for an alert, who it is from. */
  recordLabel: Schema.String,
  /** The record's page, at the comment, or the follow-ups list. Empty for an alert. */
  path: Schema.String,
  /**
   * The start of the comment, what changed, or what the follow-up is and when it is due; all of an
   * alert's message.
   */
  excerpt: Schema.String,
  /** An alert's, in order, each read from `staffAlertImageUrl`. */
  images: Schema.Array(RowId),
  createdAt: Schema.Date,
  readAt: Schema.NullOr(Schema.Date),
}) {}

export class NotificationsPage extends Schema.Class<NotificationsPage>("NotificationsPage")({
  notifications: Schema.Array(Notification),
  /** Of all the user's notifications, on every page. */
  unread: Schema.Int,
  /** Pass as `before` for the next page. */
  nextBefore: Schema.NullOr(RowId),
}) {}

export const ListNotificationsInput = Schema.Struct({
  before: Schema.optionalKey(RowId),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
});
export type ListNotificationsInput = typeof ListNotificationsInput.Type;

/** Chrome and Android, Firefox, Safari and iPhone, Edge. The backend sends to nowhere else. */
export const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
] as const;

/** An https address on the default port, at one of `PUSH_SERVICE_HOSTS` or a host under one. */
export const isPushEndpoint = (endpoint: string): boolean => {
  const match = /^https:\/\/([a-z0-9.-]+)\/[^\s#]*$/i.exec(endpoint);
  const host = match?.[1]?.toLowerCase();
  return (
    host !== undefined &&
    PUSH_SERVICE_HOSTS.some((known) => host === known || host.endsWith(`.${known}`))
  );
};

const PushEndpoint = Schema.String.check(Schema.isMaxLength(1000)).check(
  Schema.makeFilter((s: string) => isPushEndpoint(s) || "a browser push service address"),
);
/** Base64url. */
const PushKey = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{16,200}={0,2}$/));

export const SubscribePushInput = Schema.Struct({
  endpoint: PushEndpoint,
  p256dh: PushKey,
  auth: PushKey,
  /** For the list of devices ("Chrome on Windows"). */
  device: Schema.String.check(Schema.isMaxLength(100)),
});
export type SubscribePushInput = typeof SubscribePushInput.Type;

export class PushSetup extends Schema.Class<PushSetup>("PushSetup")({
  /** RL One's VAPID key, base64url: what a browser subscribes with. */
  publicKey: Schema.String,
}) {}

/** When the sender's name isn't shown. */
export const SYSTEM_SENDER = "SYSTEM";

/** The bell and a phone show all of it. */
export const STAFF_ALERT_MAX_LENGTH = 500;

/** `system`: `SYSTEM_SENDER`. `me`: the admin sending it. */
export const StaffAlertFrom = Schema.Literals(["system", "me"]);
export type StaffAlertFrom = typeof StaffAlertFrom.Type;

/** Whoever holds one of `roles`, and each of `userIds` whatever their roles. */
export const StaffAlertAudience = Schema.Struct({
  roles: Schema.Array(Role),
  userIds: Schema.Array(Schema.NonEmptyString),
});
export type StaffAlertAudience = typeof StaffAlertAudience.Type;

/**
 * `staff` is everyone with a role whose account isn't disabled. To everyone (`to` undefined) it is
 * company news, which someone who holds only an outside role doesn't get. The screen shows this
 * list before sending and the server sends to it.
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

export const STAFF_ALERT_MAX_IMAGES = 4;

/** Together. They travel inside the RPC, so the screen shrinks a photo before sending it. */
export const STAFF_ALERT_IMAGES_MAX_BYTES = 5 * 1024 * 1024;

export const StaffAlertImageType = Schema.Literals(["image/jpeg", "image/png", "image/webp"]);
export type StaffAlertImageType = typeof StaffAlertImageType.Type;

export const StaffAlertImageUpload = Schema.Struct({
  fileName: Schema.String.check(Schema.isMaxLength(200)),
  contentType: StaffAlertImageType,
  /** Base64 on the wire. */
  data: Schema.Uint8ArrayFromBase64,
});

/** `GET /files/alerts/<id>`. */
export const STAFF_ALERT_IMAGES_PATH = "/files/alerts";

/** Only those it was sent to, and admins, may read it. */
export const staffAlertImageUrl = (id: number): string => `${STAFF_ALERT_IMAGES_PATH}/${id}`;

export const SendStaffAlertInput = Schema.Struct({
  message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(STAFF_ALERT_MAX_LENGTH)),
  from: StaffAlertFrom,
  to: Schema.optionalKey(StaffAlertAudience),
  images: Schema.optionalKey(
    Schema.Array(StaffAlertImageUpload).check(Schema.isMaxLength(STAFF_ALERT_MAX_IMAGES)),
  ),
});
export type SendStaffAlertInput = typeof SendStaffAlertInput.Type;

export const StaffAlertRecipient = Schema.Struct({
  name: Schema.String,
  /** It has left their unread notifications. */
  read: Schema.Boolean,
});

export class StaffAlert extends Schema.Class<StaffAlert>("StaffAlert")({
  id: RowId,
  message: Schema.String,
  /** `me`: it showed the name of whoever sent it (`sentBy`). */
  from: StaffAlertFrom,
  /** For admins to see even when it was from SYSTEM. */
  sentBy: Schema.String,
  sentAt: Schema.Date,
  /** If not, `toRoles` and `toPeople` say who was picked. */
  toEveryone: Schema.Boolean,
  toRoles: Schema.Array(Role),
  /** Picked by name. */
  toPeople: Schema.Int,
  /** How many people it went to, and have yet to read it. */
  sentTo: Schema.Int,
  unread: Schema.Int,
  /** By name. */
  recipients: Schema.Array(StaffAlertRecipient),
  /** In order, each read from `staffAlertImageUrl`. */
  images: Schema.Array(RowId),
}) {}

export class NotificationRpcs extends RpcGroup.make(
  /** Newest first. Read ones are left out `READ_NOTIFICATION_DAYS` after they were read. */
  Rpc.make("listNotifications", {
    payload: ListNotificationsInput,
    success: NotificationsPage,
  }),
  /** Every one when `ids` is left out. */
  Rpc.make("markNotificationsRead", {
    payload: { ids: Schema.optionalKey(Schema.Array(RowId)) },
    success: Schema.Struct({ unread: Schema.Int }),
  }),
  Rpc.make("getNotificationSettings", {
    success: NotificationSettings,
  }),
  /** What is left out stays as it is. */
  Rpc.make("setNotificationSettings", {
    payload: NotificationSettingsPatch,
    success: NotificationSettings,
  }),
  /** For a browser to subscribe to push notifications with. */
  Rpc.make("getPushSetup", {
    success: PushSetup,
  }),
  /** As well as to the user's other devices. */
  Rpc.make("subscribePush", {
    payload: SubscribePushInput,
    error: ValidationFailed,
  }),
  Rpc.make("unsubscribePush", {
    payload: { endpoint: Schema.String.check(Schema.isMaxLength(1000)) },
  }),
  /** False if the push service refused it. */
  Rpc.make("sendTestPush", {
    payload: { endpoint: Schema.String.check(Schema.isMaxLength(1000)) },
    success: Schema.Struct({ delivered: Schema.Boolean }),
    error: ValidationFailed,
  }),
  /** Newest first. */
  Rpc.make("listStaffAlerts", {
    success: Schema.Array(StaffAlert),
  }),
  /**
   * To everyone who uses RL One, the sender included, or only to those picked (`to`). Refused when
   * nobody would get it, or a picture isn't one.
   */
  Rpc.make("sendStaffAlert", {
    payload: SendStaffAlertInput,
    success: StaffAlert,
    error: ValidationFailed,
  }),
).middleware(Authentication) {}
