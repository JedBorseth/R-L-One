import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";
import { newQuote } from "./quotes-helpers.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });

/** Calls one RPC the way the web app does (JSON over POST /rpc) and returns its value. */
async function rpc<A>(request: APIRequestContext, tag: string, payload: unknown): Promise<A> {
  const response = await request.post("/rpc", {
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  expect(response.status(), await response.text()).toBe(200);
  const [message] = (await response.json()) as Array<{
    exit: { _tag: string; value: A; cause?: unknown };
  }>;
  expect(message?.exit._tag, JSON.stringify(message)).toBe("Success");
  return message?.exit.value as A;
}

/** A second person, with settings and watches of their own, in a browser of their own. */
async function secondPerson(browser: Browser) {
  const name = `zz-e2e-watch-${testCode("", 8).toLowerCase()}`;
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signIn(page.request, `${name}@rlpackaging.ca`, ["sales"]);
  return { name, email: `${name}@rlpackaging.ca`, page, context };
}

test("watching a record tells you of its comments and key changes", async ({
  request,
  browser,
}) => {
  test.setTimeout(90_000);
  const code = testCode("W");
  await rpc(request, "createCustomer", { code, name: "ZZ Watched Customer" });
  const { quoteNo: quote } = await newQuote(request, { quoteType: "partition" });
  const { name, page, context } = await secondPerson(browser);

  // On a record with tabs, the button sits beside them, whichever tab is open.
  await page.goto(`/customers/${code}`);
  await page.getByRole("button", { name: "Watch", exact: true }).click({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Watching", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Comments", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Comments" });
  await expect(panel.getByText("Watched by you")).toBeVisible();

  // On a quote, it sits with the comments.
  await page.goto(`/quotes/${quote}`);
  await page
    .getByTestId("comment-thread")
    .getByRole("button", { name: "Watch", exact: true })
    .click({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Watching", exact: true })).toBeVisible();

  // Somebody else comments on one and loses the other. They took part in neither.
  await rpc(request, "addComment", {
    kind: "customer",
    key: code,
    body: "They asked for samples",
    mentions: [],
  });
  const reason = testCode();
  await rpc(request, "upsertReferenceCode", {
    kind: "lost_reason",
    code: reason,
    description: `ZZ Price ${reason}`,
  });
  await rpc(request, "setQuoteStatus", {
    quoteNo: quote,
    status: "lost",
    lostReasonCode: reason,
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Notifications (2 unread)" }).click({ timeout: 30_000 });
  const list = page.getByRole("list", { name: "Notifications" });
  await expect(list.getByRole("button").nth(0)).toContainText(`updated Quote ${quote}`);
  await expect(list.getByRole("button").nth(0)).toContainText("Lost");
  await expect(list.getByRole("button").nth(1)).toContainText(
    `commented on Customer ${code} · ZZ Watched Customer`,
  );
  await list.getByRole("button").nth(1).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${code}#comment-\\d+$`));

  // Others see who is watching.
  const watch = await rpc<{ watching: boolean; others: Array<{ name: string }> }>(
    request,
    "getRecordWatch",
    { kind: "customer", key: code },
  );
  expect(watch).toMatchObject({ watching: false, others: [{ name }] });
  await context.close();
});

test("what you're notified about is yours to turn off, and watching stops from the list", async ({
  request,
  browser,
}) => {
  test.setTimeout(90_000);
  const code = testCode("W");
  await rpc(request, "createCustomer", { code, name: "ZZ Settings Customer" });
  const { name, email, page, context } = await secondPerson(browser);
  await rpc(page.request, "setRecordWatch", { kind: "customer", key: code, watching: true });

  await page.goto("/");
  // The bell's count says nothing while there is none, so click until the page answers.
  const gear = page.getByRole("button", { name: "Notification settings" });
  await expect(async () => {
    await page.getByRole("button", { name: "Notifications", exact: true }).click();
    await expect(gear).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  await gear.click();
  const dialog = page.getByRole("dialog", { name: "Notification settings" });

  // Mentions can't leave the bell; a push needs the bell on.
  await expect(dialog.getByRole("switch", { name: "Mentions: bell" })).toBeDisabled();
  const watchedBell = dialog.getByRole("switch", { name: "Comments on records you watch: bell" });
  const watchedPush = dialog.getByRole("switch", { name: "Comments on records you watch: push" });
  await expect(watchedBell).toBeChecked();
  await expect(watchedPush).toBeChecked();
  const saved = page.waitForResponse(
    (r) =>
      r.url().includes("/rpc") && !!r.request().postData()?.includes("setNotificationSettings"),
  );
  await watchedBell.click();
  await saved;
  await expect(watchedBell).not.toBeChecked();
  await expect(watchedPush).not.toBeChecked();
  await expect(watchedPush).toBeDisabled();

  const comment = (body: string, mentions: ReadonlyArray<string> = []) =>
    rpc(request, "addComment", { kind: "customer", key: code, body, mentions });
  await comment("Not for the bell");
  await comment(`@${name} but this is`, [email]);
  await page.reload();
  await page.getByRole("button", { name: "Notifications (1 unread)" }).click({ timeout: 30_000 });
  await expect(page.getByRole("list", { name: "Notifications" }).getByRole("button")).toContainText(
    "mentioned you on",
  );

  // It is still off when the settings open again, from the user menu this time.
  await page.keyboard.press("Escape");
  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "Notification settings" }).click();
  await expect(watchedBell).not.toBeChecked();

  await dialog.getByRole("tab", { name: "Watching (1)" }).click();
  await expect(dialog.getByRole("link", { name: /ZZ Settings Customer/ })).toBeVisible();
  await dialog.getByRole("button", { name: /^Stop watching Customer/ }).click();
  await expect(dialog.getByText("You aren't watching anything")).toBeVisible();
  await context.close();
});
