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

/** The pool of the request `withAuth` is running for. */
const requestPool = new AsyncLocalStorage<Pool>();

const currentPool = (): Pool => {
  const pool = requestPool.getStore();
  if (!pool) throw new Error("Better Auth reached the database outside withAuth");
  return pool;
};

/**
 * Stands in for a `pg` Pool in the isolate's one Better Auth (`isolateAuth`): every call goes
 * to the pool of the request making it. Better Auth's Kysely driver keeps the pool it is
 * given for good, and a Worker can't use one request's sockets in another.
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

/** The isolate's Better Auth, once one has started (`authFor`). */
let isolateAuth: Auth | undefined;

/**
 * Better Auth for this request. Building it (its OAuth server plugins most of all) takes a
 * couple of milliseconds of CPU, so the isolate keeps one, which sends its database calls to
 * the request's own pool (`poolOfRequest`). It is kept only once it has started: starting
 * writes to the database, and a start left waiting by a request that ended would never
 * finish, so until one has, each request builds its own. Where BETTER_AUTH_URL isn't set
 * (local dev without it), Better Auth takes its address from the first request it sees, so
 * it is built per request there.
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
 * Runs `use` with Better Auth and a small pool of this request's own on the Hyperdrive
 * binding (Hyperdrive does the real pooling): Workers can't share sockets between requests.
 * The pool only opens a connection if something actually queries (a valid cookie cache needs
 * none), and it is closed once the response has gone out.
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
 * The signed-in user for these request headers, with what they may do, or `null`.
 * Without a session cookie there is nothing to check, so it answers without
 * building Better Auth or touching the database (Better Auth would return `null`
 * too). With one, it also reads the user's roles and disabled flag every time
 * (`lookUpStaffAccess`), so a role change or a disable takes effect on the next request
 * rather than when the session cookie cache expires.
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
 * The member of staff a request's OAuth access token (`Authorization: Bearer`) was issued
 * to, with what they may do now (`staffUserFromAccessToken`), or the 401 to answer with.
 * Never reads the admin preview-role cookie. Without a token it answers without building
 * Better Auth or touching the database.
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
