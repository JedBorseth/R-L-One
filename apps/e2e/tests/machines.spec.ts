import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { drawnRow } from "./long-table.ts";
import { createTestMachine } from "./print-helpers.ts";
import { testCode } from "./quotes-helpers.ts";

// Wide enough for every column: a narrower list leaves out its reference columns.
test.use({ storageState: STAFF_STATE, viewport: { width: 1920, height: 900 } });

test("adds a machine, changes it and retires it", async ({ page }) => {
  const code = testCode(6);
  // Wide enough for every column: a narrower screen leaves out the rates and sheet sizes.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/setup/machines");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Machines");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByRole("button", { name: "New machine" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Code").fill(code);
  await dialog.getByLabel("Description").fill("ZZ test gluer");
  await dialog.getByLabel("Run speed (/h)").fill("1500");
  await dialog.getByLabel("Crew").fill("3");
  await dialog.getByLabel("Labour").fill("70");
  await dialog.getByLabel("Gluer").check();
  await dialog.getByLabel("Planned on").click();
  await page.getByRole("option", { name: "Its own line on the board" }).click();
  await dialog.getByRole("button", { name: "Add machine" }).click();
  await expect(dialog).toBeHidden();

  const row = await drawnRow(page, code);
  await expect(row).toContainText("ZZ test gluer");
  await expect(row).toContainText("1,500");
  await expect(row).toContainText("Gluer");
  await expect(row).toContainText("Self");

  await row.getByRole("button", { name: `Edit ${code}` }).click();
  await expect(dialog.getByLabel("Run speed (/h)")).toHaveValue("1500");
  await dialog.getByLabel("Run speed (/h)").fill("1750");
  await dialog.getByLabel("Setup (min)").fill("45");
  await dialog.getByLabel("Width from", { exact: true }).fill("18");
  await dialog.getByLabel("Width to", { exact: true }).fill("34");
  await dialog.getByLabel("Length from", { exact: true }).fill("35");
  await dialog.getByLabel("Length to", { exact: true }).fill("94 1/2");
  await dialog.getByRole("button", { name: "Save machine" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("1,750");
  await expect(row).toContainText("45");
  await expect(row).toContainText('18–34" × 35–94.5"');

  await row.getByRole("button", { name: `Edit ${code}` }).click();
  await dialog.getByLabel("Active").uncheck();
  await dialog.getByRole("button", { name: "Save machine" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);
});

test("refuses a machine code that is taken, with the reason and the buttons in sight", async ({
  page,
}) => {
  // A laptop: the form is longer than the window, and its buttons scroll with it.
  await page.setViewportSize({ width: 1366, height: 768 });
  const code = testCode(6);
  await page.goto("/setup/machines");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const dialog = page.getByRole("dialog");
  for (const attempt of [1, 2]) {
    await page.getByRole("button", { name: "New machine" }).click();
    await dialog.getByLabel("Code").fill(code);
    await dialog.getByLabel("Description").fill(`ZZ duplicate ${attempt}`);
    await dialog.getByRole("button", { name: "Add machine" }).click();
  }
  const refusal = dialog.getByRole("alert").filter({ hasText: `Machine ${code} already exists` });
  const add = dialog.getByRole("button", { name: "Add machine" });
  const inSight = async () => {
    await expect(refusal).toBeInViewport({ ratio: 1 });
    await expect(add).toBeInViewport({ ratio: 1 });
  };
  await inSight();

  // Changed, it goes; refused again, both are back.
  await dialog.getByLabel("Description").fill("ZZ duplicate again");
  await expect(refusal).toHaveCount(0);
  await add.click();
  await inSight();
});

test("asks before a click outside throws away a half-filled machine", async ({ page }) => {
  await page.goto("/setup/machines");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  // Untouched, Escape just closes it.
  await page.getByRole("button", { name: "New machine" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Code")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "New machine" }).click();
  await dialog.getByLabel("Description").fill("ZZ half-typed slotter");
  const discard = page.getByRole("alertdialog", { name: "Discard changes?" });

  // A click on the backdrop asks; discarding closes the dialog.
  await page.mouse.click(5, 5);
  await discard.getByRole("button", { name: "Discard" }).click();
  await expect(discard).toBeHidden();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The form's own Cancel button is a deliberate choice: it closes without asking.
  await page.getByRole("button", { name: "New machine" }).click();
  await expect(dialog.getByLabel("Description")).toHaveValue("");
  await dialog.getByLabel("Description").fill("ZZ another slotter");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(discard).toHaveCount(0);
});

test("says which machines have no run speed", async ({ page }) => {
  const code = await createTestMachine(page.request, { description: "ZZ speedless gluer" });
  await page.goto("/setup/machines");
  await expect(await drawnRow(page, code)).toContainText("No speed set");
  await expect(page.getByRole("note", { name: "No speed set" })).toContainText(code);
});
