import { expect, type Locator, type Page } from "@playwright/test";
import { rowWith } from "./screen.ts";

/**
 * The row of a staff table that says `text`. A table draws its first 100 rows and the rest as it
 * is scrolled, and other tests' records can put the one a test made past them: scrolls to the end
 * of what is drawn until the row is there.
 */
export async function drawnRow(page: Page, text: string) {
  const row = rowWith(page, text);
  const count = page.getByTestId("list-count").first();
  await expect(async () => {
    if ((await row.count()) === 0 && (await count.count()) > 0) {
      await count.scrollIntoViewIfNeeded({ timeout: 1_000 });
    }
    await expect(row).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return row;
}

/**
 * A row's cell under the heading `column` of the table named `table`. Found by its heading: a
 * screen leaves columns out to fit, which moves the ones after them.
 */
export async function cellUnder(page: Page, table: string, row: Locator, column: string) {
  const headings = page.getByRole("table", { name: table, exact: true }).getByRole("columnheader");
  const at = (await headings.allTextContents()).indexOf(column);
  expect(at, `the ${column} column of ${table}`).toBeGreaterThanOrEqual(0);
  return row.getByRole("cell").nth(at);
}
