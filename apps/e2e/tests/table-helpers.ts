import { expect, type Page } from "@playwright/test";

/** Brings back the columns a table left out to fit; more can be left out when some come back. */
export const showEveryColumn = (page: Page) =>
  expect(async () => {
    const leftOut = page.getByRole("button", { name: "Show them" });
    if ((await leftOut.count()) > 0) await leftOut.first().click({ timeout: 1000 });
    await expect(leftOut).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
