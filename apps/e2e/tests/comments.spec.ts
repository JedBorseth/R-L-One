import { expect, test } from "./fixtures.ts";
import { addComment, newTaskType, openBell, signedInAs, tabIsOpen } from "./office-helpers.ts";
import { newQuote, openQuote, openQuoteTab } from "./quotes-helpers.ts";
import { press, rowWith } from "./screen.ts";
import { testCode } from "./test-codes.ts";

test("comments on a record, mentions someone, and they are notified and reply", async ({
  page,
  browser,
  rpc,
}) => {
  test.setTimeout(60_000);
  const code = testCode("N");
  await rpc.createCustomer({ code, name: "ZZ Notify Customer" });

  // Someone in sales to mention: their name is their email's local part.
  const name = `zz-e2e-mention-${testCode("", 8).toLowerCase()}`;
  const theirs = await signedInAs(browser, `${name}@rlpackaging.ca`, ["sales"]);

  await page.goto(`/customers/${code}`);
  await expect(page.getByRole("heading", { name: "ZZ Notify Customer" })).toBeVisible();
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
  await press(thread, "Comment", { exact: true });
  const comments = thread.getByRole("list", { name: "Comments" });
  await expect(comments.getByTestId("comment")).toHaveCount(1);
  await expect(comments.getByText(`@${name}`)).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(page.getByRole("tab", { name: "Comments, 1" })).toBeVisible();

  // They see it on the bell, and opening it takes them to the comment.
  await theirs.goto("/");
  const list = await openBell(theirs);
  await expect(list.getByRole("button")).toContainText(
    `mentioned you on Customer ${code} · ZZ Notify Customer`,
  );
  await list.getByRole("button").first().click();
  await expect(theirs).toHaveURL(new RegExp(`/customers/${code}#comment-\\d+$`));
  await tabIsOpen(theirs, "Comments, 1");
  const theirThread = theirs.getByRole("tabpanel", { name: "Comments" });
  await expect(theirThread.getByText("can we deliver today?")).toBeInViewport();

  // Their reply reaches whoever started the conversation.
  await addComment(theirThread, "Monday / Tuesday is preferred by the customer");
  await expect(theirThread.getByTestId("comment")).toHaveCount(2);
  // Opening the notification marked it read.
  await expect(theirs.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
  await theirs.context().close();
});

test("a quote's comments are a tab of it, and a link to one opens it", async ({ page, rpc }) => {
  const quote = await newQuote(rpc, { quoteType: "partition" });
  await openQuote(page, quote);
  const thread = await openQuoteTab(page, "Comments");
  await addComment(thread, "Customer X wants 4% off to win");
  await expect(thread.getByTestId("comment")).toContainText("Customer X wants 4% off to win");
  await expect(page.getByRole("tab", { name: "Comments, 1" })).toBeVisible();

  // A notification's link to a comment opens the tab on it.
  const id = await thread.getByTestId("comment").getAttribute("id");
  await page.goto("/quotes");
  await page.goto(`/quotes/${quote.quoteNo}#${id}`);
  await tabIsOpen(page, "Comments, 1");
  await expect(thread.getByTestId("comment")).toBeInViewport();

  // Each person can change or delete their own.
  await press(thread, "Edit comment");
  await thread.getByRole("combobox", { name: "Edit comment" }).fill("Customer X wants 3% off");
  await press(thread, "Save");
  await expect(thread.getByTestId("comment")).toContainText("Customer X wants 3% off");
  await expect(thread.getByText("(edited)")).toBeVisible();
  await press(thread, "Delete comment");
  await press(page.getByRole("alertdialog"), "Delete comment");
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

test("giving someone a follow-up tells them on the bell", async ({ browser, rpc }) => {
  const code = testCode("F");
  await rpc.createCustomer({ code, name: "ZZ Follow-up Customer" });
  const { code: taskType } = await newTaskType(rpc);

  const email = `zz-e2e-followup-${testCode("", 8).toLowerCase()}@rlpackaging.ca`;
  const theirs = await signedInAs(browser, email, ["sales"]);

  await rpc.createCrmTask({
    customerCode: code,
    taskTypeCode: taskType,
    assignedTo: email,
    dueOn: "2027-03-01",
    notes: "Ask about the spring range",
  });

  await theirs.goto("/");
  const notice = (await openBell(theirs)).getByRole("button").first();
  await expect(notice).toContainText(`gave you a follow-up on Customer ${code}`);

  // It opens their follow-ups, with the task on the list.
  await notice.click();
  await expect(theirs).toHaveURL(/\/crm\?assignedTo=/);
  await expect(rowWith(theirs, "Ask about the spring range")).toBeVisible();
  await theirs.context().close();
});
