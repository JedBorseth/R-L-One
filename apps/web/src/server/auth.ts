import { env, waitUntil } from "cloudflare:workers";
import type { AccessStatus, Permission, Role } from "@rl-one/domain";
import { betterAuth } from "better-auth";
import { getSessionCookie } from "better-auth/cookies";
import { Pool } from "pg";
import { lookUpAccess, previewRoleFrom } from "./access.ts";
import { authOptions, type MicrosoftConfig } from "./auth-options.ts";

/**
 * Microsoft sign-in is on when all three Entra values are set. Until then (and
 * in local dev without a `.env`) the sign-in page says it isn't configured.
 */
export const microsoftConfig = (): MicrosoftConfig | undefined =>
  env.MICROSOFT_CLIENT_ID && env.MICROSOFT_TENANT_ID && env.MICROSOFT_CLIENT_SECRET
    ? {
        clientId: env.MICROSOFT_CLIENT_ID,
        tenantId: env.MICROSOFT_TENANT_ID,
        clientSecret: env.MICROSOFT_CLIENT_SECRET,
      }
    : undefined;

const makeAuth = (pool: Pool) =>
  betterAuth(
    authOptions({
      pool,
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL || undefined,
      microsoft: microsoftConfig(),
    }),
  );

export type Auth = ReturnType<typeof makeAuth>;

/**
 * Runs `use` with a Better Auth instance for this request. Workers can't share
 * sockets between requests, so each request gets its own small pool on the
 * Hyperdrive binding (Hyperdrive does the real pooling). The pool only opens a
 * connection if Better Auth actually queries (a valid cookie cache needs none),
 * and it is closed once the response has gone out.
 */
export const withAuth = async <A>(use: (auth: Auth, pool: Pool) => Promise<A>): Promise<A> => {
  const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString, max: 2 });
  try {
    return await use(makeAuth(pool), pool);
  } finally {
    waitUntil(pool.end().catch(() => undefined));
  }
};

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
  /** Whether this is the production deploy, which leaves out what is only for building RL One. */
  readonly production: boolean;
}

/**
 * The signed-in user for these request headers, with what they may do, or `null`.
 * Without a session cookie there is nothing to check, so it answers without
 * building Better Auth or touching the database (Better Auth would return `null`
 * too). With one, it also reads the user's roles and disabled flag every time
 * (`lookUpAccess`), so a role change or a disable takes effect on the next request
 * rather than when the session cookie cache expires.
 */
export const sessionUserFor = async (headers: Headers): Promise<SessionUser | null> => {
  if (getSessionCookie(headers) === null) return null;
  return withAuth(async (auth, pool) => {
    const session = await auth.api.getSession({ headers });
    if (!session) return null;
    const { id, email, name } = session.user;
    const access = await lookUpAccess(pool, { id, email }, previewRoleFrom(headers));
    return { id, email, name, ...access, production: env.STAGE === "prod" };
  });
};
