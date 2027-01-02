import { expect, test } from "./fixtures.ts";
import { newJob } from "./print-helpers.ts";

test.describe.configure({ timeout: 90_000 });

/** On an office laptop (1280 px) a list too wide for the screen keeps what it is read for. */
test("wide lists keep the board, and where an order is in production", async ({ page, rpc }) => {
  const { code, orderNo } = await newJob(rpc);

  await page.goto(`/specs?q=${code}`);
  await expect(page.getByRole("row").filter({ hasText: code })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Board" })).toBeVisible();

  await page.goto(`/orders?q=${code}&rep=all`);
  await expect(page.getByRole("row").filter({ hasText: String(orderNo) })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Production" })).toBeVisible();
});
