import { env } from "cloudflare:workers";
import {
  PREVIEW_ROLE_COOKIE,
  parseEmailList,
  type ResolvedAccess,
  resolveAccess,
  withinAccessHours,
} from "@rl-one/domain";
import type { Pool } from "pg";

/** The members of staff who are always admins on this deploy (`ADMIN_EMAILS`). */
export const configuredAdmins = (): ReadonlyArray<string> => parseEmailList(env.ADMIN_EMAILS);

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
 * Runs on every `/rpc` call and every server-side staff page load, so role changes and
 * disables take effect at once (not after the session cookie cache expires).
 *
 * A user listed in `ADMIN_EMAILS` who isn't disabled is given the admin role the first time
 * they are seen without it, logged with no actor, so a deploy always has an admin.
 */
export async function lookUpAccess(
  pool: Pool,
  user: { readonly id: string; readonly email: string },
  previewRole: string | undefined,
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

  if (!disabled && !roles.includes("admin") && configuredAdmins().includes(user.email)) {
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
