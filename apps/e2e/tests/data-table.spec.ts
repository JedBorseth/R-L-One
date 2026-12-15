import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${Date.now().toString(36).toUpperCase().slice(-5)}${Math.floor(Math.random() * 36)
    .toString(36)
    .toUpperCase()}`;

async function openCustomers(page: Page) {
  await page.goto("/customers");
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible({
    timeout: 15_000,
  });
}

/** Adds a customer through the dialog, on a made-up tax code (an account needs one). */
async function addCustomer(page: Page, code: string, name: string) {
  const tax = await newTaxCode(page.request);
  await page.getByRole("button", { name: "New customer" }).click();
  const dialog = page.getByRole("dialog", { name: "New customer" });
  await dialog.getByLabel("Code", { exact: true }).fill(code.toLowerCase());
  await expect(dialog.getByLabel("Code", { exact: true })).toHaveValue(code);
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("combobox", { name: "Tax code" }).click();
  await page.getByRole("option", { name: tax.label, exact: true }).click();
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));
}

test("a list row is a real link, opens from the keyboard, and the list survives Back", async ({
  page,
  context,
}) => {
  const code = testCode();
  await openCustomers(page);
  await addCustomer(page, code, "ZZ Table Keys Co");
  await openCustomers(page);

  // Search and sort go into the URL (replacing the entry), so they come back after Back.
  await page.getByLabel("Search").fill(code);
  await expect(page).toHaveURL(new RegExp(`[?&]q=${code}`));
  const nameHeader = page.getByRole("columnheader", { name: "Name" });
  await expect(nameHeader).toHaveAttribute("aria-sort", "none");
  await nameHeader.getByRole("button", { name: "Name" }).click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  await expect(page).toHaveURL(/[?&]sort=name/);

  // The code is a link to the record, so Ctrl-click, middle-click and "open in new tab" work.
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toHaveCount(1);
  const link = row.getByRole("link", { name: code });
  await expect(link).toHaveAttribute("href", `/customers/${code}`);

  // Ctrl-click elsewhere on the row opens the record in a new tab and leaves the list.
  const [opened] = await Promise.all([
    context.waitForEvent("page"),
    row.getByText("ZZ Table Keys Co").click({ modifiers: ["ControlOrMeta"] }),
  ]);
  await expect(opened).toHaveURL(new RegExp(`/customers/${code}$`));
  await opened.close();
  await expect(page).toHaveURL(/\/customers\?/);

  // Tab from the search box to the row's link, then Enter opens the record.
  await page.getByLabel("Search").focus();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    if (await link.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));

  await page.goBack();
  await expect(page.getByLabel("Search")).toHaveValue(code);
  await expect(page.getByRole("columnheader", { name: "Name" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await expect(page.getByRole("row").filter({ hasText: code })).toHaveCount(1);

  // A click on the row (not on the link) still opens it.
  await page.getByRole("row").filter({ hasText: code }).getByText("ZZ Table Keys Co").click();
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));
});

test("a faceted filter survives opening a record and pressing Back", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);
  await addCustomer(page, code, "ZZ Table Filter Co");
  await openCustomers(page);

  await page.getByRole("button", { name: "Filter by Type" }).click();
  await page.getByRole("option", { name: /Customer/ }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/[?&]f=accountType/);
  await expect(page.getByRole("button", { name: "Filter by Type (1 selected)" })).toBeVisible();

  await page.getByLabel("Search").fill(code);
  await page.getByRole("row").filter({ hasText: code }).getByRole("link", { name: code }).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));

  await page.goBack();
  await expect(page.getByRole("button", { name: "Filter by Type (1 selected)" })).toBeVisible();
  await expect(page.getByLabel("Search")).toHaveValue(code);
});
