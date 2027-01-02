import {
  type AccessStatus,
  type Permission,
  PREVIEW_ROLE_COOKIE,
  type ResolvedAccess,
  type Role,
  resolveAccess,
  withinAccessHours,
} from "@rl-one/domain";
import type { Pool } from "pg";

/*
 * What a signed-in member of staff may do, without the Worker's `env`: `access.ts` passes in
 * `ADMIN_EMAILS` for the session path, and the OAuth bearer path (`bearer.ts`) does the same.
 * Kept free of `cloudflare:workers` so tests in Node can use it.
 */

export interface SessionUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly status: AccessStatus;
  /** The roles they hold (their own, even while previewing). */
  readonly roles: ReadonlyArray<Role>;
  /** What they may do now: their roles' permissions, or the previewed role's. */
  readonly permissions: ReadonlyArray<Permission>;
  /** Set while an admin previews RL One as this role. */
  readonly previewRole?: Role;
  /** The hours a `restricted` user may use RL One. */
  readonly accessHours?: { readonly from: string; readonly until: string };
}

/**
 * The JSON the backend reads from `x-rl-one-user` (`STAFF_USER_HEADER`): who is calling and
 * what they may do. The backend trusts it, so only the website's own proxies set it.
 */
export const staffUserHeaderValue = (user: SessionUser): string => {
  const { id, email, name, roles, permissions, previewRole } = user;
  return JSON.stringify({ id, email, name, roles, permissions, previewRole });
};

/** The preview role an admin's browser asked for, from its cookie. */
export const previewRoleFrom = (headers: Headers): string | undefined => {
  const cookie = headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === PREVIEW_ROLE_COOKIE) return decodeURIComponent(value.join("="));
  }
  return undefined;
};

/**
 * Looks up a signed-in user's roles, disabled flag and access hours and works out what they
 * may do. Outside their access hours (Setup › Users and roles) they may do nothing.
 * Runs on every `/rpc` call, every `/mcp` call and every server-side staff page load, so role
 * changes and disables take effect at once (not after the session cookie cache expires).
 *
 * A user with no role gets the ones an admin set for their email before they first signed in
 * (`expected_staff_roles`), logged as that admin's grant. They are used up, so taking the roles
 * away later sticks.
 *
 * A user listed in `admins` (`ADMIN_EMAILS`) who isn't disabled is given the admin role the
 * first time they are seen without it, logged with no actor, so a deploy always has an admin.
 */
export async function lookUpStaffAccess(
  pool: Pool,
  user: { readonly id: string; readonly email: string },
  {
    previewRole,
    admins,
  }: { readonly previewRole: string | undefined; readonly admins: ReadonlyArray<string> },
): Promise<ResolvedAccess> {
  const { rows } = await pool.query<{
    disabled: boolean;
    roles: Array<string>;
    access_from: string | null;
    access_until: string | null;
  }>(
    `SELECT
       EXISTS (SELECT 1 FROM staff_disabled WHERE user_id = $1) AS disabled,
       COALESCE((SELECT array_agg(role) FROM staff_roles WHERE user_id = $1), '{}') AS roles,
       (SELECT to_char(access_from, 'HH24:MI') FROM staff_preferences WHERE user_id = $1)
         AS access_from,
       (SELECT to_char(access_until, 'HH24:MI') FROM staff_preferences WHERE user_id = $1)
         AS access_until`,
    [user.id],
  );
  const disabled = rows[0]?.disabled ?? false;
  const from = rows[0]?.access_from ?? null;
  const until = rows[0]?.access_until ?? null;
  const hours = from !== null && until !== null ? { from, until } : null;
  const roles = [...(rows[0]?.roles ?? [])];

  if (!disabled && roles.length === 0) {
    const expected = await pool.query<{ role: string }>(
      `WITH expected AS (
         DELETE FROM expected_staff_roles WHERE email = $2 RETURNING role, granted_by
       ), given AS (
         INSERT INTO staff_roles (user_id, role, granted_by)
         SELECT $1, role, granted_by FROM expected
         ON CONFLICT DO NOTHING
         RETURNING role, granted_by
       )
       INSERT INTO staff_access_audit (actor_id, user_id, action, role)
       SELECT granted_by, $1, 'grant', role FROM given
       RETURNING role`,
      [user.id, user.email],
    );
    roles.push(...expected.rows.map((r) => r.role));
  }

  if (!disabled && !roles.includes("admin") && admins.includes(user.email)) {
    const granted = await pool.query(
      `INSERT INTO staff_roles (user_id, role) VALUES ($1, 'admin') ON CONFLICT DO NOTHING`,
      [user.id],
    );
    if (granted.rowCount) {
      await pool.query(
        `INSERT INTO staff_access_audit (user_id, action, role) VALUES ($1, 'grant', 'admin')`,
        [user.id],
      );
    }
    roles.push("admin");
  }
  return resolveAccess({
    roles,
    disabled,
    previewRole,
    outsideHours: hours !== null && !withinAccessHours(hours, new Date()) ? hours : undefined,
  });
}

/**
 * The member of staff `id`, with what they may do now as themselves (never a previewed role);
 * undefined when there is none.
 */
export const staffById = async (
  pool: Pool,
  id: string,
  admins: ReadonlyArray<string>,
): Promise<SessionUser | undefined> => {
  const { rows } = await pool.query<{ id: string; email: string; name: string }>(
    "SELECT id, email, name FROM auth_user WHERE id = $1",
    [id],
  );
  const user = rows[0];
  return (
    user && {
      ...user,
      ...(await lookUpStaffAccess(pool, user, { previewRole: undefined, admins })),
    }
  );
};
