import * as NodePath from "node:path";
import type { Role } from "@rl-one/domain";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import type pg from "pg";
import { devDatabaseUrl } from "../../../../infra/dev-database.ts";
import {
  authOptions,
  type MicrosoftConfig,
  mcpResourceUrl,
} from "../../src/server/auth-options.ts";

/*
 * Drives RL One's OAuth server (Better Auth's OAuth provider, `authOptions` with a `baseURL`)
 * the way Claude does, entirely in process: register a client, sign a made-up member of
 * staff in, authorize with PKCE, consent, and swap the code for tokens.
 */

/** DATABASE_URL: CI's database, or locally the one made for this run, as the other tests use. */
export const testDatabaseUrl = (): string =>
  process.env.DATABASE_URL ?? devDatabaseUrl(NodePath.resolve(import.meta.dirname, "../../../.."));

export const TEST_BASE_URL = "http://localhost";
export const TEST_ISSUER = `${TEST_BASE_URL}/api/auth`;
export const TEST_RESOURCE = mcpResourceUrl(TEST_BASE_URL);
export const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

/** Better Auth as the website builds it, plus `testUtils` to sign users in without Microsoft. */
export const makeTestAuth = (pool: pg.Pool, microsoft?: MicrosoftConfig) => {
  const options = authOptions({
    pool,
    secret: "test-secret-test-secret-test-secret",
    baseURL: TEST_BASE_URL,
    microsoft,
  });
  return betterAuth({
    ...options,
    // The TanStack Start cookie plugin only works inside a Start request; the tests read
    // cookies from the responses instead.
    plugins: [
      ...(options.plugins ?? []).filter((p) => p.id !== "tanstack-start-cookies"),
      testUtils(),
    ],
  });
};

export type TestAuth = ReturnType<typeof makeTestAuth>;

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

/** A PKCE verifier and its S256 challenge. */
export const pkce = async () => {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
  );
  return { verifier, challenge };
};

const call = (auth: TestAuth, path: string, init?: RequestInit) =>
  auth.handler(
    new Request(new URL(path, TEST_BASE_URL), {
      ...init,
      headers: { origin: TEST_BASE_URL, ...init?.headers },
    }),
  );

/** Registers a public client, as Claude does on first connect (RFC 7591). */
export const registerClient = async (
  auth: TestAuth,
  redirectUri = CLAUDE_CALLBACK,
): Promise<Response> =>
  call(auth, "/api/auth/oauth2/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "ZZ Claude",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });

/**
 * A made-up member of staff (`zz-…@rlpackaging.ca`) holding exactly `roles`, signed in:
 * their id and the `cookie` header for their session.
 */
export const signInStaff = async (
  auth: TestAuth,
  pool: pg.Pool,
  email: string,
  roles: ReadonlyArray<Role>,
): Promise<{ userId: string; cookie: string }> => {
  const ctx = await auth.$context;
  const existing = await ctx.internalAdapter.findUserByEmail(email);
  const user =
    existing?.user ??
    (await ctx.test.saveUser(
      ctx.test.createUser({ email, name: email.split("@")[0] ?? email, emailVerified: true }),
    ));
  await pool.query("DELETE FROM staff_disabled WHERE user_id = $1", [user.id]);
  await pool.query("DELETE FROM staff_roles WHERE user_id = $1", [user.id]);
  await pool.query(
    "INSERT INTO staff_roles (user_id, role) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING",
    [user.id, roles],
  );
  const { headers } = await ctx.test.login({ userId: user.id });
  return { userId: user.id, cookie: headers.get("cookie") ?? "" };
};

/** `GET /oauth2/authorize` for `clientId` with PKCE, for the MCP resource. */
export const authorize = (
  auth: TestAuth,
  {
    clientId,
    cookie,
    challenge,
    redirectUri = CLAUDE_CALLBACK,
    scope = "offline_access",
  }: {
    readonly clientId: string;
    readonly cookie: string;
    readonly challenge: string;
    readonly redirectUri?: string;
    readonly scope?: string;
  },
): Promise<Response> => {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope,
    state: "zz-state",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: TEST_RESOURCE,
  });
  return call(auth, `/api/auth/oauth2/authorize?${query}`, { headers: { cookie } });
};

/**
 * Approves the request the consent page was sent with; answers with the redirect URL.
 * `scope` grants less than was asked for, as the page does when changes are declined.
 */
export const consent = async (
  auth: TestAuth,
  {
    cookie,
    consentUrl,
    scope,
  }: { readonly cookie: string; readonly consentUrl: string; readonly scope?: string },
): Promise<string> => {
  const response = await call(auth, "/api/auth/oauth2/consent", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({
      accept: true,
      oauth_query: new URL(consentUrl, TEST_BASE_URL).search.slice(1),
      ...(scope === undefined ? {} : { scope }),
    }),
  });
  if (!response.ok) throw new Error(`consent: ${response.status} ${await response.text()}`);
  const body = (await response.json()) as { url?: string; uri?: string };
  const url = body.url ?? body.uri;
  if (!url) throw new Error(`consent: no redirect in ${JSON.stringify(body)}`);
  return url;
};

export interface TokenResponse {
  readonly access_token: string;
  readonly refresh_token?: string;
  readonly token_type: string;
  readonly expires_in: number;
  readonly scope?: string;
}

/** `POST /oauth2/token` with a form body, as a public client sends it. */
export const tokenRequest = (auth: TestAuth, form: Record<string, string>): Promise<Response> =>
  call(auth, "/api/auth/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });

/**
 * Runs Claude's whole connector sign-in for a made-up member of staff holding `roles`, and
 * answers with an access token for the MCP endpoint. The email must be `zz-…@rlpackaging.ca`.
 * `scope` is what Claude asks for, `grant` what the person allows (all of it by default).
 */
export const issueMcpAccessToken = async ({
  pool,
  email,
  roles,
  scope,
  grant,
}: {
  readonly pool: pg.Pool;
  readonly email: string;
  readonly roles: ReadonlyArray<Role>;
  readonly scope?: string;
  readonly grant?: string;
}): Promise<{
  accessToken: string;
  refreshToken: string | undefined;
  userId: string;
  scope: string | undefined;
}> => {
  const auth = makeTestAuth(pool);
  const registered = await registerClient(auth);
  if (!registered.ok) throw new Error(`register: ${registered.status} ${await registered.text()}`);
  const { client_id: clientId } = (await registered.json()) as { client_id: string };
  const { userId, cookie } = await signInStaff(auth, pool, email, roles);
  const { verifier, challenge } = await pkce();
  const authorized = await authorize(auth, {
    clientId,
    cookie,
    challenge,
    ...(scope === undefined ? {} : { scope }),
  });
  const consentUrl = authorized.headers.get("location");
  if (!consentUrl) throw new Error(`authorize: ${authorized.status} ${await authorized.text()}`);
  const redirect = await consent(auth, {
    cookie,
    consentUrl,
    ...(grant === undefined ? {} : { scope: grant }),
  });
  const code = new URL(redirect).searchParams.get("code");
  if (!code) throw new Error(`consent: no code in ${redirect}`);
  const tokens = await tokenRequest(auth, {
    grant_type: "authorization_code",
    code,
    redirect_uri: CLAUDE_CALLBACK,
    client_id: clientId,
    code_verifier: verifier,
    resource: TEST_RESOURCE,
  });
  if (!tokens.ok) throw new Error(`token: ${tokens.status} ${await tokens.text()}`);
  const body = (await tokens.json()) as TokenResponse;
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    userId,
    scope: body.scope,
  };
};
