import { type APIRequestContext, type Browser, expect, type Page } from "@playwright/test";

/** Where the setup project saves the signed-in cookies. */
export const STAFF_STATE = ".auth/staff.json";

/** A role name from packages/domain/src/Permissions.ts (`ROLES`). */
export type Role =
  | "admin"
  | "manager"
  | "sales"
  | "orderdesk"
  | "estimating"
  | "production"
  | "shopfloor"
  | "purchasing"
  | "warehouse"
  | "accounts"
  | "readonly"
  | "driver"
  | "designer";

/** The made-up staff user the tests sign in as. An admin. */
export const TEST_EMAIL = "zz-e2e@rlpackaging.ca";

/**
 * Signs in through the test-only route (`/api/test/sign-in`). `alchemy dev`
 * allows it outright; staging needs TEST_SIGN_IN_SECRET; production has no such
 * route. The user is given exactly `roles` (an admin by default).
 */
export async function signIn(
  request: APIRequestContext,
  email = TEST_EMAIL,
  roles: ReadonlyArray<Role> = ["admin"],
) {
  const secret = process.env.TEST_SIGN_IN_SECRET;
  const response = await request.post("/api/test/sign-in", {
    data: { email, roles },
    headers: secret ? { "x-test-sign-in-secret": secret } : {},
  });
  expect(response.status(), await response.text()).toBe(200);
  return response;
}

/**
 * The made-up user for a set of roles: one per set, so tests running in parallel never
 * change the roles of a user another test is signed in as.
 */
export const emailForRoles = (roles: ReadonlyArray<Role>) =>
  `zz-e2e-${roles.length === 0 ? "pending" : [...roles].sort().join("-")}@rlpackaging.ca`;

/**
 * A fresh browser page signed in as a user holding exactly `roles`. Close its context
 * when done (`page.context().close()`).
 *
 * ```ts
 * const page = await pageAs(browser, ["shopfloor"]);
 * ```
 */
export async function pageAs(browser: Browser, roles: ReadonlyArray<Role>): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signIn(page.request, emailForRoles(roles), roles);
  return page;
}
