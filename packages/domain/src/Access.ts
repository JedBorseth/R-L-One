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

export class StaffMember extends Schema.Class<StaffMember>("StaffMember")({
  id: Schema.NonEmptyString,
  email: Schema.String,
  name: Schema.String,
  roles: Schema.Array(Role),
  status: AccessStatus,
  createdAt: Schema.Date,
  /** Their most recent session activity. */
  lastSeenAt: Schema.NullOr(Schema.Date),
  activeSessions: Schema.Int,
}) {}

/** As other staff look them up. */
export class StaffDirectoryEntry extends Schema.Class<StaffDirectoryEntry>("StaffDirectoryEntry")({
  email: Schema.String,
  name: Schema.String,
  /** Holds `quotes.approve`, so can be named an approver. */
  approvesQuotes: Schema.Boolean,
  /** The `rep` code they are. */
  repCode: Schema.NullOr(Code),
}) {}

/** The roles they get when they first sign in. */
export class ExpectedStaff extends Schema.Class<ExpectedStaff>("ExpectedStaff")({
  email: Schema.String,
  roles: Schema.Array(Role),
}) {}

export const AccessAuditAction = Schema.Literals(["grant", "revoke", "disable", "enable"]);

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
 * In the plant's time zone (OrderlineBOX's restricted access). `from` later than `until` runs past
 * midnight: a night shift, 22:00 to 06:00.
 */
export const AccessHours = Schema.Struct({ from: TimeOfDay, until: TimeOfDay }).check(
  Schema.makeFilter((h) =>
    h.from === h.until
      ? { path: ["until"], issue: "the end must differ from the start" }
      : undefined,
  ),
);
export type AccessHours = typeof AccessHours.Type;

export const plantTimeOfDay = (now: Date): string =>
  businessFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);

/** `from` inclusive, `until` exclusive; no hours = always. */
export const withinAccessHours = (hours: AccessHours | null, now: Date): boolean => {
  if (hours === null) return true;
  const time = plantTimeOfDay(now);
  return hours.from < hours.until
    ? time >= hours.from && time < hours.until
    : time >= hours.from || time < hours.until;
};

/** Rows a list can load at a time. */
export const LIST_PAGE_SIZES = [10, 25, 50, 100] as const;
export const ListPageSize = Schema.Literals(LIST_PAGE_SIZES);
export type ListPageSize = typeof ListPageSize.Type;

/** docs/auth.md, "Dashboards": one per role, the overview for admins. */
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

/** `PANEL_IDS` in `apps/web/src/components/dashboard/views.ts`. */
export const DashboardPanelId = Schema.String.check(Schema.isPattern(/^[a-z][A-Za-z]{0,39}$/));

/** The most panels a dashboard may list. */
export const MAX_DASHBOARD_PANELS = 40;

/**
 * The panels, in the order chosen. Ids the web app no longer knows are skipped; with no layout, a
 * dashboard shows its role's default.
 */
export const DashboardLayout = Schema.Struct({
  dashboard: DashboardId,
  panels: Schema.Array(DashboardPanelId).check(Schema.isMaxLength(MAX_DASHBOARD_PANELS)),
});
export type DashboardLayout = typeof DashboardLayout.Type;

export class StaffPreferences extends Schema.Class<StaffPreferences>("StaffPreferences")({
  defaultLocationCode: Schema.NullOr(Code),
  /** The `rep` code this person is, which decides "My customers" on the lists. */
  repCode: Schema.NullOr(Code),
  /**
   * Told of every customer request they may decide, and of delivery problems nobody else is told
   * of, whatever their roles and rep (docs/notifications.md).
   */
  orderDesk: Schema.Boolean,
  /** OrderlineBOX "view prints immediately". */
  printImmediately: Schema.Boolean,
  /**
   * Rows a list shows at first, and adds as the user scrolls (OrderlineBOX "Max Search Results").
   * Null: the standard 50.
   */
  listPageSize: Schema.NullOr(ListPageSize),
  accessHours: Schema.NullOr(AccessHours),
  dashboards: Schema.Array(DashboardLayout),
  /** More rows on screen. On by default. */
  compactView: Schema.Boolean,
}) {}

export const SetStaffPreferencesInput = Schema.Struct({
  userId: Schema.NonEmptyString,
  defaultLocationCode: Schema.NullOr(Code),
  /** Each optional field keeps its value when omitted. */
  repCode: Schema.optionalKey(Schema.NullOr(Code)),
  orderDesk: Schema.optionalKey(Schema.Boolean),
  printImmediately: Schema.Boolean,
  listPageSize: Schema.optionalKey(Schema.NullOr(ListPageSize)),
  accessHours: Schema.NullOr(AccessHours),
});
export type SetStaffPreferencesInput = typeof SetStaffPreferencesInput.Type;

/**
 * Every RPC here but `listStaffDirectory` needs `users.manage`. An admin can't take away their own
 * admin role or disable themselves, and the last active admin can't be removed, so nobody locks
 * everyone out.
 */
export class AccessRpcs extends RpcGroup.make(
  /** Pending first, then by name. */
  Rpc.make("listStaffMembers", {
    success: Schema.Array(StaffMember),
  }),
  Rpc.make("listStaffDirectory", {
    success: Schema.Array(StaffDirectoryEntry),
  }),
  /** An empty list sends them back to pending. */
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
  /** By email. */
  Rpc.make("listExpectedStaff", {
    success: Schema.Array(ExpectedStaff),
  }),
  /**
   * An empty list forgets them. Refused once they have signed in: `setStaffRoles` changes their
   * roles then.
   */
  Rpc.make("setExpectedStaffRoles", {
    payload: {
      /** Outside the company, outside roles only (`OUTSIDE_ROLES`). */
      email: SignInEmail,
      roles: Schema.Array(Role),
      /** The roles the form opened with, none when adding someone: refused if they aren't these. */
      seen: Schema.optionalKey(Schema.Array(Role)),
    },
    error: ValidationFailed,
  }),
  /** Disabling ends every session. */
  Rpc.make("setStaffDisabled", {
    payload: { userId: Schema.NonEmptyString, disabled: Schema.Boolean },
    success: StaffMember,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("getStaffPreferences", {
    payload: { userId: Schema.NonEmptyString },
    success: StaffPreferences,
    error: NotFound,
  }),
  /**
   * The codes must be active. An admin can't restrict their own hours, so nobody locks themselves
   * out.
   */
  Rpc.make("setStaffPreferences", {
    payload: SetStaffPreferencesInput,
    success: StaffPreferences,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("getMyPreferences", {
    success: StaffPreferences,
  }),
  /** Null puts back their role's default. */
  Rpc.make("setMyDashboard", {
    payload: {
      dashboard: DashboardId,
      panels: Schema.NullOr(
        Schema.Array(DashboardPanelId).check(Schema.isMaxLength(MAX_DASHBOARD_PANELS)),
      ),
    },
    success: StaffPreferences,
  }),
  Rpc.make("setCompactView", {
    payload: { compact: Schema.Boolean },
    success: StaffPreferences,
  }),
  /** Newest first. */
  Rpc.make("listAccessAudit", {
    payload: {
      userId: Schema.optional(Schema.NonEmptyString),
      limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))),
    },
    success: Schema.Array(AccessAuditEntry),
  }),
).middleware(Authentication) {}
