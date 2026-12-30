import { expect, test } from "@playwright/test";
import { STAFF_STATE, signIn, TEST_EMAIL } from "./auth.ts";
import {
  newCustomer,
  newQuote,
  openQuote,
  pickStatus,
  rpc,
  sendButton,
  testCode,
} from "./quotes-helpers.ts";

/**
 * CRM around quotes and specs (go-live questionnaire S4): a follow-up task when a quote is
 * sent, the win chance and weighted pipeline, lost reasons, and a spec's potential value.
 * Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

test("a sent quote raises a follow-up, carries a win chance and is reported by lost reason", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ CRM",
  });
  await openQuote(page, quote);

  // The win chance is set on its own, before or after sending.
  await page.getByRole("combobox", { name: "Win chance" }).click();
  await page.getByRole("option", { name: "75%", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Win chance" })).toContainText("75%");

  await sendButton(page).click();
  const send = page.getByRole("dialog", { name: `Send quote ${quote.reference}` });
  await send.getByRole("textbox", { name: "Sent to" }).fill("zz.buyer@example.com");
  await send.getByRole("button", { name: "Mark sent" }).click();
  await expect(send).toHaveCount(0);
  await expect(page.getByText(/Follow-up due .* for /)).toBeVisible();

  // The follow-up is on the author's CRM list, linked to the quote, with the rating.
  await page.goto(`/crm?assignedTo=${encodeURIComponent(TEST_EMAIL)}`);
  const task = page.getByRole("row").filter({ hasText: `Follow up quote ${quote.reference}` });
  await expect(task.getByRole("link", { name: quote.reference })).toBeVisible();
  await expect(task).toContainText("75%");

  // The quote list shows the rating, and the pipeline weighs open quotes by it. A screen wide
  // enough for the win chance, which a narrower one leaves out to fit.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/quotes?tab=sent");
  await page.getByPlaceholder("Search quotes, customers, refs, dies, notes…").fill(quote.reference);
  const row = page.getByRole("row").filter({ hasText: quote.reference });
  await expect(row).toContainText("75%");
  await expect(page.getByTestId("weighted-pipeline")).toBeVisible();

  // Lost with a reason from the pick list: the follow-up closes, the list filters by reason.
  await openQuote(page, quote);
  await pickStatus(page, quote.reference, "Lost");
  const lost = page.getByRole("dialog", { name: `Mark quote ${quote.reference} lost` });
  await lost.getByRole("combobox", { name: "Why did we lose it?" }).click();
  await page.getByRole("option", { name: "Lead time", exact: true }).click();
  await lost.getByRole("button", { name: "Mark lost" }).click();
  await expect(lost).toHaveCount(0);
  await expect(page.getByText(/This quote is lost \(Lead time\)/)).toBeVisible();
  await expect(page.getByText(/Follow-up due/)).toHaveCount(0);

  await page.goto("/quotes?tab=lost");
  const reasons = page.getByRole("navigation", { name: "Lost by reason" });
  await reasons.getByRole("button", { name: /^Lead time \d+$/ }).click();
  await expect(page).toHaveURL(/reason=LEADTIME/);
  await page.getByPlaceholder("Search quotes, customers, refs, dies, notes…").fill(quote.reference);
  await expect(page.getByRole("row").filter({ hasText: quote.reference })).toContainText(
    "Lead time",
  );
});

test("completing a quote's follow-up says what came of the quote", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const sentQuote = async (title: string) => {
    const quote = await newQuote(request, {
      quoteType: "partition",
      customerCode: customer.code,
      title,
    });
    await rpc(request, "sendQuote", { quoteNo: quote.quoteNo, recipients: [] });
    return quote;
  };
  const lost = await sentQuote("ZZ outcome lost");
  const won = await sentQuote("ZZ outcome won");

  const complete = async (reference: string, outcome: RegExp) => {
    await page.goto(`/customers/${customer.code}?tab=tasks`);
    const task = page.getByRole("row").filter({ hasText: `Follow up quote ${reference}` });
    await task.getByRole("button", { name: /^Task actions/ }).click();
    await page.getByRole("menuitem", { name: "Complete" }).click();
    const dialog = page.getByRole("dialog", { name: "Complete task" });
    await dialog.getByRole("combobox", { name: "Then" }).click();
    await page.getByRole("option", { name: outcome }).click();
    return dialog;
  };

  const losing = await complete(lost.reference, /^Mark the quote lost/);
  await losing.getByRole("combobox", { name: "Lost reason" }).click();
  await page.getByRole("option", { name: "Lead time" }).click();
  await losing.getByRole("button", { name: "Complete task" }).click();
  await expect(losing).toHaveCount(0);
  await openQuote(page, lost);
  await expect(page.getByText(/This quote is lost \(Lead time/)).toBeVisible();

  // Won needs what only converting asks for, so the quote opens on that dialog.
  const winning = await complete(won.reference, /^Won: convert/);
  await winning.getByRole("button", { name: "Complete task" }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${won.quoteNo}`));
  await expect(page.getByRole("dialog", { name: /Convert/ })).toBeVisible({ timeout: 30_000 });
});

test("a new rep is offered the account's open follow-ups", async ({ page, request, browser }) => {
  // A sales user of this test's own, who is the rep.
  const rep = testCode();
  const email = `zz-e2e-rep-${rep.toLowerCase()}@rlpackaging.ca`;
  await rpc(request, "upsertReferenceCode", {
    kind: "rep",
    code: rep,
    description: `ZZ Rep ${rep}`,
  });
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await signIn(context.request, email, ["sales"]);
  await context.close();
  const staff = await rpc<ReadonlyArray<{ id: string; email: string }>>(
    request,
    "listStaffMembers",
    null,
  );
  await rpc(request, "setStaffPreferences", {
    userId: staff.find((s) => s.email === email)?.id,
    defaultLocationCode: null,
    repCode: rep,
    printImmediately: false,
    accessHours: null,
  });

  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "partition", customerCode: customer.code });
  await rpc(request, "sendQuote", { quoteNo: quote.quoteNo, recipients: [] });

  await page.goto(`/customers/${customer.code}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog");
  await edit.getByRole("combobox", { name: "Rep", exact: true }).click();
  await page.getByRole("option", { name: `ZZ Rep ${rep} (${rep})` }).click();
  await expect(
    edit.getByRole("checkbox", { name: /^Move \d+ open follow-ups? to / }),
  ).toBeChecked();
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).toHaveCount(0);

  await page.goto(`/crm?assignedTo=${encodeURIComponent(email)}`);
  await expect(
    page.getByRole("row").filter({ hasText: `Follow up quote ${quote.reference}` }),
  ).toBeVisible({ timeout: 30_000 });
});

test("an item's potential value shows on the item, the item list and the customer", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer.code,
    description: "ZZ potential",
  });

  await page.goto(`/specs/${spec.specNo}`);
  await expect(page.getByTestId("spec-potential-value")).toHaveText("Not estimated");
  await page.getByRole("button", { name: "Edit potential value" }).click();
  await page.getByRole("textbox", { name: "Potential value a year (CAD)" }).fill("48,000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("spec-potential-value")).toHaveText("$48,000.00");

  // A screen wide enough for the item list's potential value, which a narrower one leaves out.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/customers/${customer.code}?tab=details`);
  await expect(page.getByText("$48,000.00")).toBeVisible();
  await page.getByRole("tab", { name: /Items/ }).click();
  await expect(page.getByRole("row").filter({ hasText: "ZZ potential" })).toContainText(
    "48,000.00",
  );
});
