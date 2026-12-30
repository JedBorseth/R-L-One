import { expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** The dashboard, once the morning numbers have loaded. */
async function openMorningNumbers(page: Page) {
  await page.goto("/");
  const section = page.getByRole("region", { name: "Morning numbers" });
  await expect(section.getByRole("link", { name: /^Downtime, this week/ })).toBeVisible();
  return section;
}

const tiles = [
  /^On-time shipping, this week/,
  /^Downtime, this week/,
  /^Quotes won, this week/,
  /^Efficiency, last 7 days/,
  /^Revenue per labour hour, month to date/,
  /^Redo material, this week/,
];

test("the dashboard shows the morning numbers, and fits a phone and a laptop", async ({ page }) => {
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const section = await openMorningNumbers(page);
    for (const name of tiles) await expect(section.getByRole("link", { name })).toBeVisible();
    // Nothing wider than the screen: no sideways scrolling.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `sideways overflow at ${width}px`).toBeLessThanOrEqual(0);
  }

  // Downtime opens the Downtime report for this week.
  const section = await openMorningNumbers(page);
  await section.getByRole("link", { name: /^Downtime, this week/ }).click();
  await expect(page).toHaveURL(/\/reports\/downtime\?.*from=/);
  await expect(page.getByRole("heading", { level: 1, name: "Downtime" })).toBeVisible();
});

test("an admin sets the revenue target on Setup › Company and the tile measures against it", async ({
  page,
}) => {
  await page.goto("/setup/company");
  const target = page.getByLabel("Revenue per labour hour target ($)");
  await target.fill("123");
  await page.getByRole("button", { name: "Save company details" }).click();
  await expect(page.getByText("Company details saved")).toBeVisible();

  const section = await openMorningNumbers(page);
  await expect(
    section.getByRole("link", { name: /^Revenue per labour hour, month to date/ }),
  ).toContainText("Target $123.00");

  // Put it back to no target.
  await page.goto("/setup/company");
  await page.getByLabel("Revenue per labour hour target ($)").fill("");
  await page.getByRole("button", { name: "Save company details" }).click();
  await expect(page.getByText("Company details saved")).toBeVisible();
});

test("the shop floor sees hours on the morning numbers but no sales figures", async ({
  browser,
}) => {
  const floor = await pageAs(browser, ["shopfloor"]);
  const section = await openMorningNumbers(floor);
  await expect(section.getByRole("link", { name: /^Efficiency, last 7 days/ })).toBeVisible();
  await expect(section.getByRole("link", { name: /^On-time shipping/ })).toBeVisible();
  await expect(section.getByRole("link", { name: /^Quotes won/ })).toHaveCount(0);
  await expect(section.getByRole("link", { name: /^Revenue per labour hour/ })).toHaveCount(0);
  await expect(section.getByText("$")).toHaveCount(0);
  await floor.context().close();
});
