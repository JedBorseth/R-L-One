import { env, waitUntil } from "cloudflare:workers";
import { AsyncLocalStorage } from "node:async_hooks";
import { betterAuth } from "better-auth";
import { getSessionCookie } from "better-auth/cookies";
import { Pool } from "pg";
import { configuredAdmins } from "./access.ts";
import { authOptions, type MicrosoftConfig, mcpResourceUrl } from "./auth-options.ts";
import {
  type BearerAuth,
  bearerChallenge,
  hasAccessToken,
  staffUserFromAccessToken,
} from "./bearer.ts";
import { lookUpStaffAccess, previewRoleFrom, type SessionUser } from "./staff-access.ts";

export type { BearerAuth } from "./bearer.ts";
export { type SessionUser, staffUserHeaderValue } from "./staff-access.ts";

/**
 * Undefined until all three Entra values are set (local dev without a `.env`): the sign-in page
 * then says it isn't configured.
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

const requestPool = new AsyncLocalStorage<Pool>();

const currentPool = (): Pool => {
  const pool = requestPool.getStore();
  if (!pool) throw new Error("Better Auth reached the database outside withAuth");
  return pool;
};

/**
 * Stands in for a `pg` Pool in the isolate's one Better Auth, which keeps the pool it is given for
 * good: every call goes to the pool of the request making it, as a Worker can't use one request's
 * sockets in another.
 */
const poolOfRequest = {
  connect: () => currentPool().connect(),
  query: (...args: Parameters<Pool["query"]>) =>
    (currentPool().query as (...a: Parameters<Pool["query"]>) => unknown)(...args),
  // Each request's own pool is ended by `withAuth`.
  end: () => Promise.resolve(),
  get options() {
    return currentPool().options;
  },
  get Client() {
    return (currentPool() as unknown as { readonly Client: unknown }).Client;
  },
} as unknown as Pool;

let isolateAuth: Auth | undefined;

/**
 * Better Auth for this request. Building it takes a couple of milliseconds of CPU, so the isolate
 * keeps one, but only once it has started: starting writes to the database, and a start left
 * waiting by a request that ended would never finish. Without BETTER_AUTH_URL (local dev) Better
 * Auth takes its address from the first request it sees, so it is built each time.
 */
const authFor = (pool: Pool): Auth => {
  if (!env.BETTER_AUTH_URL) return makeAuth(pool);
  if (isolateAuth) return isolateAuth;
  const auth = makeAuth(poolOfRequest);
  auth.$context.then(
    () => {
      isolateAuth ??= auth;
    },
    () => undefined,
  );
  return auth;
};

/**
 * Runs `use` with Better Auth and a small pool of this request's own: Workers can't share sockets
 * between requests, and Hyperdrive does the real pooling. The pool connects only if something
 * queries, and is closed once the response has gone out.
 */
export const withAuth = async <A>(use: (auth: Auth, pool: Pool) => Promise<A>): Promise<A> => {
  const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString, max: 2 });
  try {
    return await requestPool.run(pool, () => use(authFor(pool), pool));
  } finally {
    waitUntil(pool.end().catch(() => undefined));
  }
};

/**
 * The signed-in user for these headers, with what they may do, or `null`. Without a session cookie
 * it answers without building Better Auth or touching the database. With one, it reads the user's
 * roles and disabled flag every time, so a change takes effect on the next request rather than when
 * the session cookie cache expires.
 */
export const sessionUserFor = async (headers: Headers): Promise<SessionUser | null> => {
  if (getSessionCookie(headers) === null) return null;
  return withAuth(async (auth, pool) => {
    const session = await auth.api.getSession({ headers });
    if (!session) return null;
    const { id, email, name } = session.user;
    const access = await lookUpStaffAccess(
      pool,
      { id, email },
      { previewRole: previewRoleFrom(headers), admins: configuredAdmins() },
    );
    return { id, email, name, ...access };
  });
};

/**
 * The MCP endpoint's resource URL (`mcpResourceUrl`): this deploy's, or, where
 * BETTER_AUTH_URL isn't set and OAuth is off, the request's own.
 */
export const mcpResource = (request: Request): string =>
  mcpResourceUrl(env.BETTER_AUTH_URL || request.url);

/**
 * The member of staff a request's OAuth access token was issued to, with what they may do now
 * (`staffUserFromAccessToken`), or the 401 to answer with. Without a token it answers without
 * building Better Auth or touching the database.
 */
export const staffUserForBearer = async (request: Request): Promise<BearerAuth> => {
  const resource = mcpResource(request);
  if (!env.BETTER_AUTH_URL || !hasAccessToken(request)) {
    return { ok: false, response: bearerChallenge(resource) };
  }
  return withAuth((auth, pool) =>
    staffUserFromAccessToken(auth, pool, request, {
      resource,
      admins: configuredAdmins(),
    }),
  );
};
