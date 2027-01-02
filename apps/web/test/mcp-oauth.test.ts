import { permissionsFor, type Role } from "@rl-one/domain";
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

const mcpRequest = (token?: string) =>
  new Request(TEST_RESOURCE, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: "{}",
  });

/** Claude's whole sign-in for a made-up member of staff. */
const signIn = (name: string, ...roles: ReadonlyArray<Role>) =>
  issueMcpAccessToken({ pool, email: `zz-mcp-${name}@rlpackaging.ca`, roles });

const resolve = (request: Request, resource = TEST_RESOURCE) =>
  staffUserFromAccessToken(auth, pool, request, { resource, admins: [] });

/** Who a request is from, as the endpoint sees them. */
const userOf = async (request: Request) => {
  const result = await resolve(request);
  if (!result.ok) throw new Error(`refused: ${await result.response.text()}`);
  return result.user;
};

describe("MCP OAuth", () => {
  it("issues a token for /mcp that resolves to the member of staff and their roles", async () => {
    const { accessToken, userId } = await signIn("oauth", "sales");
    const user = await userOf(mcpRequest(accessToken));
    const email = "zz-mcp-oauth@rlpackaging.ca";
    expect(user).toMatchObject({ id: userId, email, roles: ["sales"] });
    expect([...user.permissions].sort()).toEqual([...permissionsFor(["sales"])].sort());
  });

  it("never honours the admin preview-role cookie", async () => {
    const request = mcpRequest((await signIn("admin", "admin")).accessToken);
    request.headers.set("cookie", "rl-one-preview-role=sales");
    const user = await userOf(request);
    expect(user.previewRole).toBeUndefined();
    expect([...user.permissions].sort()).toEqual([...permissionsFor(["admin"])].sort());
  });

  it("gives a pending user (no roles) no permissions", async () => {
    const { accessToken } = await signIn("pending");
    expect(await userOf(mcpRequest(accessToken))).toMatchObject({
      status: "pending",
      permissions: [],
    });
  });

  it("gives somebody from outside the company no permissions: they have no Claude", async () => {
    const { accessToken } = await signIn("designer", "designer");
    expect((await userOf(mcpRequest(accessToken))).permissions).toEqual([]);
  });

  it("answers a request without a token with a 401 pointing at the resource metadata", async () => {
    const result = await resolve(mcpRequest());
    if (result.ok) throw new Error("accepted");
    expect(result.response.status).toBe(401);
    expect(result.response.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${TEST_BASE_URL}/.well-known/oauth-protected-resource/mcp"`,
    );
  });

  it("refuses a token issued for another resource", async () => {
    const { accessToken } = await signIn("oauth", "sales");
    expect((await resolve(mcpRequest(accessToken), "http://zz-other.example/mcp")).ok).toBe(false);
  });

  it("rotates the refresh token on refresh", async () => {
    const { accessToken, refreshToken } = await signIn("oauth", "sales");
    expect(refreshToken).toBeTruthy();
    const claims = decodeClaims(accessToken);
    const refresh = () =>
      tokenRequest(auth, {
        grant_type: "refresh_token",
        refresh_token: refreshToken ?? "",
        client_id: String(claims.client_id ?? claims.azp),
        resource: TEST_RESOURCE,
      });
    const refreshed = await refresh();
    expect(refreshed.status).toBe(200);
    const body = (await refreshed.json()) as TokenResponse;
    expect(body.access_token).not.toBe(accessToken);
    expect(body.refresh_token).toBeTruthy();
    expect(body.refresh_token).not.toBe(refreshToken);
    expect((await resolve(mcpRequest(body.access_token))).ok).toBe(true);

    // The old refresh token is spent.
    expect((await refresh()).status).toBe(400);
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
