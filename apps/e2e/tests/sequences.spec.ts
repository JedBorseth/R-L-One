import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

test("raises a document series after confirming, and never lowers one", async ({ page }) => {
  await page.goto("/setup/sequences");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Document numbers");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  const row = page.getByRole("row").filter({ hasText: "Goods received notes" });
  const current = Number(await row.locator("td").nth(1).textContent());
  expect(current).toBeGreaterThan(0);

  await row.getByRole("button", { name: "Raise Goods received notes" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("New next number").fill(String(current - 1 > 0 ? current - 1 : current));
  await expect(dialog.getByText("a series is never lowered")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Continue" })).toBeDisabled();

  // Ten ahead, so another test receiving goods meanwhile cannot overtake it.
  const next = current + 10;
  await dialog.getByLabel("New next number").fill(String(next));
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("heading")).toHaveText(`Raise Goods received notes to ${next}?`);
  await expect(dialog).toContainText("will never be used");

  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByLabel("New next number")).toBeVisible();
  await dialog.getByLabel("New next number").fill(String(next));
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: `Raise to ${next}` }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => Number(await row.locator("td").nth(1).textContent()))
    .toBeGreaterThanOrEqual(next);
});
