import type { Locator, Page } from "@playwright/test";
import { signIn } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { newJob } from "./print-helpers.ts";
import { newQuote, openQuote, openQuoteTab } from "./quotes-helpers.ts";

test.describe.configure({ timeout: 90_000 });

/**
 * A session that ended while somebody typed sent them to the sign-in page as they saved, and what
 * they had typed was gone. They sign in over the page instead, and the save goes through.
 */
async function signInOver(page: Page) {
  const asked = page.getByRole("alertdialog", { name: "You were signed out" });
  await expect(asked).toContainText("What you typed is still on this page");
  const opened = page.waitForEvent("popup");
  await asked.getByRole("link", { name: "Sign in" }).click();
  const popup = await opened;
  await expect(popup.getByText("Sign in to RL One")).toBeVisible();
  // Microsoft's sign-in, which the tests can't use, comes back to the same address.
  await signIn(page.request);
  const closed = popup.waitForEvent("close");
  await popup.goto("/sign-in?redirect=%2Fsigned-in").catch(() => undefined);
  await closed;
  await expect(asked).toHaveCount(0);
}

/**
 * Presses `button` once the session has ended, and signs in over the page. A call the page makes
 * by itself (saying who is editing it) may be refused first: then they are asked before the
 * button can be pressed, and the press goes through after they are back.
 */
async function pressSignedOut(page: Page, button: Locator) {
  await page.context().clearCookies();
  await Promise.all([button.click(), signInOver(page)]);
}

test("an order being entered is saved once its person signs in again", async ({ page, rpc }) => {
  const { code } = await newJob(rpc);
  await page.goto("/orders/new");
  await page.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await page.getByRole("option", { name: new RegExp(code) }).click();
  await page.getByLabel("Customer PO").fill("ZZPO-SIGNED-OUT");
  await expect(page.getByPlaceholder("Search customer name or code…")).toBeHidden();
  await page.getByRole("button", { name: "Add line" }).click();
  await page
    .getByPlaceholder("Item, part number, their reference or description…")
    .fill("ZZ printed carton");
  await page.getByRole("option").filter({ hasText: "ZZ printed carton" }).first().click();
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await line.getByLabel("Quantity", { exact: true }).fill("500");
  await line.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(12));
  await expect(line.getByLabel("Price each")).toHaveValue("1.5");

  await pressSignedOut(page, page.getByRole("button", { name: "Enter order" }));

  const heading = page.getByRole("heading", { level: 1, name: /Order \d+ entered/ });
  await expect(heading).toBeVisible();
  const orderNo = Number(/\d+/.exec((await heading.textContent()) ?? "")?.[0]);
  expect(await rpc.getSalesOrder({ orderNo })).toMatchObject({
    customerPo: "ZZPO-SIGNED-OUT",
    lines: [{ quantity: 500 }],
  });
});

test("a quote being written and a comment are saved once their person signs in again", async ({
  page,
  rpc,
}) => {
  const quote = await newQuote(rpc, { quoteType: "partition" });
  await openQuote(page, quote);
  const title = page.getByRole("textbox", { name: "Title: what is it?" });
  await title.fill("ZZ typed before the session ended");
  await pressSignedOut(page, page.getByRole("button", { name: /^Save\b/ }));
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await expect(title).toHaveValue("ZZ typed before the session ended");

  const thread = await openQuoteTab(page, "Comments");
  await thread.getByRole("combobox", { name: "Add a comment" }).fill("ZZ said after lunch");
  await pressSignedOut(page, thread.getByRole("button", { name: "Comment", exact: true }));
  await expect(thread.getByRole("list", { name: "Comments" })).toContainText("ZZ said after lunch");
});
