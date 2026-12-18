import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newQuote, openQuote } from "./quotes-helpers.ts";

/**
 * The quote editor's Box section for a slotted box: each size shows the other way round (ID or
 * OD) under its input, and the sheet to order with its mill scores sits beside Score notes.
 * Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

/** The converted size under an input, read without its screen-reader words ("12.3125"). */
async function under(page: Page, words: string) {
  const hint = page.getByText(new RegExp(`^${words} \\d`));
  await expect(hint).toBeVisible();
  return ((await hint.textContent()) ?? "").replace(words, "").trim();
}

test("a box shows its sizes the other way round, and the sheet with its mill scores", async ({
  page,
  request,
}) => {
  const quote = await newQuote(request, { quoteType: "slotted", title: "ZZ box sizes" });
  await openQuote(page, quote);
  const length = page.getByRole("textbox", { name: "Length" });
  const sizesAre = page.getByRole("combobox", { name: "Sizes are" });

  // The glue tab follows the depth, then how the sizes are typed.
  await expect(sizesAre).toBeVisible();
  const labels = await page.locator("label").allTextContents();
  const at = (label: string) => labels.indexOf(label);
  expect(at("Depth")).toBeGreaterThan(at("Width"));
  expect(at("Glue tab")).toBe(at("Depth") + 1);
  expect(at("Sizes are")).toBe(at("Glue tab") + 1);

  // Typed as inside sizes: the outside ones show under them, bigger by the board.
  await length.fill("12");
  await page.getByRole("textbox", { name: "Width" }).fill("9");
  await page.getByRole("textbox", { name: "Depth" }).fill("13");
  await expect(sizesAre).toHaveValue("ID");
  const outsideLength = await under(page, "Outside length");
  expect(Number(outsideLength)).toBeGreaterThan(12);
  expect(Number(await under(page, "Outside width"))).toBeGreaterThan(9);
  expect(Number(await under(page, "Outside depth"))).toBeGreaterThan(13);

  // The sheet to order and its mill scores, which add up to the sheet's width.
  const sheet = page.getByText(/^Sheet [\d.]+ × [\d.]+ in/);
  await expect(sheet).toBeVisible();
  const text = (await sheet.textContent()) ?? "";
  // The score editor's links ("· Edit scores…") follow the mill scores on the same line.
  const m = text.match(
    /^Sheet ([\d.]+) × ([\d.]+) in\s*Mill scores ([\d.]+(?: – [\d.]+)+) in(?: · .*)?$/,
  );
  expect(m, text).not.toBeNull();
  const scores = (m?.[3] ?? "").split(" – ").map(Number);
  expect(scores).toHaveLength(3);
  expect(scores.reduce((a, b) => a + b, 0)).toBeCloseTo(Number(m?.[1]), 4);
  // The inside/outside lines it replaces are gone.
  await expect(page.getByText(/^Inside 12 × 9 × 13 in/)).toHaveCount(0);

  // Typed as outside sizes: the same box, with its inside sizes under them.
  await sizesAre.selectOption("OD");
  await expect(length).toHaveValue(outsideLength);
  await expect(page.getByText("Inside length 12", { exact: true })).toBeVisible();
  await expect(page.getByText("Inside width 9", { exact: true })).toBeVisible();
  await expect(page.getByText("Inside depth 13", { exact: true })).toBeVisible();
  await expect(sheet).toContainText(`Sheet ${m?.[1]} × ${m?.[2]} in`);
});
