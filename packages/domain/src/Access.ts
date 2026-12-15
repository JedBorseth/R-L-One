import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { NotFound, ValidationFailed } from "./Common.ts";
import { AccessStatus, Role } from "./Permissions.ts";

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
    payload: { userId: Schema.NonEmptyString, roles: Schema.Array(Role) },
    success: StaffMember,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** Disable (ending every session) or re-enable a user. */
  Rpc.make("setStaffDisabled", {
    payload: { userId: Schema.NonEmptyString, disabled: Schema.Boolean },
    success: StaffMember,
    error: Schema.Union([NotFound, ValidationFailed]),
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
