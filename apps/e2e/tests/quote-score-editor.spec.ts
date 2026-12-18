import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newQuote, openQuote } from "./quotes-helpers.ts";
import { scoreField } from "./score-helpers.ts";

/**
 * The quote editor's score editor (Trello card 50): Edit item's score editor in a dialog from
 * the Box section, its scores kept on the quote in place of the worked-out ones and shown in
 * the mill scores line, with a way back. Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

/** The mill score parts the Box section shows ("4.625 – 13.375 – 4.5625 in"). */
async function millScores(page: Page) {
  const line = page.getByText(/^Sheet [\d.]+ × [\d.]+ in/);
  await expect(line).toBeVisible();
  const m = ((await line.textContent()) ?? "").match(/Mill scores ([\d.]+(?: – [\d.]+)*) in/);
  expect(m).not.toBeNull();
  return (m?.[1] ?? "").split(" – ");
}

test("scores set in the quote's score editor show in the mill scores line and are kept", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, { quoteType: "slotted", title: "ZZ score editor" });
  await openQuote(page, quote);
  const worked = await millScores(page);
  expect(worked).toHaveLength(3);
  const [first, middle, last] = worked as [string, string, string];

  // The editor opens on the worked-out scores, which add up to the blank.
  await page.getByRole("button", { name: "Edit scores…" }).click();
  const dialog = page.getByRole("dialog", { name: "Scores" });
  await expect(dialog.getByTestId("blank-drawing")).toBeVisible();
  await expect(scoreField(dialog, "Mill scores", 2)).toHaveValue(middle);
  await expect(dialog.getByTestId("quote-mill-scores-total")).toContainText("adds up");

  // Add a score: 2″ over, until the depth score gives the 2″ back.
  await dialog.getByRole("button", { name: "Add score to Mill scores" }).click();
  await scoreField(dialog, "Mill scores", 4).fill("2");
  await expect(dialog.getByTestId("quote-mill-scores-total")).toContainText("2″ over");
  const shorter = String(Number(middle) - 2);
  await scoreField(dialog, "Mill scores", 2).fill(shorter);
  await expect(dialog.getByTestId("quote-mill-scores-total")).toContainText("adds up");
  await dialog.getByLabel(/^Line 2 at /).check();
  await dialog.getByLabel("Score notes").fill("ZZ crush the depth scores");
  await dialog.getByRole("button", { name: "Save scores" }).click();
  await expect(dialog).toBeHidden();

  // The mill scores line shows them, set by hand, and the notes are in the form.
  expect(await millScores(page)).toEqual([first, shorter, last, "2"]);
  await expect(page.getByText("Set by hand", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Score notes" })).toHaveValue(
    "ZZ crush the depth scores",
  );

  // Kept on the quote.
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  expect(await millScores(page)).toEqual([first, shorter, last, "2"]);
  await page.getByRole("button", { name: "Edit scores…" }).click();
  await expect(dialog.getByLabel(/^Line 2 at /)).toBeChecked();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // A bigger box keeps them, with a warning that they no longer add up.
  const depth = page.getByRole("textbox", { name: "Depth" });
  await depth.fill(String(Number(await depth.inputValue()) + 1));
  await expect(
    page.getByRole("status").filter({ hasText: "The scores set by hand add up to" }),
  ).toBeVisible();
  expect(await millScores(page)).toEqual([first, shorter, last, "2"]);

  // Back to the worked-out scores: they follow the sizes again.
  await page.getByRole("button", { name: "Use worked-out scores" }).click();
  await expect(page.getByText("Set by hand", { exact: true })).toHaveCount(0);
  const again = await millScores(page);
  expect(again).toHaveLength(3);
  expect(Number(again[1])).toBe(Number(middle) + 1);
});
