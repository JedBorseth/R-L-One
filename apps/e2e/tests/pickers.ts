import { expect, type Page } from "@playwright/test";

/** Narrows a list to one customer with its Customer filter, looked up by code or name. */
export const pickCustomer = async (page: Page, code: string, search = code) => {
  // Pages are server-rendered: opened again when the click came before the page could take it.
  await expect(async () => {
    const box = page.getByPlaceholder("Search customer name or code…");
    if (!(await box.isVisible())) {
      await page.getByRole("combobox", { name: "Customer", exact: true }).click();
    }
    await box.fill(search, { timeout: 2_000 });
    await page.getByRole("option", { name: new RegExp(code) }).click({ timeout: 5_000 });
  }).toPass({ timeout: 45_000 });
};
