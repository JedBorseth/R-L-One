import { type OAuthOptions, oauthProvider, type Scope } from "@better-auth/oauth-provider";
import { isStaffEmail, STAFF_EMAIL_DOMAIN } from "@rl-one/domain";
import { APIError, type BetterAuthOptions, type BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import type { Pool } from "pg";

export interface MicrosoftConfig {
  readonly clientId: string;
  readonly tenantId: string;
  readonly clientSecret: string;
}

export interface AuthConfig {
  readonly pool: Pool;
  /** Signs session cookies and encrypts stored OAuth tokens. */
  readonly secret: string;
  /** The site's public URL; inferred from the request when unset (local dev). */
  readonly baseURL: string | undefined;
  readonly microsoft: MicrosoftConfig | undefined;
}

/**
 * The MCP endpoint (docs/mcp.md) on the site at `baseURL`: the one resource OAuth access
 * tokens are issued for. Written the way MCP clients send it in `resource` (no trailing
 * slash), since a token's audience must match it exactly.
 */
export const mcpResourceUrl = (baseURL: string): string => `${new URL(baseURL).origin}/mcp`;

/**
 * The OAuth scope a Claude connection needs for MCP tools that change records. Staff choose
 * on the consent page whether to grant it; without it a connection only reads.
 */
export const WRITE_SCOPE = "rlone:write";

/** The scopes the MCP endpoint's OAuth server offers: a refresh token, and making changes. */
export const MCP_SCOPES = ["offline_access", WRITE_SCOPE] as const;

/** Where Claude sends staff back after they approve the connector on claude.ai. */
const CLAUDE_CALLBACKS: ReadonlySet<string> = new Set([
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
]);

/**
 * Redirect URIs an OAuth client may use: Claude's own callback, or a loopback address on
 * the user's own machine (Claude Code and other local MCP clients). Anyone may register a
 * client, so this is what stops a registered client sending a staff member's sign-in
 * anywhere else.
 */
export const isAllowedOAuthRedirect = (uri: string): boolean => {
  if (CLAUDE_CALLBACKS.has(uri)) return true;
  try {
    const url = new URL(uri);
    return (
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")
    );
  } catch {
    return false;
  }
};

/**
 * Refuses a client registration (RFC 7591) with a redirect URI `isAllowedOAuthRedirect`
 * doesn't allow. The OAuth provider only checks redirect URIs when a client asks to authorize
 * (`validateRedirectUri`), which already stops such a client getting a code; refusing it here
 * too tells its developer straight away, and keeps useless clients out of the table.
 */
const allowedRedirectsOnly = (): BetterAuthPlugin => ({
  id: "rl-one-oauth-redirects",
  hooks: {
    before: [
      {
        matcher: (ctx) => ctx.path === "/oauth2/register",
        handler: createAuthMiddleware(async (ctx) => {
          const uris: unknown = (ctx.body as { redirect_uris?: unknown } | undefined)
            ?.redirect_uris;
          const refused = Array.isArray(uris)
            ? uris.filter((uri) => typeof uri !== "string" || !isAllowedOAuthRedirect(uri))
            : [];
          if (refused.length > 0) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_redirect_uri",
              error_description:
                "RL One only sends sign-ins back to Claude or to this computer (http://localhost).",
            });
          }
        }),
      },
    ],
  },
});

/** `clientId` → `client_id`, `requirePKCE` → `require_pkce`. */
const snakeCase = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase();

type SnakeCaseSchema<S> = {
  [Model in keyof S]: {
    modelName: string;
    fields: { [Field in keyof (S[Model] extends { fields: infer F } ? F : never)]: string };
  };
};

/** A plugin's tables as `auth_<model>` with snake_case columns, like Better Auth's own. */
const snakeCaseSchema = <S extends Record<string, { readonly fields: object }>>(
  schema: S,
): SnakeCaseSchema<S> =>
  Object.fromEntries(
    Object.entries(schema).map(([model, { fields }]) => [
      model,
      {
        modelName: `auth_${snakeCase(model)}`,
        fields: Object.fromEntries(Object.keys(fields).map((f) => [f, snakeCase(f)])),
      },
    ]),
  ) as SnakeCaseSchema<S>;

/**
 * Better Auth as an OAuth 2.1 authorization server for the MCP endpoint, so staff can connect
 * RL One to Claude (docs/mcp.md). Claude registers itself (dynamic client registration, PKCE
 * required) and sends the member of staff here to sign in with Microsoft as usual and
 * approve it; it then gets a JWT access token for `/mcp` only, and a refresh token.
 */
const mcpOAuthPlugins = (baseURL: string) => {
  const resource = mcpResourceUrl(baseURL);
  const options: OAuthOptions<Scope[]> = {
    loginPage: "/oauth/sign-in",
    consentPage: "/oauth/consent",
    // Plain OAuth: no OpenID Connect, no ID tokens. `offline_access` gets a refresh token,
    // `WRITE_SCOPE` lets the MCP tools that change records run.
    scopes: [...MCP_SCOPES],
    clientRegistrationDefaultScopes: [...MCP_SCOPES],
    grantTypes: ["authorization_code", "refresh_token"],
    allowDynamicClientRegistration: true,
    // Claude registers without credentials. What a client can do with its registration is
    // limited by `isAllowedOAuthRedirect` and the staff member's consent.
    allowUnauthenticatedClientRegistration: true,
    clientRegistrationDefaultApplicationType: "infer",
    validateRedirectUri: (uri, _registered, matches) => matches && isAllowedOAuthRedirect(uri),
    resources: [{ identifier: resource, name: "RL One" }],
    clientRegistrationDefaultResources: [resource],
    // A Worker may build Better Auth more than once (`authFor` in `auth.ts`); seed the
    // resource once per isolate.
    resourceSeedScope: "process",
  };
  return [
    // Signs access tokens; its `/token` endpoint (a JWT for the session) is turned off.
    jwt({ disableSettingJwtHeader: true, schema: snakeCaseSchema(jwt().schema) }),
    oauthProvider({ ...options, schema: snakeCaseSchema(oauthProvider(options).schema) }),
    allowedRedirectsOnly(),
  ];
};

const disabledAccount = () =>
  new APIError("FORBIDDEN", {
    message: "Your RL One account is disabled. Ask an admin to turn it back on.",
  });

const notStaff = () =>
  new APIError("FORBIDDEN", { message: `Only @${STAFF_EMAIL_DOMAIN} accounts can sign in.` });

/**
 * Better Auth's options. Staff sign in with Microsoft 365 only, locked three ways:
 * the Entra app is single-tenant, `tenantId` makes Better Auth accept tokens from
 * that tenant only, and the user hook refuses any address outside
 * @rlpackaging.ca. There are no passwords and no other providers. A user an admin
 * has disabled can't start a session.
 *
 * Tables are `auth_*` with snake_case columns, created by the `*_auth.sql` and
 * `*_mcp_oauth.sql` migrations in `apps/server/migrations`.
 *
 * With a `baseURL` it is also the OAuth server for the MCP endpoint (`mcpOAuthPlugins`).
 */
export const authOptions = ({
  pool,
  secret,
  baseURL,
  microsoft,
}: AuthConfig): BetterAuthOptions => ({
  database: pool,
  secret,
  baseURL,
  // The JWT plugin's session-token endpoint; RL One uses session cookies and OAuth tokens only.
  disabledPaths: ["/token"],
  socialProviders: microsoft
    ? { microsoft: { ...microsoft, prompt: "select_account", disableProfilePhoto: true } }
    : {},
  account: {
    encryptOAuthTokens: true,
    accountLinking: { enabled: false },
    modelName: "auth_account",
    fields: {
      accountId: "account_id",
      providerId: "provider_id",
      userId: "user_id",
      accessToken: "access_token",
      refreshToken: "refresh_token",
      idToken: "id_token",
      accessTokenExpiresAt: "access_token_expires_at",
      refreshTokenExpiresAt: "refresh_token_expires_at",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  session: {
    // Leavers lose access when IT disables them in Microsoft 365; an open
    // session lasts at most a week, renewed daily while in use.
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    // Saves a database read on every request; a revoked session can live up to 5 minutes.
    cookieCache: { enabled: true, maxAge: 5 * 60 },
    modelName: "auth_session",
    fields: {
      expiresAt: "expires_at",
      createdAt: "created_at",
      updatedAt: "updated_at",
      ipAddress: "ip_address",
      userAgent: "user_agent",
      userId: "user_id",
    },
  },
  user: {
    modelName: "auth_user",
    fields: {
      emailVerified: "email_verified",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  verification: {
    modelName: "auth_verification",
    fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
  },
  databaseHooks: {
    session: {
      create: {
        // An admin disabled them on Setup > Users (staff_disabled): no new sessions.
        before: async (session) => {
          const { rows } = await pool.query("SELECT 1 FROM staff_disabled WHERE user_id = $1", [
            session.userId,
          ]);
          if (rows.length > 0) throw disabledAccount();
          return { data: session };
        },
      },
    },
    user: {
      create: {
        before: async (user) => {
          if (!isStaffEmail(user.email)) throw notStaff();
          return { data: { ...user, email: user.email.trim().toLowerCase() } };
        },
      },
      update: {
        before: async (user) => {
          if (user.email !== undefined && !isStaffEmail(user.email)) throw notStaff();
          return { data: user };
        },
      },
    },
  },
  // Off, as it always was in effect: Better Auth counts in the memory of one Worker isolate
  // (the website keeps one instance per isolate, `auth.ts`), so limits would be uneven, and
  // staff share one office address. Sign-in is Microsoft's, which limits its own attempts.
  rateLimit: { enabled: false },
  advanced: {
    database: {
      generateId: () => crypto.randomUUID(),
      // Better Auth otherwise introspects the database the first time each instance is
      // used, and the website builds one per request, so every request paid for it.
      // `apps/web/test/auth-schema.test.ts` checks the schema in CI instead.
      validateSchema: false,
    },
  },
  plugins: [
    ...(baseURL ? mcpOAuthPlugins(baseURL) : []),
    // Last, so it can set the cookies of every other endpoint.
    tanstackStartCookies(),
  ],
});
