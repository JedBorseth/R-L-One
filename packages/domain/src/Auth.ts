import * as Context from "effect/Context";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";
import { Permission, permissionsFor, Role } from "./Permissions.ts";

/** Only RL Packaging staff can have an account. */
export const STAFF_EMAIL_DOMAIN = "rlpackaging.ca";

/** True when `email` is an address at {@link STAFF_EMAIL_DOMAIN}. */
export const isStaffEmail = (email: string): boolean =>
  email.trim().toLowerCase().endsWith(`@${STAFF_EMAIL_DOMAIN}`);

/**
 * A signed-in member of staff, as the backend sees them. The website's `/rpc` proxy looks
 * up their roles on every call and sends the permissions those roles grant; while an
 * admin previews a role, `permissions` are that role's and `previewRole` names it.
 */
export class StaffUser extends Schema.Class<StaffUser>("StaffUser")({
  id: Schema.NonEmptyString,
  email: Schema.NonEmptyString,
  name: Schema.String,
  roles: Schema.Array(Role),
  permissions: Schema.Array(Permission),
  previewRole: Schema.optional(Role),
}) {
  /** True when the user holds `permission`. */
  can(permission: Permission): boolean {
    return this.permissions.includes(permission);
  }
}

/** A {@link StaffUser} holding `roles` and every permission they grant. */
export const staffUserWithRoles = (
  fields: { readonly id: string; readonly email: string; readonly name: string },
  roles: ReadonlyArray<Role>,
): StaffUser => new StaffUser({ ...fields, roles, permissions: permissionsFor(roles) });

/**
 * The header the website's `/rpc` proxy uses to pass the signed-in user to the
 * backend, JSON-encoded. The backend has no public URL, so only the proxy can set
 * it; the proxy drops any copy the browser sends.
 */
export const STAFF_USER_HEADER = "x-rl-one-user";

/**
 * Set to `claude` on calls the website's MCP endpoint makes, for whichever AI is connected, so
 * History (docs/change-history.md) and usage analytics (docs/analytics.md) can tell them from
 * the screens'. The `/rpc` proxy drops any copy the browser
 * sends.
 */
export const CALLER_HEADER = "x-rl-one-via";

/** Every RPC that needs a signed-in user fails with this when there is none. */
export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", {}) {}

/**
 * The user is signed in but may not make this call: their roles lack `permission`, they
 * have no role yet, or an admin disabled them.
 */
export class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {
  permission: Schema.String,
}) {}

/**
 * The cookie an admin's browser sets to preview RL One as one role. The website honours it
 * only for users who can manage users (`resolveAccess`), and never forwards it to the
 * backend: the proxy sends the previewed permissions instead.
 */
export const PREVIEW_ROLE_COOKIE = "rl-one-preview-role";

/** The signed-in user, provided to handlers by {@link Authentication}. */
export class CurrentUser extends Context.Service<CurrentUser, StaffUser>()("rl-one/CurrentUser") {}

/**
 * RPC middleware that requires a signed-in user holding the permission
 * `RPC_PERMISSIONS` names for the call. Apply it to an `RpcGroup` with
 * `.middleware(Authentication)`; groups meant for customers (order-status links)
 * leave it off.
 */
export class Authentication extends RpcMiddleware.Service<
  Authentication,
  { provides: CurrentUser }
>()("rl-one/Authentication", { error: Schema.Union([Unauthorized, Forbidden]) }) {}
