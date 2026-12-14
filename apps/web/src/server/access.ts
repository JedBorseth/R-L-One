import { env } from "cloudflare:workers";
import {
  PREVIEW_ROLE_COOKIE,
  parseEmailList,
  type ResolvedAccess,
  resolveAccess,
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
 * Looks up a signed-in user's roles and disabled flag and works out what they may do.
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
  const { rows } = await pool.query<{ disabled: boolean; roles: Array<string> }>(
    `SELECT
       EXISTS (SELECT 1 FROM staff_disabled WHERE user_id = $1) AS disabled,
       COALESCE((SELECT array_agg(role) FROM staff_roles WHERE user_id = $1), '{}') AS roles`,
    [user.id],
  );
  const disabled = rows[0]?.disabled ?? false;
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
  return resolveAccess({ roles, disabled, previewRole });
}
