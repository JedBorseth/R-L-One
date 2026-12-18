import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";
import { newQuote, openQuote, openQuoteTab } from "./quotes-helpers.ts";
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

test("comments on a record, mentions someone, and they are notified and reply", async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(60_000);
  const code = testCode("N");
  await rpc(request, "createCustomer", { code, name: "ZZ Notify Customer" });

  // Someone in sales to mention: their name is their email's local part.
  const name = `zz-e2e-mention-${testCode("", 8).toLowerCase()}`;
  const austin = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const theirs = await austin.newPage();
  await signIn(theirs.request, `${name}@rlpackaging.ca`, ["sales"]);

  await page.goto(`/customers/${code}`);
  await expect(page.getByRole("heading", { name: "ZZ Notify Customer" })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("tab", { name: "Comments", exact: true }).click();
  const thread = page.getByRole("tabpanel", { name: "Comments" });
  await expect(thread.getByText("No comments yet")).toBeVisible();

  // Typing @ and part of a name suggests them; picking one writes their name.
  const box = thread.getByRole("combobox", { name: "Add a comment" });
  await box.pressSequentially(`@${name.slice(0, 20)}`);
  await page.getByRole("option", { name: new RegExp(name) }).click();
  await expect(box).toHaveValue(`@${name} `);
  await box.pressSequentially("can we deliver today?");
  await expect(box).toHaveValue(`@${name} can we deliver today?`);
  await thread.getByRole("button", { name: "Comment", exact: true }).click();
  const comments = thread.getByRole("list", { name: "Comments" });
  await expect(comments.getByTestId("comment")).toHaveCount(1);
  await expect(comments.getByText(`@${name}`)).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(page.getByRole("tab", { name: "Comments, 1" })).toBeVisible();

  // They see it on the bell, and opening it takes them to the comment.
  await theirs.goto("/");
  const bell = theirs.getByRole("button", { name: "Notifications (1 unread)" });
  await expect(bell).toBeVisible({ timeout: 30_000 });
  await bell.click();
  const list = theirs.getByRole("list", { name: "Notifications" });
  await expect(list.getByRole("button")).toContainText(
    `mentioned you on Customer ${code} · ZZ Notify Customer`,
  );
  await list.getByRole("button").first().click();
  await expect(theirs).toHaveURL(new RegExp(`/customers/${code}#comment-\\d+$`));
  await expect(theirs.getByRole("tab", { name: "Comments, 1" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const theirThread = theirs.getByRole("tabpanel", { name: "Comments" });
  await expect(theirThread.getByText("can we deliver today?")).toBeInViewport();

  // Their reply reaches whoever started the conversation.
  await theirThread
    .getByRole("combobox", { name: "Add a comment" })
    .fill("Monday / Tuesday is preferred by the customer");
  await theirThread.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(theirThread.getByTestId("comment")).toHaveCount(2);
  // Opening the notification marked it read.
  await expect(theirs.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
  await austin.close();

  await page.reload();
  await page.getByRole("button", { name: /^Notifications \(\d+ unread\)$/ }).click();
  await expect(
    page.getByRole("list", { name: "Notifications" }).getByRole("button").first(),
  ).toContainText(`${name} commented on Customer ${code}`);
});

test("a quote's comments are a tab of it, and a link to one opens it", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, { quoteType: "partition" });
  await openQuote(page, quote);
  const thread = await openQuoteTab(page, "Comments");
  await thread
    .getByRole("combobox", { name: "Add a comment" })
    .fill("Customer X wants 4% off to win");
  await thread.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(thread.getByTestId("comment")).toContainText("Customer X wants 4% off to win");
  await expect(page.getByRole("tab", { name: "Comments, 1" })).toBeVisible();

  // A notification's link to a comment opens the tab on it.
  const id = await thread.getByTestId("comment").getAttribute("id");
  await page.goto("/quotes");
  await page.goto(`/quotes/${quote.quoteNo}#${id}`);
  await expect(page.getByRole("tab", { name: "Comments, 1" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(thread.getByTestId("comment")).toBeInViewport();

  // Each person can change or delete their own.
  await thread.getByRole("button", { name: "Edit comment" }).click();
  await thread.getByRole("combobox", { name: "Edit comment" }).fill("Customer X wants 3% off");
  await thread.getByRole("button", { name: "Save" }).click();
  await expect(thread.getByTestId("comment")).toContainText("Customer X wants 3% off");
  await expect(thread.getByText("(edited)")).toBeVisible();
  await thread.getByRole("button", { name: "Delete comment" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete comment" }).click();
  await expect(thread.getByText("No comments yet")).toBeVisible();
});

test("RL One can be installed as an app", async ({ request }) => {
  const manifest = await request.get("/manifest.webmanifest");
  expect(manifest.ok()).toBe(true);
  const body = (await manifest.json()) as { display: string; icons: Array<{ src: string }> };
  expect(body.display).toBe("standalone");
  for (const icon of body.icons) expect((await request.get(icon.src)).ok()).toBe(true);
  const worker = await request.get("/sw.js");
  expect(worker.ok()).toBe(true);
  expect(await worker.text()).toContain('addEventListener("push"');
});

test("giving someone a follow-up tells them on the bell", async ({ request, browser }) => {
  const code = testCode("F");
  await rpc(request, "createCustomer", { code, name: "ZZ Follow-up Customer" });
  const taskType = testCode();
  await rpc(request, "upsertReferenceCode", {
    kind: "crm_task_type",
    code: taskType,
    description: `ZZ Call ${taskType}`,
  });

  const name = `zz-e2e-followup-${testCode("", 8).toLowerCase()}`;
  const email = `${name}@rlpackaging.ca`;
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const theirs = await context.newPage();
  await signIn(theirs.request, email, ["sales"]);

  await rpc(request, "createCrmTask", {
    customerCode: code,
    taskTypeCode: taskType,
    assignedTo: email,
    dueOn: "2027-03-01",
    notes: "Ask about the spring range",
  });

  await theirs.goto("/");
  const bell = theirs.getByRole("button", { name: "Notifications (1 unread)" });
  await expect(bell).toBeVisible({ timeout: 30_000 });
  await bell.click();
  const notice = theirs.getByRole("list", { name: "Notifications" }).getByRole("button").first();
  await expect(notice).toContainText(`gave you a follow-up on Customer ${code}`);
  await expect(notice).toContainText(
    `ZZ Call ${taskType}, due Mon 03/01/27: Ask about the spring range`,
  );

  // It opens their follow-ups, with the task on the list.
  await notice.click();
  await expect(theirs).toHaveURL(/\/crm\?assignedTo=/);
  await expect(
    theirs.getByRole("row").filter({ hasText: "Ask about the spring range" }),
  ).toBeVisible();
  await context.close();
});
