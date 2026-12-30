import { expect, test } from "@playwright/test";
import { STAFF_STATE, TEST_EMAIL } from "./auth.ts";
import { newCustomer, newQuote, openQuote, rpc, sendButton } from "./quotes-helpers.ts";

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
  await page.getByPlaceholder("Search quotes, customers, refs…").fill(quote.reference);
  const row = page.getByRole("row").filter({ hasText: quote.reference });
  await expect(row).toContainText("75%");
  await expect(page.getByTestId("weighted-pipeline")).toBeVisible();

  // Lost with a reason from the pick list: the follow-up closes, the list filters by reason.
  await openQuote(page, quote);
  await page.getByRole("button", { name: "Lost" }).click();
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
  await page.getByPlaceholder("Search quotes, customers, refs…").fill(quote.reference);
  await expect(page.getByRole("row").filter({ hasText: quote.reference })).toContainText(
    "Lead time",
  );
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
