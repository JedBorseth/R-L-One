import { STAFF_STATE, signIn, TEST_EMAIL } from "./auth.ts";
import { expect, SIGNED_OUT, test } from "./fixtures.ts";

test.use({ storageState: SIGNED_OUT });

test.describe("signed out", () => {
  test("sends staff pages to the sign-in page and back", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/sign-in\?redirect=%2F/);
    await expect(page.getByText("Sign in to RL One")).toBeVisible();
  });

  test("refuses staff RPCs", async ({ request }) => {
    // An RPC call without a session cookie, even claiming a user in the header the proxy owns.
    const response = await request.post("/rpc", {
      headers: {
        "content-type": "application/json",
        "x-rl-one-user": JSON.stringify({ id: "x", email: "x@rlpackaging.ca", name: "x" }),
      },
      data: { _tag: "Request", id: "1", tag: "listCustomers", payload: {}, headers: [] },
    });
    const body = await response.text();
    expect(body).toContain('"_tag":"Unauthorized"');
    expect(body).not.toContain("x@rlpackaging.ca");
  });

  test("the test sign-in refuses non-staff emails", async ({ request }) => {
    const secret = process.env.TEST_SIGN_IN_SECRET;
    const response = await request.post("/api/test/sign-in", {
      data: { email: "zz-outsider@example.com" },
      headers: secret ? { "x-test-sign-in-secret": secret } : {},
    });
    expect(response.status()).toBe(403);
  });
});

test("shows who is signed in", async ({ page }) => {
  // Its own session: this test is outside the block that uses the shared one.
  await signIn(page.request);
  await page.goto("/customers");
  // The customer list renders in the browser only: once it shows, React has hydrated.
  await expect(
    page.getByRole("table").or(page.getByText("No customers yet")).first(),
  ).toBeVisible();

  // Who is signed in lives in the sidebar's user menu.
  await expect(page.getByTestId("signed-in-as")).toHaveText(TEST_EMAIL);
});

test("redirects to sign-in when a cached session expires on an RPC", async ({ page }) => {
  await signIn(page.request);
  await page.goto("/customers");
  await expect(
    page.getByRole("table").or(page.getByText("No customers yet")).first(),
  ).toBeVisible();

  // Drop session cookies in the background without clicking Sign out, then navigate client-side.
  await page.context().clearCookies();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Suppliers" })
    .click();
  await expect(page).toHaveURL(/\/sign-in\?redirect=%2Fsuppliers/);
});

test.describe("signed in", () => {
  test.use({ storageState: STAFF_STATE });

  test("the sign-in page sends a signed-in user on", async ({ page }) => {
    await page.goto("/sign-in?redirect=%2F");
    await expect(page).toHaveURL(/\/$/);
  });
});
