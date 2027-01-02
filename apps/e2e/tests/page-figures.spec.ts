import type { Page } from "@playwright/test";
import { pageAs } from "./auth.ts";
import { expect, SIGNED_OUT, test } from "./fixtures.ts";

test.use({ storageState: SIGNED_OUT });

/** Presses Hide figures. The page is server-rendered: retry until the click lands after hydration. */
async function hideFigures(page: Page) {
  const hide = page.getByRole("button", { name: "Hide figures" });
  const show = page.getByRole("button", { name: "Show figures" });
  await expect(async () => {
    if (await hide.isVisible()) await hide.click();
    await expect(show).toHaveAttribute("aria-expanded", "false", { timeout: 1000 });
  }).toPass();
}

test("figures hidden on one list page stay hidden there, and only there", async ({ browser }) => {
  // Five page loads, each compiled on its first visit to a cold dev server.
  test.slow();
  // A fresh browser of its own, so the choice never reaches another test.
  const page = await pageAs(browser, ["admin"]);
  const figures = page.getByText("Overdue lines", { exact: true });

  await page.goto("/orders");
  await expect(figures).toBeVisible();
  const search = page.getByPlaceholder("Search orders, customers, POs…");
  await expect(search).toBeVisible();
  const before = (await search.boundingBox())?.y ?? 0;

  await hideFigures(page);
  await expect(figures).toBeHidden();
  // The list moves up into the space (the tiles are one short row in compact view).
  expect((await search.boundingBox())?.y).toBeLessThan(before - 40);

  // Still hidden after a reload, in the page the server sends and once its scripts have run.
  const summaryCalls: string[] = [];
  page.on("request", (request) => {
    if ((request.postData() ?? "").includes('"orderBookSummary"')) summaryCalls.push(request.url());
  });
  const reloaded = await page.reload();
  const html = (await reloaded?.text()) ?? "";
  expect(html).toContain("Show figures");
  expect(html).not.toContain("Hide figures");
  await expect(search).toBeVisible();
  await expect(page.getByRole("button", { name: "Show figures" })).toBeVisible();
  await expect(figures).toBeHidden();
  // Nothing on the page needs the figures' query, so it was not asked for.
  expect(summaryCalls).toHaveLength(0);

  // Another page still shows its own.
  await page.goto("/purchasing");
  await expect(page.getByText("Due this week", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hide figures" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );

  // Back on sales orders, they can be shown again, and that is remembered too.
  await page.goto("/orders");
  const show = page.getByRole("button", { name: "Show figures" });
  await expect(async () => {
    if (await show.isVisible()) await show.click();
    await expect(figures).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.reload();
  await expect(figures).toBeVisible();
  await page.context().close();
});
