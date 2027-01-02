import { expect, test } from "./fixtures.ts";
import { loaded } from "./office-helpers.ts";
import { closeWith } from "./records.ts";
import { openDialog, press, rowWith } from "./screen.ts";

test("raises a document series after confirming, and never lowers one", async ({ page }) => {
  await page.goto("/setup/sequences");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Document numbers");
  await loaded(page);

  const row = rowWith(page, "Goods received notes");
  const current = Number(await row.locator("td").nth(1).textContent());
  expect(current).toBeGreaterThan(0);

  const dialog = await openDialog(row, "Raise Goods received notes");
  await dialog.getByLabel("New next number").fill(String(current - 1 > 0 ? current - 1 : current));
  await expect(dialog.getByText("a series is never lowered")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Continue" })).toBeDisabled();

  // Ten ahead, so another test receiving goods meanwhile cannot overtake it.
  const next = current + 10;
  await dialog.getByLabel("New next number").fill(String(next));
  await press(dialog, "Continue");
  await expect(dialog.getByRole("heading")).toHaveText(`Raise Goods received notes to ${next}?`);
  await expect(dialog).toContainText("will never be used");

  await press(dialog, "Back");
  await expect(dialog.getByLabel("New next number")).toBeVisible();
  await dialog.getByLabel("New next number").fill(String(next));
  await press(dialog, "Continue");
  await closeWith(dialog, `Raise to ${next}`);
  await expect
    .poll(async () => Number(await row.locator("td").nth(1).textContent()))
    .toBeGreaterThanOrEqual(next);
});
