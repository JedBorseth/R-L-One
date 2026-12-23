import { expect, type Locator, type Page } from "@playwright/test";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Chooses the customer of the open "New manual invoice" dialog, and waits for its list to
 * close: a list still fading out can take the focus back as the next picker opens.
 */
export async function chooseInvoiceCustomer(page: Page, dialog: Locator, code: string) {
  const search = page.getByPlaceholder("Search customer name or code…");
  await dialog.getByRole("combobox", { name: "Customer" }).click();
  await search.fill(code);
  await page.getByRole("option", { name: new RegExp(escapeRegExp(code)) }).click();
  await expect(search).toBeHidden();
  await expect(dialog.getByRole("combobox", { name: "Part or charge, line 1" })).toBeVisible();
}

/**
 * Picks the part or charge item `text` names for a line of the open "New manual invoice"
 * dialog. On a busy machine the list can close as it opens, while the customer's lines are
 * still settling, so it opens it again until the line shows what was picked.
 */
export async function pickInvoiceLineItem(page: Page, dialog: Locator, text: string, line = 1) {
  const trigger = dialog.getByRole("combobox", { name: `Part or charge, line ${line}` });
  const search = page.getByPlaceholder("Search part no., charge or description…");
  await expect(async () => {
    if (!(await search.isVisible())) await trigger.click();
    await search.fill(text);
    await page
      .getByRole("option", { name: new RegExp(escapeRegExp(text)) })
      .click({ timeout: 5_000 });
    await expect(search).toBeHidden({ timeout: 2_000 });
    await expect(trigger).toContainText(text, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}
