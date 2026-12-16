import { createHash, randomBytes } from "node:crypto";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** Staging leaves the Connect Claude page out (apps/web/src/server/connect-claude.ts). */
const onStaging = /staging/.test(process.env.BASE_URL ?? "");

test("Connect Claude shows the connector URL and how to add it", async ({ page }) => {
  await page.goto("/connect-claude");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Connect Claude");
  const connectorUrl = page.getByRole("textbox", { name: "Connector URL", exact: true });
  if (onStaging) {
    await expect(page.getByText("Only on production")).toBeVisible();
    await expect(connectorUrl).toHaveCount(0);
    return;
  }
  const url = await connectorUrl.inputValue();
  expect(new URL(url).pathname).toBe("/mcp");
  await expect(page.getByRole("heading", { name: "Claude for Team or Enterprise" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Claude Code" })).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Command to add RL One to Claude Code", exact: true }),
  ).toHaveValue(`claude mcp add --transport http rl-one ${url}`);
  await expect(page.getByText("Claude asks you before each change")).toBeVisible();
  // Any member of staff can connect: it's in the sidebar.
  await expect(
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Connect Claude" }),
  ).toBeVisible();
});

test("the consent page explains a missing or forged request", async ({ page }) => {
  await page.goto("/oauth/consent");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Can't connect");
  await expect(page.getByText("isn't a valid request to connect")).toBeVisible();

  await page.goto("/oauth/consent?client_id=ZZ-forged&exp=4102444800&sig=forged");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Can't connect");
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
});

test("OAuth sign-in hands over to the sign-in page, which returns to the request", async ({
  page,
}) => {
  const query =
    "response_type=code&client_id=ZZ-client&prompt=login+consent&exp=1&ba_iat=1&ba_param=client_id&ba_param=prompt&sig=x";
  const handover = await page.request.get(`/oauth/sign-in?${query}`, { maxRedirects: 0 });
  expect(handover.status()).toBe(302);
  const location = new URL(handover.headers().location ?? "", "http://x");
  expect(location.pathname).toBe("/sign-in");
  const back = location.searchParams.get("redirect") ?? "";
  expect(back).toBe(
    "/api/auth/oauth2/authorize?response_type=code&client_id=ZZ-client&prompt=consent",
  );

  // Signed in already, the sign-in page goes straight back to Better Auth.
  const signIn = await page.request.get(`/sign-in?redirect=${encodeURIComponent(back)}`, {
    maxRedirects: 0,
  });
  expect(signIn.status()).toBeGreaterThanOrEqual(300);
  expect(signIn.status()).toBeLessThan(400);
  expect(signIn.headers().location).toContain("/api/auth/oauth2/authorize?");
});

/** Where the made-up client says to send people back: a loopback address, as Claude Code does. */
const CALLBACK = "http://localhost:51999/callback";

test("a member of staff signs in and allows an app to read only, which gets a code", async ({
  browser,
  baseURL: site = "",
}) => {
  test.skip(onStaging, "Staging has no dev sign-in button.");
  // Register the app the way Claude does: no credentials, no cookies.
  const anonymous = await playwrightRequest.newContext({
    baseURL: site,
    storageState: { cookies: [], origins: [] },
  });
  const registered = await anonymous.post("/api/auth/oauth2/register", {
    data: {
      client_name: "ZZ Claude",
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  });
  expect(registered.status(), await registered.text()).toBeLessThan(300);
  const { client_id: clientId } = (await registered.json()) as { client_id: string };
  await anonymous.dispose();

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorize = `/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: "S256",
    // As Claude asks: a refresh token, and making changes.
    scope: "offline_access rlone:write",
    state: "zz-state",
    resource: new URL("/mcp", site).href.replace(/\/$/, ""),
  })}`;

  // Signed out, as when Claude first opens the browser.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await context.route(`${CALLBACK}**`, (route) =>
    route.fulfill({ contentType: "text/plain", body: "ZZ callback" }),
  );
  await page.goto(authorize);
  await expect(page).toHaveURL(/\/sign-in\?redirect=/);
  // The sign-in page is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    if (new URL(page.url()).pathname === "/sign-in") {
      await page.getByRole("button", { name: /Dev sign-in/ }).click({ timeout: 1000 });
    }
    await expect(page).toHaveURL(/\/oauth\/consent\?/, { timeout: 5000 });
  }).toPass();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Connect to RL One?");
  await expect(page.getByText("An app calling itself “ZZ Claude”")).toBeVisible();
  await expect(page.getByText("localhost:51999")).toBeVisible();
  // Changes are offered, ticked; the person declines them.
  const changes = page.getByRole("checkbox", { name: /Let it make changes as you/ });
  await expect(changes).toBeChecked();
  await changes.click();
  await expect(changes).not.toBeChecked();
  await page.getByRole("button", { name: "Allow" }).click();

  await expect(page).toHaveURL(/^http:\/\/localhost:51999\/callback\?/);
  const returned = new URL(page.url());
  const code = returned.searchParams.get("code");
  expect(code).toBeTruthy();
  expect(returned.searchParams.get("state")).toBe("zz-state");
  await context.close();

  // The token it gets may only read.
  const client = await playwrightRequest.newContext({
    baseURL: site,
    storageState: { cookies: [], origins: [] },
  });
  const token = await client.post("/api/auth/oauth2/token", {
    form: {
      grant_type: "authorization_code",
      code: code ?? "",
      redirect_uri: CALLBACK,
      client_id: clientId,
      code_verifier: verifier,
      resource: new URL("/mcp", site).href.replace(/\/$/, ""),
    },
  });
  expect(token.status(), await token.text()).toBe(200);
  expect(((await token.json()) as { scope?: string }).scope).toBe("offline_access");
  await client.dispose();
});
