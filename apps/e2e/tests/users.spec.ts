import type { Page } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { expect, SIGNED_OUT, test } from "./fixtures.ts";
import { pressUntil, sidebar, signedInAs } from "./office-helpers.ts";
import { closeWith } from "./records.ts";
import { fillIn, openDialog, press, rowWith } from "./screen.ts";

test.use({ storageState: SIGNED_OUT });

/** Their next page load lets them in. */
async function seesCustomers(page: Page) {
  await page.goto("/customers");
  await expect(page.getByRole("heading", { name: "Customers" })).toBeVisible();
}

test.describe("an admin", () => {
  test.use({ storageState: STAFF_STATE });

  test("gives a waiting user a role, and the change is logged", async ({ page, browser }) => {
    // A fresh user signs in with no role: they wait for access.
    const email = `zz-e2e-new-${Date.now()}@rlpackaging.ca`;
    const newcomer = await signedInAs(browser, email, []);
    await newcomer.goto("/customers");
    await expect(newcomer.getByTestId("no-access-title")).toHaveText("Waiting for access");

    await page.goto("/setup/users");
    await expect(page.getByRole("heading", { name: "Users and roles" })).toBeVisible();
    await expect(page.getByText(/waiting for a role/)).toBeVisible();
    // The search finds them by part of their email, among everyone else.
    const search = page.getByLabel("Search", { exact: true });
    await expect(async () => {
      await search.fill("");
      await search.fill(email.split("@")[0]!);
      await expect(page.getByRole("button", { name: /^Preferences for / })).toHaveCount(1, {
        timeout: 2_000,
      });
    }).toPass({ timeout: 20_000 });
    const dialog = await openDialog(page, `Edit roles for ${email}`);
    await dialog.getByLabel("Read-only").check();
    await expect(dialog.getByTestId("granted-permissions")).toContainText("View customers and CRM");
    await closeWith(dialog, "Save roles");
    const row = rowWith(page, email);
    await expect(row.getByText("Read-only")).toBeVisible();

    // Their next page load lets them in, read-only.
    await seesCustomers(newcomer);
    await expect(newcomer.getByRole("button", { name: /New customer/ })).toHaveCount(0);

    await page.getByRole("tab", { name: "Activity" }).click();
    await expect(rowWith(page, email).filter({ hasText: "Given Read-only" })).toBeVisible();

    // Disabling them ends their session.
    await page.getByRole("tab", { name: "Users" }).click();
    await press(page, `Disable ${email}`);
    await press(page.getByRole("dialog"), "Disable");
    await expect(row.getByText("Disabled")).toBeVisible();
    await newcomer.goto("/customers");
    await expect(
      newcomer.getByText("Sign in to RL One").or(newcomer.getByTestId("no-access-title")),
    ).toBeVisible();
    await newcomer.context().close();
  });

  test("gives someone a role before they first sign in", async ({ page, browser }) => {
    const email = `zz-e2e-expected-${Date.now()}@rlpackaging.ca`;
    await page.goto("/setup/users");
    await expect(page.getByText("Not signed in yet")).toBeVisible();
    const dialog = page.getByRole("dialog");
    await pressUntil(page, "Add someone", dialog);
    await dialog.getByLabel("Email", { exact: true }).fill(email);
    await dialog.getByLabel("Read-only").check();
    await closeWith(dialog, "Save roles");
    const row = rowWith(page, email);
    await expect(row.getByText("Read-only")).toBeVisible();

    // Their first sign-in goes straight in.
    const newcomer = await signedInAs(browser, email, []);
    await seesCustomers(newcomer);
    await newcomer.context().close();

    // They are now in the Users list, and only there.
    await page.reload();
    await expect(page.getByRole("button", { name: `Disable ${email}` })).toBeVisible();
    await expect(row).toHaveCount(1);
  });

  test("restricts a user's hours and sets their preferences", async ({ page, browser }) => {
    const email = `zz-e2e-hours-${Date.now()}@rlpackaging.ca`;
    const worker = await signedInAs(browser, email, ["sales"]);
    await seesCustomers(worker);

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
    const dialog = await openDialog(page, `Preferences for ${email}`);
    await dialog.getByLabel("Print immediately").check();
    await dialog.getByLabel("Restricted access hours").check();
    await fillIn(dialog, { From: from, Until: until });
    await closeWith(dialog, "Save preferences");

    // Outside their hours they can't use RL One, and the backend refuses their calls.
    await worker.goto("/customers");
    await expect(worker.getByTestId("no-access-title")).toHaveText("Outside your access hours");
    await expect(worker.getByText(`from ${from} to ${until}`)).toBeVisible();
    const refused = await worker.request.post("/rpc", {
      headers: { "content-type": "application/json" },
      data: { _tag: "Request", id: "1", tag: "listCustomers", payload: {}, headers: [] },
    });
    expect(await refused.text()).toContain('"_tag":"Forbidden"');

    // Lifting the restriction lets them back in; the other preferences stay.
    await press(page, `Preferences for ${email}`);
    await expect(dialog.getByLabel("Print immediately")).toBeChecked();
    await expect(dialog.getByLabel("From")).toHaveValue(from);
    await dialog.getByLabel("Restricted access hours").uncheck();
    await closeWith(dialog, "Save preferences");
    await seesCustomers(worker);
    await worker.context().close();
  });

  test("lets Accounts change the company's tax numbers and nothing else there", async ({
    pageAs,
  }) => {
    const page = await pageAs(["accounts"]);
    await page.goto("/setup/company");
    await expect(page.getByRole("button", { name: "Add registration" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Save company details" })).toBeVisible();
    // The note says what they may change, and that the rest needs an admin.
    await expect(page.getByText(/You can change the tax registrations below/)).toBeVisible();
    // How customers pay stays with an admin.
    await expect(page.getByLabel("How to pay")).toBeDisabled();
    await expect(page.getByLabel("Company name")).toBeDisabled();
  });

  test("previews RL One as a role", async ({ pageAs }) => {
    // Its own admin session: the preview cookie must not leak into other tests.
    const page = await pageAs(["admin"]);
    await page.goto("/setup/users");
    // The user list loads in the browser: once it shows, React has hydrated and tabs respond.
    await expect(
      page.getByRole("button", { name: /^(Edit roles|Give a role)/ }).first(),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Roles" }).click();
    await page
      .getByRole("button", { name: "Preview", exact: true })
      .nth(6) // Admin, Manager, Sales, Order desk, Quoting, Production, Shop floor
      .click();
    await expect(page.getByTestId("preview-banner")).toContainText("Shop floor");
    // The shop floor can't manage users or see customers.
    await expect(page.getByTestId("no-access")).toBeVisible();
    const nav = sidebar(page);
    await expect(nav.getByRole("link", { name: "Bookings", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Customers" })).toHaveCount(0);

    // The banner is server-rendered: a click before hydration does nothing, so retry it.
    await expect(async () => {
      await press(page, "Stop preview", { timeout: 2_000 });
      await expect(page.getByTestId("preview-banner")).toHaveCount(0, { timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Users and roles" })).toBeVisible();
  });
});
