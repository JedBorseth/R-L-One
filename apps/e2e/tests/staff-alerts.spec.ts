import { expect, test } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";
import { canSeedSql, sql } from "./db.ts";
import { testCode } from "./test-codes.ts";

/**
 * Alerts to everyone. No test here really sends one: it would land on the bell of every user
 * the tests beside it are counting notifications for. `apps/server/test/staff-alerts.test.ts`
 * covers who gets it.
 */
test.use({ storageState: STAFF_STATE });

test("an admin sends everyone an alert from SYSTEM, after confirming it", async ({ page }) => {
  const message = `ZZ alert ${testCode("A")}`;
  const sent: Array<{ readonly tag: string; readonly payload: unknown }> = [];
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    const body = route.request().postData() ?? "";
    if (!body.includes('"sendStaffAlert"')) return route.continue();
    sent.push(...[JSON.parse(body)].flat());
    // Held back from the server, as if the connection dropped.
    await route.abort();
  });

  await page.goto("/setup/alerts");
  await expect(page.getByRole("heading", { name: "Alerts to everyone" })).toBeVisible();
  const send = page.getByRole("button", { name: "Send alert" });
  // The page is server-rendered: text typed before React hydrates is in the box but React never
  // hears of it, and typing the same text again is no change. Emptying the box first makes
  // every try one.
  await expect(async () => {
    const box = page.getByLabel("Message", { exact: true });
    await box.fill("");
    await box.fill(message);
    await expect(send).toBeEnabled({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("radio", { name: "SYSTEM" }).click();
  await send.click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(message);
  await expect(confirm).toContainText("From SYSTEM");
  expect(sent).toEqual([]);

  await confirm.getByRole("button", { name: "Send to everyone" }).click();
  await expect(confirm).toContainText(/Couldn't reach the server/);
  expect(sent.find((call) => call.tag === "sendStaffAlert")).toMatchObject({
    payload: { message, from: "system" },
  });
  // What was typed is still there to send again.
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(message);
});

test("an alert shows in full on the bell, and clicking it marks it read", async ({ browser }) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const email = `zz-e2e-alert-${testCode("", 8).toLowerCase()}@rlpackaging.ca`;
  await signIn(page.request, email, ["driver"]);
  const message = `ZZ the office closes at noon. ${"Please finish up early. ".repeat(12)}ZZ end`;
  await sql(
    `INSERT INTO notifications (user_id, kind, record_kind, record_key, record_label, path, excerpt)
     SELECT id, 'alert', 'alert', '0', 'SYSTEM', '', $2 FROM auth_user WHERE email = $1`,
    [email, message],
  );

  await page.goto("/connect-claude");
  const bell = page.getByRole("button", { name: "Notifications (1 unread)" });
  await expect(bell).toBeVisible({ timeout: 30_000 });
  const list = page.getByRole("list", { name: "Notifications" });
  await expect(async () => {
    await bell.click({ timeout: 2_000 });
    await expect(list).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const alert = list.getByRole("button");
  await expect(alert).toContainText("Alert from SYSTEM");
  await expect(alert).toContainText("ZZ end");
  await alert.click();
  await expect(alert.getByRole("img", { name: "Unread" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/connect-claude$/);
  await context.close();
});
