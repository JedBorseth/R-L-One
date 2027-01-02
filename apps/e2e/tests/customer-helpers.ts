import { expect, type Page } from "@playwright/test";
import { choose, fillIn, openDialog } from "./screen.ts";

/** The customer list and a customer's record, as staff go through them. */

/**
 * Opens the customer list and waits until it has loaded. The list renders only in the browser, so
 * once it shows, React has hydrated and the buttons work.
 */
export async function openCustomers(page: Page) {
  await page.goto("/customers");
  await expect(
    page.getByRole("table").or(page.getByText("No customers yet")).first(),
  ).toBeVisible();
}

/** Opens New customer from the list, and fills in its code, its name and, if given, its tax code. */
export async function newCustomerForm(page: Page, code: string, name: string, taxLabel?: string) {
  await openCustomers(page);
  const dialog = await openDialog(page, "New customer", "New customer");
  await fillIn(dialog, { Code: code, Name: name }, { exact: true });
  if (taxLabel) await choose(dialog, "Tax code", taxLabel, { exact: true });
  return dialog;
}

/** Opens the Delivery addresses tab of a customer's record, and returns what it shows. */
export async function openAddresses(page: Page, code: string) {
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  return page.getByRole("tabpanel");
}
