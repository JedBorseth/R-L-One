import { expect, test as setup } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";

/** Signs in once as the test user; the other tests reuse the saved cookies. */
setup("sign in as staff", async ({ request }) => {
  await signIn(request);
  await request.storageState({ path: STAFF_STATE });
  await expect(request.get("/api/auth/get-session")).resolves.toBeOK();
});
