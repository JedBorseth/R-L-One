import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth.ts";
import { openCommandMenu } from "./command-menu.ts";
import { newCustomer, rpc } from "./quotes-helpers.ts";

/**
 * Compact view: each person turns it off or on for themselves,
 * rows get shorter, the choice holds after a reload and on another computer, and the shop-floor
 * screen ignores it. Made-up ZZ data only.
 */
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1440, height: 900 } });

/** A user of this test's own, so nobody else's screens change under them. Starts roomy. */
const signInFresh = async (page: Page, who: string) => {
  await signIn(page.request, `zz-e2e-compact-${who}@rlpackaging.ca`, ["admin"]);
  // Off, so the test sees it go on; a retry starts from the same place.
  await rpc(page.request, "setCompactView", { compact: false });
};

/** Whether the page is drawn compact, once it has settled. */
const expectCompact = async (page: Page, compact: boolean) => {
  const html = page.locator("html");
  if (compact) await expect(html).toHaveAttribute("data-density", "compact", { timeout: 20_000 });
  else await expect(html).not.toHaveAttribute("data-density", "compact", { timeout: 20_000 });
};

/** Clicks Compact view in the user menu, which shows it ticked (or not) first. */
const clickCompactView = async (page: Page, ticked: boolean) => {
  const item = page.getByRole("menuitemcheckbox", { name: "Compact view" });
  await expect(async () => {
    await page.getByTestId("user-menu").click();
    await expect(item).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(item).toBeChecked({ checked: ticked });
  await item.click();
};

const rowHeight = async (page: Page) => {
  const row = page.getByRole("row").filter({ has: page.locator("td a[data-row-link]") });
  await expect(row.first()).toBeVisible({ timeout: 20_000 });
  return (await row.first().boundingBox())?.height ?? 0;
};

test("compact view makes rows shorter and stays on, here and on another computer", async ({
  page,
  browser,
}) => {
  await signInFresh(page, "rows");
  const { code } = await newCustomer(page.request);
  const list = `/customers?q=${code}`;

  await page.goto(list);
  // This browser has no cookie yet, so it renders compact until the kept "off" arrives.
  await expectCompact(page, false);
  await expect.poll(() => rowHeight(page)).toBeGreaterThanOrEqual(40);

  const saved = page.waitForResponse(
    (r) => r.url().includes("/rpc") && (r.request().postData() ?? "").includes("setCompactView"),
  );
  await clickCompactView(page, false);
  await expectCompact(page, true);
  await saved;
  await expect.poll(() => rowHeight(page)).toBeLessThanOrEqual(30);

  await page.reload();
  await expectCompact(page, true);
  expect(await rowHeight(page)).toBeLessThanOrEqual(30);

  // Another computer knows only what the server kept.
  const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const there = await other.newPage();
    await signIn(there.request, "zz-e2e-compact-rows@rlpackaging.ca", ["admin"]);
    await there.goto(list);
    await expectCompact(there, true);
    await expect.poll(() => rowHeight(there)).toBeLessThanOrEqual(30);
  } finally {
    await other.close();
  }
});

test("the Ctrl-K menu and the user menu turn it on and off; the shop floor ignores it", async ({
  page,
}) => {
  await signInFresh(page, "menu");
  await page.goto("/customers");
  await expectCompact(page, false);
  const { menu, input } = await openCommandMenu(page);
  await input.fill("compact view");
  await expect(menu.getByRole("option", { name: "Compact view on or off" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");
  await expect(input).toBeHidden();
  await expectCompact(page, true);

  await page.goto("/floor");
  await expect(page.locator("[data-floor]")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("html")).not.toHaveAttribute("data-density", "compact");

  await page.goto("/customers");
  await expectCompact(page, true);
  await clickCompactView(page, true);
  await expectCompact(page, false);
});
