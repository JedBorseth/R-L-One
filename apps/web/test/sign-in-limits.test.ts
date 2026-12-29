import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CLAUDE_CONNECTION_MAX_DAYS,
  SESSION_IDLE_DAYS,
  SESSION_MAX_DAYS,
} from "../src/server/auth-options.ts";
import {
  issueMcpAccessToken,
  makeTestAuth,
  signInStaff,
  TEST_BASE_URL,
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

const zzEmail = () => `zz-limits-${crypto.randomUUID().slice(0, 8)}@rlpackaging.ca`;

describe("a session", () => {
  /** A session signed in `age` days ago with `left` days to go, used once: its days left after. */
  const useSession = async (age: number, left: number, through: "api" | "handler" = "api") => {
    const { userId, cookie } = await signInStaff(auth, pool, zzEmail(), ["sales"]);
    await pool.query(
      `UPDATE auth_session SET created_at = now() - make_interval(secs => $2::float8 * 86400),
         expires_at = now() + make_interval(secs => $3::float8 * 86400) WHERE user_id = $1`,
      [userId, age, left],
    );
    const headers = new Headers({ cookie });
    const session =
      through === "api"
        ? await auth.api.getSession({ headers })
        : await (
            await auth.handler(new Request(`${TEST_BASE_URL}/api/auth/get-session`, { headers }))
          ).json();
    const { rows } = await pool.query<{ days: number }>(
      `SELECT (extract(epoch FROM expires_at - now()) / 86400)::float8 AS days
       FROM auth_session WHERE user_id = $1`,
      [userId],
    );
    return { signedIn: session !== null, left: rows[0]?.days };
  };

  it.each(["api", "handler"] as const)("is renewed while in use (%s)", async (through) => {
    const used = await useSession(5, 2, through);
    expect(used.signedIn).toBe(true);
    expect(used.left).toBeCloseTo(SESSION_IDLE_DAYS, 1);
  });

  it.each(["api", "handler"] as const)("is renewed no further than its limit (%s)", async (via) => {
    const used = await useSession(SESSION_MAX_DAYS - 3, 1, via);
    expect(used.signedIn).toBe(true);
    expect(used.left).toBeCloseTo(3, 1);
  });

  it("keeps the end it had when it is already past its limit", async () => {
    const used = await useSession(SESSION_MAX_DAYS + 10, 2);
    expect(used.signedIn).toBe(true);
    expect(used.left).toBeCloseTo(2, 1);
  });

  it("ends", async () => {
    expect((await useSession(SESSION_MAX_DAYS + 0.1, -0.1)).signedIn).toBe(false);
  });
});

describe("signing in", () => {
  const post = async (path: string, body: object) => {
    const microsoft = { clientId: "zz-client", tenantId: "zz-tenant", clientSecret: "zz-secret" };
    const { cookie } = await signInStaff(auth, pool, zzEmail(), ["sales"]);
    return makeTestAuth(pool, microsoft).handler(
      new Request(`${TEST_BASE_URL}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: TEST_BASE_URL, cookie },
        body: JSON.stringify(body),
      }),
    );
  };

  it("goes through Microsoft's page", async () => {
    const response = await post("/sign-in/social", { provider: "microsoft" });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { url: string }).url).toMatch(
      /^https:\/\/login\.microsoftonline\.com\/zz-tenant\//,
    );
  });

  it.each([
    ["/sign-in/social", { provider: "microsoft", idToken: { token: "zz" } }],
    ["/refresh-token", { providerId: "microsoft" }],
    ["/get-access-token", { providerId: "microsoft" }],
  ])("has no other way in at %s", async (path, body) => {
    expect((await post(path, body)).status).toBe(404);
  });
});

describe("a Claude connection", () => {
  const connect = async () => {
    const { accessToken, refreshToken, userId } = await issueMcpAccessToken({
      pool,
      email: zzEmail(),
      roles: ["sales"],
    });
    const claims = JSON.parse(
      Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString(),
    ) as { azp?: string; client_id?: string };
    return { userId, refreshToken: refreshToken ?? "", clientId: claims.client_id ?? claims.azp };
  };
  const refresh = (clientId: string | undefined, token: string) =>
    tokenRequest(auth, {
      grant_type: "refresh_token",
      refresh_token: token,
      client_id: String(clientId),
      resource: TEST_RESOURCE,
    });
  const signedInAgo = (userId: string, days: number) =>
    pool.query(
      `UPDATE auth_oauth_refresh_token
       SET auth_time = auth_time - make_interval(days => $2) WHERE user_id = $1`,
      [userId, days],
    );

  it("carries on for as long as the limit, however often it is refreshed", async () => {
    const { userId, clientId, refreshToken } = await connect();
    await signedInAgo(userId, CLAUDE_CONNECTION_MAX_DAYS - 1);
    const refreshed = await refresh(clientId, refreshToken);
    expect(refreshed.status).toBe(200);
    const { refresh_token: next } = (await refreshed.json()) as TokenResponse;

    // The refreshed token still counts from the same sign-in.
    await signedInAgo(userId, 1);
    const refused = await refresh(clientId, next ?? "");
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: "invalid_grant" });
  });

  it("ends for someone who is disabled, and stays ended", async () => {
    const { userId, clientId, refreshToken } = await connect();
    const other = await connect();
    await pool.query("INSERT INTO staff_disabled (user_id) VALUES ($1)", [userId]);
    expect((await refresh(clientId, refreshToken)).status).toBe(400);
    await pool.query("DELETE FROM staff_disabled WHERE user_id = $1", [userId]);
    expect((await refresh(clientId, refreshToken)).status).toBe(400);

    expect((await refresh(other.clientId, other.refreshToken)).status).toBe(200);
  });
});
