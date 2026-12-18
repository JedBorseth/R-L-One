import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newQuote, openQuote, rpc } from "./quotes-helpers.ts";

/**
 * The quote's score editor keeps the blank's width and length locked until Change sheet size
 * (Trello card 52). A size typed there redraws the blank, warns when the scores no longer add
 * up, saves as a manual sheet size with the calculated one beside it, is kept in the quote's
 * history, and Reset to calculated goes back. Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

/** The sheet size the Box section shows ("Sheet 22.5625 × 44.25 in"), as [width, length]. */
async function sheetSize(page: Page) {
  const line = page.getByText(/^Sheet [\d.]+ × [\d.]+ in/);
  await expect(line).toBeVisible();
  const m = ((await line.textContent()) ?? "").match(/^Sheet ([\d.]+) × ([\d.]+) in/);
  expect(m).not.toBeNull();
  return [m?.[1] ?? "", m?.[2] ?? ""] as const;
}

test("the sheet size is locked until unlocked, saves as manual, and resets", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, { quoteType: "slotted", title: "ZZ sheet size" });
  await openQuote(page, quote);
  const [width, length] = await sheetSize(page);
  const wider = String(Number(width) + 0.5);

  // Locked: the width and length are there to read, not to type over.
  await page.getByRole("button", { name: "Edit scores…" }).click();
  const dialog = page.getByRole("dialog", { name: "Scores and sheet size" });
  const widthField = dialog.getByLabel("Blank width (in)", { exact: true });
  await expect(widthField).toHaveValue(width);
  await expect(widthField).toHaveAttribute("readonly", "");
  await expect(dialog.getByTestId("calc-Blank")).toContainText("Calculated");

  // Unlocked, a wider blank redraws to scale, and the mill scores no longer add up to it.
  await dialog.getByRole("button", { name: "Change sheet size" }).click();
  await widthField.fill(wider);
  await expect(dialog.getByTestId("blank-drawing")).toHaveAttribute(
    "aria-label",
    new RegExp(`^Blank ${wider}″ by ${length}″`),
  );
  await expect(dialog.getByTestId("scores-off-blank")).toContainText(
    `Mill scores total ${width}″, blank width is now ${wider}″`,
  );
  await expect(dialog.getByTestId("quote-mill-scores-total")).toContainText("0.5″ short");
  await expect(dialog.getByTestId("calc-Blank")).toContainText(
    `Manual sheet size, calculated ${width} × ${length}`,
  );
  await dialog.getByRole("button", { name: "Save scores" }).click();
  await expect(dialog).toBeHidden();

  // The Box section orders the new size, marked manual, and warns about the scores.
  expect(await sheetSize(page)).toEqual([wider, length]);
  await expect(page.getByTestId("manual-sheet-size")).toHaveText(
    `Manual sheet size, calculated ${width} × ${length}`,
  );
  await expect(
    page.getByRole("status").filter({ hasText: `blank width is now ${wider} in` }),
  ).toBeVisible();

  // Kept on the quote, and in its history: who and when.
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await page.reload();
  expect(await sheetSize(page)).toEqual([wider, length]);
  const saved = await rpc<{
    events: ReadonlyArray<{ action: string; note: string; createdByName: string | null }>;
  }>(request, "getQuote", { quoteNo: quote.quoteNo });
  const event = saved.events.find((e) => e.action === "sheet_size");
  expect(event?.note).toBe(`Sheet size set by hand: ${wider} × ${length} in`);
  expect(event?.createdByName).toBeTruthy();

  // Reset to calculated: the blank follows the sizes again.
  await page.getByRole("button", { name: "Reset to calculated" }).click();
  await expect(page.getByTestId("manual-sheet-size")).toHaveCount(0);
  expect(await sheetSize(page)).toEqual([width, length]);
});
