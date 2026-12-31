import { expect, test } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";
import { canSeedSql, sql } from "./db.ts";
import { testCode } from "./test-codes.ts";

/**
 * Staff alerts. No test here really sends one to everyone: it would land on the bell of every
 * user the tests beside it are counting notifications for. One is sent for real to a single
 * person picked by name. `apps/server/test/staff-alerts.test.ts` covers who gets what.
 */

/** A 1 by 1 pixel PNG. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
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
  await expect(page.getByRole("heading", { name: "Staff alerts" })).toBeVisible();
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
  // It is for everyone unless someone is picked, and says who that is.
  await expect(page.getByRole("radio", { name: /^Everyone \([\d,]+ people\)$/ })).toBeChecked();
  await expect(page.getByText(/^Goes to [\d,]+ people$/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Who gets it" })).toContainText("zz-e2e");
  await send.click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(message);
  await expect(confirm).toContainText("From SYSTEM");
  expect(sent).toEqual([]);

  await confirm.getByRole("button", { name: "Send to everyone" }).click();
  await expect(confirm).toContainText(/Couldn't reach the server/);
  const call = sent.find((one) => one.tag === "sendStaffAlert");
  expect(call).toMatchObject({ payload: { message, from: "system" } });
  // Nobody picked, nothing attached: it is for everyone.
  expect(call?.payload).not.toHaveProperty("to");
  expect(call?.payload).not.toHaveProperty("images");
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

test("an admin sends one person an alert with a picture, and sees who got it", async ({
  page,
  browser,
}) => {
  // Whoever it is for has to have signed in before the admin opens the screen.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const theirs = await context.newPage();
  const name = `zz-e2e-alert-${testCode("", 8).toLowerCase()}`;
  await signIn(theirs.request, `${name}@rlpackaging.ca`, ["driver"]);
  const message = `ZZ picked alert ${testCode("A")}`;

  await page.goto("/setup/alerts");
  const send = page.getByRole("button", { name: "Send alert" });
  // Emptied first, as above: text typed before React hydrates is no change the second time.
  await expect(async () => {
    const box = page.getByLabel("Message", { exact: true });
    await box.fill("");
    await box.fill(message);
    await expect(send).toBeEnabled({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  // Picking who: nobody yet, so it can't be sent.
  await page.getByRole("radio", { name: "Only the roles and people I pick" }).click();
  await expect(page.getByText("Nobody gets it yet: pick a role or a person.")).toBeVisible();
  await expect(send).toBeDisabled();
  await page.getByRole("checkbox", { name, exact: true }).click();
  await expect(page.getByText("Goes to 1 person", { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Who gets it" })).toHaveText(name);

  await page
    .getByLabel("Add pictures")
    .setInputFiles({ name: "zz-notice.png", mimeType: "image/png", buffer: PIXEL });
  const chosen = page.getByRole("list", { name: "Pictures to send" });
  await expect(chosen.getByRole("img", { name: "zz-notice.png" })).toBeVisible();

  await send.click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Send this alert to 1 person?");
  await expect(confirm).toContainText("with 1 picture");
  await expect(confirm).toContainText(`To 1 person: ${name}.`);
  await confirm.getByRole("button", { name: "Send to 1 person" }).click();
  await expect(page.getByText("Sent to 1 person")).toBeVisible();
  // The form is ready for the next one, to everyone again.
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
  await expect(page.getByRole("radio", { name: "Everyone" })).toBeChecked();
  await expect(chosen).toHaveCount(0);

  // It is on their bell with its picture, and on nobody else's: the admin's has none of it.
  await theirs.goto("/connect-claude");
  const bell = theirs.getByRole("button", { name: "Notifications (1 unread)" });
  await expect(bell).toBeVisible({ timeout: 30_000 });
  const list = theirs.getByRole("list", { name: "Notifications" });
  await expect(async () => {
    await bell.click({ timeout: 2_000 });
    await expect(list).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(list).toContainText(message);
  const picture = list.getByRole("img", { name: "Sent with the alert, 1" });
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  // The admin sees who it went to, and that they haven't read it.
  const row = page.getByRole("row").filter({ hasText: message });
  await expect(row).toContainText("0 of 1");
  await row.getByRole("button", { name: /^Who got the alert/ }).click();
  const who = page.getByRole("dialog", { name: "Who got it" });
  await expect(who).toContainText("To: 1 person picked (1 person)");
  await expect(who.getByRole("listitem")).toHaveText(`${name}Not read yet`);
  await context.close();
});
