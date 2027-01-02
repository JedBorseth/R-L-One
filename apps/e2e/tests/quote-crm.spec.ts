import { signIn, TEST_EMAIL } from "./auth.ts";
import { expect, test } from "./fixtures.ts";
import {
  newCustomer,
  newQuote,
  openQuote,
  pickStatus,
  sendButton,
  testCode,
} from "./quotes-helpers.ts";
import { addCode } from "./records.ts";
import { choose, openDialog, pickAction, press, rowWith, says } from "./screen.ts";

test("a sent quote raises a follow-up, carries a win chance and is reported by lost reason", async ({
  page,
  rpc,
}) => {
  const customer = await newCustomer(rpc);
  const quote = await newQuote(rpc, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ CRM",
  });
  await openQuote(page, quote);

  // The win chance is set on its own, before or after sending.
  await choose(page, "Win chance", "75%", { exact: true });
  await expect(page.getByRole("combobox", { name: "Win chance" })).toContainText("75%");

  await sendButton(page).click();
  const send = page.getByRole("dialog", { name: `Send quote ${quote.reference}` });
  await send.getByRole("textbox", { name: "Sent to" }).fill("zz.buyer@example.com");
  await press(send, "Mark sent");
  await expect(send).toHaveCount(0);
  await expect(page.getByText(/Follow-up due .* for /)).toBeVisible();

  // The follow-up is on the author's CRM list, linked to the quote, with the rating.
  await page.goto(`/crm?assignedTo=${encodeURIComponent(TEST_EMAIL)}`);
  const task = rowWith(page, `Follow up quote ${quote.reference}`);
  await expect(task.getByRole("link", { name: quote.reference })).toBeVisible();
  await expect(task).toContainText("75%");

  // The quote list shows the rating, and the pipeline weighs open quotes by it. A screen wide
  // enough for the win chance, which a narrower one leaves out to fit.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/quotes?tab=sent");
  await page.getByPlaceholder("Search quotes, customers, refs, dies, notes…").fill(quote.reference);
  const row = rowWith(page, quote.reference);
  await expect(row).toContainText("75%");
  await expect(page.getByTestId("weighted-pipeline")).toBeVisible();

  // Lost with a reason from the pick list: the follow-up closes, the list filters by reason.
  await openQuote(page, quote);
  await pickStatus(page, quote.reference, "Lost");
  const lost = page.getByRole("dialog", { name: `Mark quote ${quote.reference} lost` });
  await choose(lost, "Why did we lose it?", "Lead time", { exact: true });
  await press(lost, "Mark lost");
  await expect(lost).toHaveCount(0);
  await expect(page.getByText(/This quote is lost \(Lead time\)/)).toBeVisible();
  await expect(page.getByText(/Follow-up due/)).toHaveCount(0);

  await page.goto("/quotes?tab=lost");
  const reasons = page.getByRole("navigation", { name: "Lost by reason" });
  await press(reasons, /^Lead time \d+$/);
  await expect(page).toHaveURL(/reason=LEADTIME/);
  await page.getByPlaceholder("Search quotes, customers, refs, dies, notes…").fill(quote.reference);
  await says(rowWith(page, quote.reference), "Lead time");
});

test("completing a quote's follow-up says what came of the quote", async ({ page, rpc }) => {
  const customer = await newCustomer(rpc);
  const sentQuote = async (title: string) => {
    const quote = await newQuote(rpc, {
      quoteType: "partition",
      customerCode: customer.code,
      title,
    });
    await rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
    return quote;
  };
  const lost = await sentQuote("ZZ outcome lost");
  const won = await sentQuote("ZZ outcome won");

  const complete = async (reference: string, outcome: RegExp) => {
    await page.goto(`/customers/${customer.code}?tab=tasks`);
    const task = rowWith(page, `Follow up quote ${reference}`);
    await pickAction(task, /^Task actions/, "Complete");
    const dialog = page.getByRole("dialog", { name: "Complete task" });
    await choose(dialog, "Then", outcome);
    return dialog;
  };

  const losing = await complete(lost.reference, /^Mark the quote lost/);
  await choose(losing, "Lost reason", "Lead time");
  await press(losing, "Complete task");
  await expect(losing).toHaveCount(0);
  await openQuote(page, lost);
  await expect(page.getByText(/This quote is lost \(Lead time/)).toBeVisible();

  // Won needs what only converting asks for, so the quote opens on that dialog.
  const winning = await complete(won.reference, /^Won: convert/);
  await press(winning, "Complete task");
  await expect(page).toHaveURL(new RegExp(`/quotes/${won.quoteNo}`));
  await expect(page.getByRole("dialog", { name: /Convert/ })).toBeVisible();
});

test("a new rep is offered the account's open follow-ups", async ({ page, browser, rpc }) => {
  // A sales user of this test's own, who is the rep.
  const rep = testCode();
  const email = `zz-e2e-rep-${rep.toLowerCase()}@rlpackaging.ca`;
  await addCode(rpc, "rep", rep, `ZZ Rep ${rep}`);
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await signIn(context.request, email, ["sales"]);
  await context.close();
  const staff = await rpc.listStaffMembers();
  await rpc.setStaffPreferences({
    userId: staff.find((s) => s.email === email)?.id,
    defaultLocationCode: null,
    repCode: rep,
    printImmediately: false,
    accessHours: null,
  });

  const customer = await newCustomer(rpc);
  const quote = await newQuote(rpc, { quoteType: "partition", customerCode: customer.code });
  await rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });

  await page.goto(`/customers/${customer.code}`);
  const edit = await openDialog(page, "Edit", undefined, { exact: true });
  await edit.getByRole("combobox", { name: "Rep", exact: true }).click();
  await page.getByRole("option", { name: `ZZ Rep ${rep} (${rep})` }).click();
  await expect(
    edit.getByRole("checkbox", { name: /^Move \d+ open follow-ups? to / }),
  ).toBeChecked();
  await press(edit, "Save", { exact: true });
  await expect(edit).toHaveCount(0);

  await page.goto(`/crm?assignedTo=${encodeURIComponent(email)}`);
  await expect(rowWith(page, `Follow up quote ${quote.reference}`)).toBeVisible();
});

test("an item's potential value shows on the item, the item list and the customer", async ({
  page,
  rpc,
}) => {
  const customer = await newCustomer(rpc);
  const spec = await rpc.createSpec({ customerCode: customer.code, description: "ZZ potential" });

  await page.goto(`/specs/${spec.specNo}`);
  await expect(page.getByTestId("spec-potential-value")).toHaveText("Not estimated");
  await press(page, "Edit potential value");
  await page.getByRole("textbox", { name: "Potential value a year (CAD)" }).fill("48,000");
  await press(page, "Save", { exact: true });
  await expect(page.getByTestId("spec-potential-value")).toHaveText("$48,000.00");

  // A screen wide enough for the item list's potential value, which a narrower one leaves out.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/customers/${customer.code}?tab=details`);
  await expect(page.getByText("$48,000.00")).toBeVisible();
  await page.getByRole("tab", { name: /Items/ }).click();
  await says(rowWith(page, "ZZ potential"), "48,000.00");
});
