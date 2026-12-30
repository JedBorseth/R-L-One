import { expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE, signIn } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Someone outside the company who draws CADs and dies (docs/auth.md, "People outside the
 * company"): an admin adds their own address, which can hold the Outside designer role and no
 * other, and they see items, dies and plates and nothing else. Made-up ZZ data only.
 */

test("an outside address signs in only once an admin adds it, with an outside role", async ({
  page,
  browser,
}) => {
  const email = `zz-e2e-designer-${Date.now()}@zz-outside.example`;
  const outsider = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    // Nobody has added them: no account.
    const secret = process.env.TEST_SIGN_IN_SECRET;
    const refused = await outsider.request.post("/api/test/sign-in", {
      data: { email, roles: [] },
      headers: secret ? { "x-test-sign-in-secret": secret } : {},
    });
    expect(refused.status()).toBe(403);

    await page.goto("/setup/users");
    await expect(page.getByText("Not signed in yet")).toBeVisible();
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      await page.getByRole("button", { name: "Add someone" }).click({ timeout: 2_000 });
      await expect(dialog).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await dialog.getByLabel("Email", { exact: true }).fill(email);
    // An address that isn't the company's is offered the outside role alone.
    await expect(dialog.getByRole("checkbox")).toHaveCount(1);
    await dialog.getByLabel("Outside designer").check();
    await dialog.getByRole("button", { name: "Save roles" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("row").filter({ hasText: email }).getByText("Outside designer"),
    ).toBeVisible();

    // The server refuses them a staff role, whatever the screen offers.
    await expect(
      rpc(page.request, "setExpectedStaffRoles", { email, roles: ["sales"] }),
    ).rejects.toThrow(/setExpectedStaffRoles failed/);

    // Now they sign in, and land on the item list with their role.
    const theirs = await outsider.newPage();
    await signIn(theirs.request, email, []);
    await theirs.goto("/");
    await expect(theirs).toHaveURL(/\/specs(\?|$)/);
    await expect(theirs.getByRole("heading", { name: "Items", level: 1 })).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    await outsider.close();
  }
});

test("an outside designer keeps dies and item drawings and opens nothing else", async ({
  browser,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Designer ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ carton to draw",
  });

  const page = await pageAs(browser, ["designer"]);
  try {
    await page.goto(`/specs/${spec.specNo}`);
    await expect(page.getByText("ZZ carton to draw").first()).toBeVisible({ timeout: 30_000 });
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Items", exact: true })).toBeVisible();
    // Dies and Printing plates are folded under their group until it is opened.
    await expect(nav.getByText("Dies and plates", { exact: true })).toBeVisible();
    for (const hidden of ["Quotes", "Customers", "Sales orders", "Production", "Invoices"]) {
      await expect(nav.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
    }
    // No prices, and nothing on the page asks for what they can't see.
    await expect(page.getByRole("heading", { name: "Price breaks" })).toHaveCount(0);
    await expect(page.getByText(/couldn't load|server didn't answer/)).toHaveCount(0);

    // They add the item's drawings, without changing or removing other files.
    await page.getByRole("tab", { name: "Documents", exact: true }).click();
    await expect(page.getByRole("button", { name: "Upload files" })).toBeVisible();

    await page.goto("/tooling/dies");
    await expect(page.getByRole("heading", { name: "Dies", level: 1 })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("button", { name: "New die" })).toBeVisible();

    for (const closed of ["/quotes", "/orders", "/production", "/customers"]) {
      await page.goto(closed);
      await expect(page.getByTestId("no-access")).toBeVisible();
    }
  } finally {
    await page.context().close();
  }
});

test("the warehouse receives and ships without quotes or prices", async ({ browser }) => {
  const page = await pageAs(browser, ["warehouse"]);
  try {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Items", exact: true })).toBeVisible({
      timeout: 30_000,
    });
    for (const hidden of ["Quotes", "Customers", "Invoices", "Customer prices"]) {
      await expect(nav.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
    }
    await page.goto("/quotes");
    await expect(page.getByTestId("no-access")).toBeVisible();
    await page.goto("/stock");
    await expect(page.getByRole("button", { name: "Adjust stock" })).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    await page.context().close();
  }
});
