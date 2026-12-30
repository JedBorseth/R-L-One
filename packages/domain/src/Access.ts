import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  businessFormat,
  Code,
  NotFound,
  SignInEmail,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { AccessStatus, Role } from "./Permissions.ts";
import { TimeOfDay } from "./Transport.ts";

/** A member of staff on the Users screen. */
export class StaffMember extends Schema.Class<StaffMember>("StaffMember")({
  id: Schema.NonEmptyString,
  email: Schema.String,
  name: Schema.String,
  roles: Schema.Array(Role),
  status: AccessStatus,
  /** When they first signed in. */
  createdAt: Schema.Date,
  /** Their most recent session activity, if any. */
  lastSeenAt: Schema.NullOr(Schema.Date),
  /** Sessions that haven't expired. */
  activeSessions: Schema.Int,
}) {}

/** A member of staff as other staff look them up: to suggest in fields asking for one. */
export class StaffDirectoryEntry extends Schema.Class<StaffDirectoryEntry>("StaffDirectoryEntry")({
  email: Schema.String,
  name: Schema.String,
  /** Whether their roles let them approve quotes (`quotes.approve`), once named an approver. */
  approvesQuotes: Schema.Boolean,
  /** The sales rep (`rep` code) they are; null when they aren't one. */
  repCode: Schema.NullOr(Code),
}) {}

/** Someone who has not signed in yet, and the roles they get when they do. */
export class ExpectedStaff extends Schema.Class<ExpectedStaff>("ExpectedStaff")({
  email: Schema.String,
  roles: Schema.Array(Role),
}) {}

export const AccessAuditAction = Schema.Literals(["grant", "revoke", "disable", "enable"]);
export type AccessAuditAction = typeof AccessAuditAction.Type;

/** One change to someone's access: who did it, to whom, and when. */
export class AccessAuditEntry extends Schema.Class<AccessAuditEntry>("AccessAuditEntry")({
  id: Schema.Int,
  at: Schema.Date,
  action: AccessAuditAction,
  role: Schema.NullOr(Role),
  userId: Schema.String,
  userName: Schema.String,
  userEmail: Schema.String,
  /** Null when the change came from configuration (ADMIN_EMAILS) or a test sign-in. */
  actorName: Schema.NullOr(Schema.String),
}) {}

/**
 * The hours a user may use RL One (OrderlineBOX's restricted access), in the plant's time zone.
 * `from` later than `until` runs past midnight (a night shift, 22:00 to 06:00).
 */
export const AccessHours = Schema.Struct({ from: TimeOfDay, until: TimeOfDay }).check(
  Schema.makeFilter((h) =>
    h.from === h.until
      ? { path: ["until"], issue: "the end must differ from the start" }
      : undefined,
  ),
);
export type AccessHours = typeof AccessHours.Type;

/** The time of day `now` is at the plant, "HH:MM". */
export const plantTimeOfDay = (now: Date): string =>
  businessFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);

/** Whether `now` falls inside `hours` (from inclusive, until exclusive); no hours = always. */
export const withinAccessHours = (hours: AccessHours | null, now: Date): boolean => {
  if (hours === null) return true;
  const time = plantTimeOfDay(now);
  return hours.from < hours.until
    ? time >= hours.from && time < hours.until
    : time >= hours.from || time < hours.until;
};

/**
 * A user's preferences and limits (OrderlineBOX `UTLm001`), set by an admin on Setup › Users
 * and roles: the stock location screens start from, whether a document opens the print dialog
 * as soon as it is ready, the rep they are, and the hours they may sign in.
 */
/** How many rows a user's lists can load at a time. */
export const LIST_PAGE_SIZES = [10, 25, 50, 100] as const;
export const ListPageSize = Schema.Literals(LIST_PAGE_SIZES);
export type ListPageSize = typeof ListPageSize.Type;

/** The home-page dashboards (docs/auth.md, "Dashboards"): one per role, the overview for admins. */
export const DASHBOARD_IDS = [
  "overview",
  "sales",
  "estimating",
  "production",
  "shopfloor",
  "purchasing",
  "accounts",
] as const;
export const DashboardId = Schema.Literals(DASHBOARD_IDS);
export type DashboardId = typeof DashboardId.Type;

/** A dashboard panel's id (`apps/web/src/components/dashboard/views.ts`, `PANEL_IDS`). */
export const DashboardPanelId = Schema.String.check(Schema.isPattern(/^[a-z][A-Za-z]{0,39}$/));

/** The most panels a dashboard may list. */
export const MAX_DASHBOARD_PANELS = 40;

/**
 * The panels someone chose for one of their dashboards, in order. Ids the web app no longer
 * knows are skipped; a dashboard with no layout shows its role's default.
 */
export const DashboardLayout = Schema.Struct({
  dashboard: DashboardId,
  panels: Schema.Array(DashboardPanelId).check(Schema.isMaxLength(MAX_DASHBOARD_PANELS)),
});
export type DashboardLayout = typeof DashboardLayout.Type;

export class StaffPreferences extends Schema.Class<StaffPreferences>("StaffPreferences")({
  /** A `location` code; null for none. */
  defaultLocationCode: Schema.NullOr(Code),
  /**
   * The sales rep (`rep` code) this person is: their orders and customers are the ones whose
   * customer has this rep ("My customers" on the lists). Null when they aren't one.
   */
  repCode: Schema.NullOr(Code),
  /**
   * On the order desk: told of every customer request they may decide, and of delivery problems
   * nobody else is told of, whatever their roles and rep (docs/notifications.md).
   */
  orderDesk: Schema.Boolean,
  /** Open the print dialog as soon as a document is ready (OrderlineBOX "view prints immediately"). */
  printImmediately: Schema.Boolean,
  /**
   * Rows to load at a time (OrderlineBOX "Max Search Results"): how many a list held in the
   * browser shows at first, and adds as the user scrolls. Null: the standard 50.
   */
  listPageSize: Schema.NullOr(ListPageSize),
  /** Null: any time. */
  accessHours: Schema.NullOr(AccessHours),
  /** The dashboards they arranged themselves ("Customize"); the rest show the role's default. */
  dashboards: Schema.Array(DashboardLayout),
  /** Show the office screens tighter, with more rows on screen. Their own choice; on by default. */
  compactView: Schema.Boolean,
}) {}

export const SetStaffPreferencesInput = Schema.Struct({
  userId: Schema.NonEmptyString,
  defaultLocationCode: Schema.NullOr(Code),
  /** Omit to keep the user's current rep. */
  repCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** Omit to keep whether they are on the order desk. */
  orderDesk: Schema.optionalKey(Schema.Boolean),
  printImmediately: Schema.Boolean,
  /** Omit to keep the user's current page size. */
  listPageSize: Schema.optionalKey(Schema.NullOr(ListPageSize)),
  accessHours: Schema.NullOr(AccessHours),
});
export type SetStaffPreferencesInput = typeof SetStaffPreferencesInput.Type;

/**
 * Users and roles. Every RPC here but `listStaffDirectory` needs `users.manage` (RPC_PERMISSIONS). An admin can't
 * take away their own admin role or disable themselves, and the last active admin can't
 * be removed, so nobody locks everyone out.
 */
export class AccessRpcs extends RpcGroup.make(
  /** Everyone who has signed in: pending first, then by name. */
  Rpc.make("listStaffMembers", {
    success: Schema.Array(StaffMember),
  }),
  /** The names and emails of everyone who has signed in and isn't disabled, by name. */
  Rpc.make("listStaffDirectory", {
    success: Schema.Array(StaffDirectoryEntry),
  }),
  /** Replace a user's roles; an empty list sends them back to pending. */
  Rpc.make("setStaffRoles", {
    payload: {
      userId: Schema.NonEmptyString,
      roles: Schema.Array(Role),
      /** The roles the form opened with: only what was ticked or unticked since is changed. */
      seen: Schema.optionalKey(Schema.Array(Role)),
    },
    success: StaffMember,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** People given roles before their first sign-in, by email. */
  Rpc.make("listExpectedStaff", {
    success: Schema.Array(ExpectedStaff),
  }),
  /**
   * Replace the roles someone gets when they first sign in; an empty list forgets them.
   * Refused once they have signed in: `setStaffRoles` changes their roles then.
   */
  Rpc.make("setExpectedStaffRoles", {
    payload: {
      /** An address outside the company can be given outside roles only (`OUTSIDE_ROLES`). */
      email: SignInEmail,
      roles: Schema.Array(Role),
      /** The roles the form opened with, none when adding someone: refused if they aren't these. */
      seen: Schema.optionalKey(Schema.Array(Role)),
    },
    error: ValidationFailed,
  }),
  /** Disable (ending every session) or re-enable a user. */
  Rpc.make("setStaffDisabled", {
    payload: { userId: Schema.NonEmptyString, disabled: Schema.Boolean },
    success: StaffMember,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** A user's preferences and access hours; the defaults when none are set. */
  Rpc.make("getStaffPreferences", {
    payload: { userId: Schema.NonEmptyString },
    success: StaffPreferences,
    error: NotFound,
  }),
  /**
   * Replace a user's preferences and access hours. The codes must be active. An admin can't
   * restrict their own hours, so nobody locks themselves out.
   */
  Rpc.make("setStaffPreferences", {
    payload: SetStaffPreferencesInput,
    success: StaffPreferences,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  /** The signed-in user's own preferences, for the screens that use them. */
  Rpc.make("getMyPreferences", {
    success: StaffPreferences,
  }),
  /**
   * Choose the panels, in order, on one of the signed-in user's own dashboards; null puts
   * back their role's default.
   */
  Rpc.make("setMyDashboard", {
    payload: {
      dashboard: DashboardId,
      panels: Schema.NullOr(
        Schema.Array(DashboardPanelId).check(Schema.isMaxLength(MAX_DASHBOARD_PANELS)),
      ),
    },
    success: StaffPreferences,
  }),
  /** Turn compact view on or off for the signed-in user. */
  Rpc.make("setCompactView", {
    payload: { compact: Schema.Boolean },
    success: StaffPreferences,
  }),
  /** Newest first. */
  Rpc.make("listAccessAudit", {
    payload: {
      userId: Schema.optional(Schema.NonEmptyString),
      limit: Schema.optional(
        Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 500 }))),
      ),
    },
    success: Schema.Array(AccessAuditEntry),
  }),
).middleware(Authentication) {}
