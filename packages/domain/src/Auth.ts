import * as Context from "effect/Context";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";

/** Only RL Packaging staff can have an account. */
export const STAFF_EMAIL_DOMAIN = "rlpackaging.ca";

/** True when `email` is an address at {@link STAFF_EMAIL_DOMAIN}. */
export const isStaffEmail = (email: string): boolean =>
  email.trim().toLowerCase().endsWith(`@${STAFF_EMAIL_DOMAIN}`);

/** A signed-in member of staff, as the backend sees them. */
export class StaffUser extends Schema.Class<StaffUser>("StaffUser")({
  id: Schema.NonEmptyString,
  email: Schema.NonEmptyString,
  name: Schema.String,
}) {}

/**
 * The header the website's `/rpc` proxy uses to pass the signed-in user to the
 * backend, JSON-encoded. The backend has no public URL, so only the proxy can set
 * it; the proxy drops any copy the browser sends.
 */
export const STAFF_USER_HEADER = "x-rl-one-user";

/** Every RPC that needs a signed-in user fails with this when there is none. */
export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", {}) {}

/** The signed-in user, provided to handlers by {@link Authentication}. */
export class CurrentUser extends Context.Service<CurrentUser, StaffUser>()("rl-one/CurrentUser") {}

/**
 * RPC middleware that requires a signed-in user. Apply it to an `RpcGroup`
 * with `.middleware(Authentication)`; groups meant for customers (order-status
 * links) leave it off.
 */
export class Authentication extends RpcMiddleware.Service<
  Authentication,
  { provides: CurrentUser }
>()("rl-one/Authentication", { error: Unauthorized }) {}
