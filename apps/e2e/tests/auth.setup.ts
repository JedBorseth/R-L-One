import { expect, test as setup } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";

/** Signs in once as the test user; the other tests reuse the saved cookies. */
setup("sign in as staff", async ({ request, browser }) => {
  await signIn(request);
  await request.storageState({ path: STAFF_STATE });
  await expect(request.get("/api/auth/get-session")).resolves.toBeOK();

  // Warm up the website before any test starts. A fresh `alchemy dev` compiles the app's
  // modules (the shell, the routes, every domain schema) on the first page load: in CI that
  // has taken more than 15 seconds, so the first test each worker ran timed out waiting for
  // its page's heading and passed only on retry. Paying for that once here, with a wait sized
  // for it, leaves the tests a compiled app. A deployed website loads quickly anyway.
  setup.setTimeout(180_000);
  const context = await browser.newContext({ storageState: STAFF_STATE });
  const page = await context.newPage();
  await page.goto("/");
  // The server's HTML already says "Dashboard"; the greeting shows once the app's modules have
  // loaded in the browser and React has taken over the page.
  await expect(page.getByRole("heading", { level: 1 }).first()).toHaveText(
    /^Good (morning|afternoon|evening)/,
    { timeout: 150_000 },
  );
  await context.close();
});
