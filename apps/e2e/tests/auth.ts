import { type APIRequestContext, expect } from "@playwright/test";

/** Where the setup project saves the signed-in cookies. */
export const STAFF_STATE = ".auth/staff.json";

/** The made-up staff user the tests sign in as. */
export const TEST_EMAIL = "zz-e2e@rlpackaging.ca";

/**
 * Signs in through the test-only route (`/api/test/sign-in`). `alchemy dev`
 * allows it outright; staging needs TEST_SIGN_IN_SECRET; production has no such
 * route.
 */
export async function signIn(request: APIRequestContext, email = TEST_EMAIL) {
  const secret = process.env.TEST_SIGN_IN_SECRET;
  const response = await request.post("/api/test/sign-in", {
    data: { email },
    headers: secret ? { "x-test-sign-in-secret": secret } : {},
  });
  expect(response.status(), await response.text()).toBe(200);
  return response;
}
