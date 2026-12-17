import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { openCommandMenu } from "./command-menu.ts";
import { newCustomer, quoteNoOf, referenceOf, testCode } from "./quotes-helpers.ts";

/**
 * What the customer calls an item (their part number or name, e.g. BOX32): typed beside the
 * title when the quote starts, shown at a glance and in the quotes list, found by search, and
 * printed as "Your ref" under the quote number before any item exists. Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

test("a rep gives the customer's name for the item on a new quote, then finds and prints it", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const ref = `ZZBOX-${testCode(6).slice(2)}`;

  await page.goto(`/quotes/new?customer=${customer.code}`);
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(customer.name);
  await page.getByRole("textbox", { name: "Title: what is it?" }).fill("ZZ shipper");
  await page.getByRole("textbox", { name: "Customer's name for it" }).fill(ref);
  await page.getByRole("button", { name: /^Slotted boxes/ }).click();
  await expect(page).toHaveURL(/\/quotes\/\d+$/);
  const reference = await referenceOf(page);
  const quoteNo = quoteNoOf(page);

  // Beside the title in the quote details, and in the at-a-glance card at the top.
  await expect(page.getByRole("textbox", { name: "Customer's name for it" })).toHaveValue(ref);
  const glance = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "At a glance" }) });
  await expect(glance).toContainText(`${customer.name} (${customer.code})`);
  await expect(glance).toContainText("ZZ shipper");
  await expect(glance).toContainText(ref);
  await expect(glance).toContainText(/Inside size\s*12 × 9 × 13 in/);
  // The customer's copy panel no longer asks for it twice.
  const copyPanel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Customer's copy" }) });
  await expect(copyPanel.getByRole("textbox", { name: /Your ref/ })).toHaveCount(0);

  // The quotes list shows it under the title and finds the quote by it.
  await page.goto("/quotes");
  await page.getByPlaceholder(/^Search quote/).fill(ref.toLowerCase());
  const row = page.getByRole("row").filter({ hasText: reference });
  await expect(row).toContainText(`Customer ref ${ref}`);

  // ⌘K finds it too.
  const { menu, input } = await openCommandMenu(page);
  await input.fill(ref);
  await expect(
    menu.getByRole("group", { name: "Quotes" }).getByRole("option").filter({ hasText: reference }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // With no item yet, the copy prints the quote number and under it the customer's name for it.
  await page.goto(`/quotes/${quoteNo}/print`);
  const doc = page.getByRole("article", { name: "Customer quotation" });
  const refCell = doc.getByRole("table").getByRole("cell").filter({ hasText: ref });
  await expect(refCell).toContainText(reference);
});
