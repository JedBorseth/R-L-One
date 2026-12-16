import { env } from "cloudflare:workers";
import { parseEmailList, type ResolvedAccess } from "@rl-one/domain";
import type { Pool } from "pg";
import { lookUpStaffAccess } from "./staff-access.ts";

export { previewRoleFrom } from "./staff-access.ts";

/** The members of staff who are always admins on this deploy (`ADMIN_EMAILS`). */
export const configuredAdmins = (): ReadonlyArray<string> => parseEmailList(env.ADMIN_EMAILS);

/**
 * What a signed-in user may do (`lookUpStaffAccess`), with this deploy's `ADMIN_EMAILS`.
 * `previewRole` is the role an admin is previewing RL One as, from their cookie.
 */
export const lookUpAccess = (
  pool: Pool,
  user: { readonly id: string; readonly email: string },
  previewRole: string | undefined,
): Promise<ResolvedAccess> =>
  lookUpStaffAccess(pool, user, { previewRole, admins: configuredAdmins() });
