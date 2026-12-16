import { permissionsFor } from "@rl-one/domain";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WRITE_SCOPE } from "../src/server/auth-options.ts";
import {
  authorizationServerMetadata,
  protectedResourceMetadata,
  staffUserFromAccessToken,
} from "../src/server/bearer.ts";
import {
  authorize,
  CLAUDE_CALLBACK,
  consent,
  issueMcpAccessToken,
  makeTestAuth,
  pkce,
  registerClient,
  signInStaff,
  TEST_BASE_URL,
  TEST_ISSUER,
  TEST_RESOURCE,
  type TestAuth,
  type TokenResponse,
  testDatabaseUrl,
  tokenRequest,
} from "./support/oauth.ts";

const pool = new pg.Pool({ connectionString: testDatabaseUrl() });
afterAll(() => pool.end());

let auth: TestAuth;
beforeAll(() => {
  auth = makeTestAuth(pool);
});

const config = { resource: TEST_RESOURCE, admins: [], production: false };

const mcpRequest = (token?: string) =>
  new Request(TEST_RESOURCE, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: "{}",
  });

describe("MCP OAuth", () => {
  it("issues a token for /mcp that resolves to the member of staff and their roles", async () => {
    const email = "zz-mcp-oauth@rlpackaging.ca";
    const { accessToken, userId } = await issueMcpAccessToken({
      pool,
      email,
      roles: ["sales"],
    });
    expect(accessToken.split(".")).toHaveLength(3);

    const result = await staffUserFromAccessToken(auth, pool, mcpRequest(accessToken), config);
    if (!result.ok) throw new Error(`refused: ${await result.response.text()}`);
    expect(result.user).toMatchObject({ id: userId, email, roles: ["sales"], production: false });
    expect([...result.user.permissions].sort()).toEqual([...permissionsFor(["sales"])].sort());
    expect(result.user.previewRole).toBeUndefined();
  });

  it("never honours the admin preview-role cookie", async () => {
    const { accessToken } = await issueMcpAccessToken({
      pool,
      email: "zz-mcp-admin@rlpackaging.ca",
      roles: ["admin"],
    });
    const request = mcpRequest(accessToken);
    request.headers.set("cookie", "rl-one-preview-role=sales");
    const result = await staffUserFromAccessToken(auth, pool, request, config);
    if (!result.ok) throw new Error("refused");
    expect(result.user.previewRole).toBeUndefined();
    expect([...result.user.permissions].sort()).toEqual([...permissionsFor(["admin"])].sort());
  });

  it("gives a pending user (no roles) no permissions", async () => {
    const { accessToken } = await issueMcpAccessToken({
      pool,
      email: "zz-mcp-pending@rlpackaging.ca",
      roles: [],
    });
    const result = await staffUserFromAccessToken(auth, pool, mcpRequest(accessToken), config);
    if (!result.ok) throw new Error("refused");
    expect(result.user.status).toBe("pending");
    expect(result.user.permissions).toEqual([]);
  });

  it("answers a request without a token with a 401 pointing at the resource metadata", async () => {
    const result = await staffUserFromAccessToken(auth, pool, mcpRequest(), config);
    if (result.ok) throw new Error("accepted");
    expect(result.response.status).toBe(401);
    const challenge = result.response.headers.get("www-authenticate") ?? "";
    expect(challenge).toBe(
      `Bearer resource_metadata="${TEST_BASE_URL}/.well-known/oauth-protected-resource/mcp"`,
    );
  });

  it("refuses a garbage token with invalid_token", async () => {
    const result = await staffUserFromAccessToken(auth, pool, mcpRequest("zz-not-a-token"), config);
    if (result.ok) throw new Error("accepted");
    expect(result.response.status).toBe(401);
    const challenge = result.response.headers.get("www-authenticate") ?? "";
    expect(challenge).toMatch(/^Bearer error="invalid_token", /);
    expect(challenge).toContain("resource_metadata=");
  });

  it("refuses a token issued for another resource", async () => {
    const { accessToken } = await issueMcpAccessToken({
      pool,
      email: "zz-mcp-oauth@rlpackaging.ca",
      roles: ["sales"],
    });
    const result = await staffUserFromAccessToken(auth, pool, mcpRequest(accessToken), {
      ...config,
      resource: "http://zz-other.example/mcp",
    });
    expect(result.ok).toBe(false);
  });

  it("rotates the refresh token on refresh", async () => {
    const { accessToken, refreshToken } = await issueMcpAccessToken({
      pool,
      email: "zz-mcp-oauth@rlpackaging.ca",
      roles: ["sales"],
    });
    expect(refreshToken).toBeTruthy();
    const { client_id } = decodeClaims(accessToken);
    const refreshed = await tokenRequest(auth, {
      grant_type: "refresh_token",
      refresh_token: refreshToken ?? "",
      client_id: String(client_id ?? (decodeClaims(accessToken).azp as string)),
      resource: TEST_RESOURCE,
    });
    expect(refreshed.status).toBe(200);
    const body = (await refreshed.json()) as TokenResponse;
    expect(body.access_token).not.toBe(accessToken);
    expect(body.refresh_token).toBeTruthy();
    expect(body.refresh_token).not.toBe(refreshToken);
    const result = await staffUserFromAccessToken(
      auth,
      pool,
      mcpRequest(body.access_token),
      config,
    );
    expect(result.ok).toBe(true);

    // The old refresh token is spent.
    const replayed = await tokenRequest(auth, {
      grant_type: "refresh_token",
      refresh_token: refreshToken ?? "",
      client_id: String(client_id ?? decodeClaims(accessToken).azp),
      resource: TEST_RESOURCE,
    });
    expect(replayed.status).toBe(400);
  });

  it("won't register a client that redirects anywhere but Claude or a loopback address", async () => {
    const refused = await registerClient(auth, "https://zz-evil.example/cb");
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: "invalid_redirect_uri" });

    const loopback = await registerClient(auth, "http://127.0.0.1:33418/callback");
    expect(loopback.status).toBe(201);
  });

  it("never sends a code anywhere but the client's registered callback", async () => {
    const registered = await registerClient(auth);
    const { client_id: clientId } = (await registered.json()) as { client_id: string };
    const { cookie } = await signInStaff(auth, pool, "zz-mcp-oauth@rlpackaging.ca", ["sales"]);
    const { challenge } = await pkce();
    const authorized = await authorize(auth, {
      clientId,
      cookie,
      challenge,
      redirectUri: "https://zz-evil.example/cb",
    });
    const location = authorized.headers.get("location") ?? "";
    expect(location).not.toMatch(/^https:\/\/zz-evil\.example/);
    expect(location).not.toContain("code=");
  });

  it("sends a signed-in member of staff to the consent page", async () => {
    const registered = await registerClient(auth);
    const { client_id: clientId } = (await registered.json()) as { client_id: string };
    const { cookie } = await signInStaff(auth, pool, "zz-mcp-oauth@rlpackaging.ca", ["sales"]);
    const { challenge } = await pkce();
    const authorized = await authorize(auth, { clientId, cookie, challenge });
    expect(authorized.status).toBe(302);
    const location = new URL(authorized.headers.get("location") ?? "", TEST_BASE_URL);
    expect(location.pathname).toBe("/oauth/consent");
    expect(location.searchParams.get("client_id")).toBe(clientId);
    const redirect = await consent(auth, { cookie, consentUrl: location.toString() });
    expect(redirect.startsWith(`${CLAUDE_CALLBACK}?`)).toBe(true);
  });

  it("sends a member of staff who isn't signed in to the sign-in page", async () => {
    const registered = await registerClient(auth);
    const { client_id: clientId } = (await registered.json()) as { client_id: string };
    const { challenge } = await pkce();
    const authorized = await authorize(auth, { clientId, cookie: "", challenge });
    expect(authorized.status).toBe(302);
    expect(new URL(authorized.headers.get("location") ?? "", TEST_BASE_URL).pathname).toBe(
      "/oauth/sign-in",
    );
  });
});

describe("discovery", () => {
  it("publishes the protected-resource metadata", async () => {
    expect(await protectedResourceMetadata(auth, TEST_RESOURCE)).toEqual({
      resource: TEST_RESOURCE,
      authorization_servers: [TEST_ISSUER],
      scopes_supported: ["offline_access", WRITE_SCOPE],
      bearer_methods_supported: ["header"],
      resource_name: "RL One",
    });
  });

  it.each([
    "/.well-known/oauth-authorization-server/api/auth",
    "/api/auth/.well-known/oauth-authorization-server",
  ])("Better Auth answers authorization-server metadata at %s", async (path) => {
    const response = await auth.handler(new Request(new URL(path, TEST_BASE_URL)));
    expect(response.status).toBe(200);
    expectAuthServerMetadata(await response.json());
  });

  it("builds the same metadata for the website's own discovery routes", async () => {
    const response = await authorizationServerMetadata(
      auth,
      new Request(`${TEST_BASE_URL}/.well-known/oauth-authorization-server`),
    );
    expect(response.status).toBe(200);
    expectAuthServerMetadata(await response.json());
  });
});

const expectAuthServerMetadata = (metadata: unknown) =>
  expect(metadata).toMatchObject({
    issuer: TEST_ISSUER,
    authorization_endpoint: `${TEST_ISSUER}/oauth2/authorize`,
    token_endpoint: `${TEST_ISSUER}/oauth2/token`,
    registration_endpoint: `${TEST_ISSUER}/oauth2/register`,
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: expect.arrayContaining(["none"]),
    grant_types_supported: expect.arrayContaining(["authorization_code", "refresh_token"]),
    scopes_supported: ["offline_access", WRITE_SCOPE],
  });

const decodeClaims = (jwt: string): Record<string, unknown> =>
  JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString());
