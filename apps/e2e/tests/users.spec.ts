import { expect, test } from "@playwright/test";
import { emailForRoles, pageAs, STAFF_STATE, signIn } from "./auth.ts";

test.describe("an admin", () => {
  test.use({ storageState: STAFF_STATE });

  test("gives a waiting user a role, and the change is logged", async ({ page, browser }) => {
    // A fresh user signs in with no role: they wait for access.
    const email = `zz-e2e-new-${Date.now()}@rlpackaging.ca`;
    const newcomer = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const newcomerPage = await newcomer.newPage();
    await signIn(newcomerPage.request, email, []);
    await newcomerPage.goto("/customers");
    await expect(newcomerPage.getByTestId("no-access-title")).toHaveText("Waiting for access");

    await page.goto("/setup/users");
    await expect(page.getByRole("heading", { name: "Users and roles" })).toBeVisible();
    await expect(page.getByText(/waiting for a role/)).toBeVisible();
    await page.getByRole("button", { name: `Edit roles for ${email}` }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Read-only").check();
    await expect(dialog.getByTestId("granted-permissions")).toContainText("View customers and CRM");
    await dialog.getByRole("button", { name: "Save roles" }).click();
    await expect(dialog).toBeHidden();
    const row = page.getByRole("row").filter({ hasText: email });
    await expect(row.getByText("Read-only")).toBeVisible();

    // Their next page load lets them in, read-only.
    await newcomerPage.goto("/customers");
    await expect(newcomerPage.getByRole("heading", { name: "Customers" })).toBeVisible();
    await expect(newcomerPage.getByRole("button", { name: /New customer/ })).toHaveCount(0);

    await page.getByRole("tab", { name: "Activity" }).click();
    await expect(page.getByRole("tab", { name: "Activity" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      page.getByRole("row").filter({ hasText: email }).filter({ hasText: "Given Read-only" }),
    ).toBeVisible();

    // Disabling them ends their session.
    await page.getByRole("tab", { name: "Users" }).click();
    await page.getByRole("button", { name: `Disable ${email}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Disable" }).click();
    await expect(row.getByText("Disabled")).toBeVisible();
    await newcomerPage.goto("/customers");
    await expect(newcomerPage).toHaveURL(/\/sign-in|\/customers/);
    await expect(
      newcomerPage.getByText("Sign in to RL One").or(newcomerPage.getByTestId("no-access-title")),
    ).toBeVisible();
    await newcomer.close();
  });

  test("gives someone a role before they first sign in", async ({ page, browser }) => {
    const email = `zz-e2e-expected-${Date.now()}@rlpackaging.ca`;
    await page.goto("/setup/users");
    await expect(page.getByText("Not signed in yet")).toBeVisible();
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      await page.getByRole("button", { name: "Add someone" }).click({ timeout: 2_000 });
      await expect(dialog).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await dialog.getByLabel("Work email").fill(email);
    await dialog.getByLabel("Read-only").check();
    await dialog.getByRole("button", { name: "Save roles" }).click();
    await expect(dialog).toBeHidden();
    const row = page.getByRole("row").filter({ hasText: email });
    await expect(row.getByText("Read-only")).toBeVisible();

    // Their first sign-in goes straight in.
    const newcomer = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const newcomerPage = await newcomer.newPage();
    await signIn(newcomerPage.request, email, []);
    await newcomerPage.goto("/customers");
    await expect(newcomerPage.getByRole("heading", { name: "Customers" })).toBeVisible();
    await newcomer.close();

    // They are now in the Users list, and only there.
    await page.reload();
    await expect(page.getByRole("button", { name: `Disable ${email}` })).toBeVisible();
    await expect(row).toHaveCount(1);
  });

  test("restricts a user's hours and sets their preferences", async ({ page, browser }) => {
    const email = `zz-e2e-hours-${Date.now()}@rlpackaging.ca`;
    const worker = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const workerPage = await worker.newPage();
    await signIn(workerPage.request, email, ["sales"]);
    await workerPage.goto("/customers");
    await expect(workerPage.getByRole("heading", { name: "Customers" })).toBeVisible();

    // A window two hours from now, in the plant's time zone, so now is outside it.
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "America/Vancouver",
        hour: "2-digit",
        hourCycle: "h23",
      }).format(new Date()),
    );
    const at = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
    const [from, until] = [at(hour + 2), at(hour + 3)];

    await page.goto("/setup/users");
    await page.getByRole("button", { name: `Preferences for ${email}` }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Print immediately").check();
    await dialog.getByLabel("Restricted access hours").check();
    await dialog.getByLabel("From").fill(from);
    await dialog.getByLabel("Until").fill(until);
    await dialog.getByRole("button", { name: "Save preferences" }).click();
    await expect(dialog).toBeHidden();

    // Outside their hours they can't use RL One, and the backend refuses their calls.
    await workerPage.goto("/customers");
    await expect(workerPage.getByTestId("no-access-title")).toHaveText("Outside your access hours");
    await expect(workerPage.getByText(`from ${from} to ${until}`)).toBeVisible();
    const refused = await workerPage.request.post("/rpc", {
      headers: { "content-type": "application/json" },
      data: { _tag: "Request", id: "1", tag: "listCustomers", payload: {}, headers: [] },
    });
    expect(await refused.text()).toContain('"_tag":"Forbidden"');

    // Lifting the restriction lets them back in; the other preferences stay.
    await page.getByRole("button", { name: `Preferences for ${email}` }).click();
    await expect(dialog.getByLabel("Print immediately")).toBeChecked();
    await expect(dialog.getByLabel("From")).toHaveValue(from);
    await dialog.getByLabel("Restricted access hours").uncheck();
    await dialog.getByRole("button", { name: "Save preferences" }).click();
    await expect(dialog).toBeHidden();
    await workerPage.goto("/customers");
    await expect(workerPage.getByRole("heading", { name: "Customers" })).toBeVisible();
    await worker.close();
  });

  test("previews RL One as a role", async ({ browser }) => {
    // Its own admin session: the preview cookie must not leak into other tests.
    const page = await pageAs(browser, ["admin"]);
    await page.goto("/setup/users");
    // The user list loads in the browser: once it shows, React has hydrated and tabs respond.
    await expect(
      page.getByRole("button", { name: /^(Edit roles|Give a role)/ }).first(),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Roles" }).click();
    await page
      .getByRole("button", { name: "Preview", exact: true })
      .nth(5) // Admin, Manager, Sales, Estimating, Production, Shop floor
      .click();
    await expect(page.getByTestId("preview-banner")).toContainText("Shop floor");
    // The shop floor can't manage users or see customers.
    await expect(page.getByTestId("no-access")).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Bookings", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Customers" })).toHaveCount(0);

    // The banner is server-rendered: a click before hydration does nothing, so retry it.
    await expect(async () => {
      await page.getByRole("button", { name: "Stop preview" }).click({ timeout: 2_000 });
      await expect(page.getByTestId("preview-banner")).toHaveCount(0, { timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Users and roles" })).toBeVisible();
    await page.context().close();
  });
});

test("a role's sidebar shows only what it can open", async ({ browser }) => {
  const page = await pageAs(browser, ["shopfloor"]);
  await page.goto("/production");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Production", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Invoices" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Users and roles" })).toHaveCount(0);

  // Typing an address it can't open shows "no access", and the backend refuses the RPC.
  await page.goto("/invoices");
  await expect(page.getByTestId("no-access")).toBeVisible();
  const rpc = await page.request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag: "listInvoices", payload: {}, headers: [] },
  });
  expect(await rpc.text()).toContain('"_tag":"Forbidden"');
  await page.context().close();
});

test("emails for role sets are stable", () => {
  expect(emailForRoles(["sales", "accounts"])).toBe("zz-e2e-accounts-sales@rlpackaging.ca");
});
