import { env } from "cloudflare:workers";
import { parseEmailList } from "@rl-one/domain";

/** The members of staff who are always admins on this deploy (`ADMIN_EMAILS`). */
export const configuredAdmins = (): ReadonlyArray<string> => parseEmailList(env.ADMIN_EMAILS);
