import { expect, type Page } from "@playwright/test";

/**
 * The row of a staff table that says `text`. A table draws its first 100 rows and the rest as it
 * is scrolled, and other tests' records can put the one a test made past them: scrolls to the end
 * of what is drawn until the row is there.
 */
export async function drawnRow(page: Page, text: string) {
  const row = page.getByRole("row").filter({ hasText: text });
  const count = page.getByTestId("list-count").first();
  await expect(async () => {
    if ((await row.count()) === 0 && (await count.count()) > 0) {
      await count.scrollIntoViewIfNeeded({ timeout: 1_000 });
    }
    await expect(row).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return row;
}
