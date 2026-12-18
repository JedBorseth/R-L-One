import { type APIRequestContext, expect, type Locator, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";
import { fillScores, scoreField } from "./score-helpers.ts";

/**
 * Edit item works the blank, scores and ordered sheet out again when the box changes (the
 * quote's calculation), keeps a value typed over as manual with Recalculate (the blank: Reset
 * to calculated, its size locked until Change sheet size), and edits scores
 * a row each against the blank. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });

interface SavedSpec {
  readonly blankWidth16ths: number;
  readonly blankLength16ths: number;
  readonly millScores16ths: ReadonlyArray<number>;
  readonly crossScores16ths: ReadonlyArray<number>;
  readonly sheetDeckle16ths: number;
  readonly sheetChop16ths: number;
  readonly blankManual: boolean | null;
  readonly scoresManual: boolean | null;
  readonly sheetManual: boolean | null;
}

/** An RSC style the quote lays out, and an item of it 18 x 12 x 12 with a 1 5/8" glue flap. */
async function rscItem(
  request: APIRequestContext,
  stored: { readonly blankWidth16ths: number; readonly blankLength16ths: number },
) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Recalc ${code}` });
  const suffix = testCode(6).slice(2);
  await rpc(request, "upsertFlute", { code: `Z${suffix.slice(0, 1)}`, description: "ZZ flute" });
  const style = await rpc<{ id: number }>(request, "createStyle", {
    styleNo: `ZZ${suffix}`,
    fluteCode: `Z${suffix.slice(0, 1)}`,
    description: "ZZ regular slotted",
    dimsMode: "calculated",
    blankLayout: "rsc",
  });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ RSC ${code}`,
    styleId: style.id,
    length16ths: 18 * 16,
    width16ths: 12 * 16,
    depth16ths: 12 * 16,
    glueFlap16ths: 26,
    ...stored,
  });
  return specNo;
}

const inches16 = async (field: Locator) => {
  const v = (await field.inputValue()).trim();
  return Math.round(Number(v) * 16);
};

test("recalculates the blank, scores and sheet when the box changes", async ({ page, request }) => {
  test.setTimeout(90_000);
  // No blank yet: the calculation fills it in.
  const specNo = await rscItem(request, { blankWidth16ths: 0, blankLength16ths: 0 });
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog");
  const width = sheet.getByLabel("Blank width (in)", { exact: true });
  const length = sheet.getByLabel("Blank length (in)", { exact: true });

  // Nothing stored differs from the calculation, so it is calculated and filled in.
  await expect(sheet.getByTestId("calc-Blank")).toContainText("Calculated");
  await expect(width).not.toHaveValue("");
  await expect(sheet.getByTestId("mill-scores-total")).toContainText("adds up");
  await expect(sheet.getByTestId("cross-scores-total")).toContainText("adds up");
  await expect(sheet.getByTestId("blank-drawing")).toBeVisible();
  const w0 = await inches16(width);
  const l0 = await inches16(length);
  const firstCross = await inches16(scoreField(sheet, "Cross scores", 1));
  expect(firstCross).toBe(26);

  // Two inches longer is two panels, four inches round; a 1/8" smaller glue flap takes 1/8" off.
  await sheet.getByLabel("Length (in)", { exact: true }).fill("20");
  await sheet.getByLabel("Glue flap (in)", { exact: true }).fill("1.5");
  await expect.poll(() => inches16(length)).toBe(l0 + 64 - 2);
  await expect(scoreField(sheet, "Cross scores", 1)).toHaveValue("1.5");
  await expect(sheet.getByTestId("cross-scores-total")).toContainText("adds up");
  // An inch deeper is an inch wider.
  await sheet.getByLabel("Depth (in)", { exact: true }).fill("13");
  await expect.poll(() => inches16(width)).toBe(w0 + 16);
  await expect(sheet.getByTestId("mill-scores-total")).toContainText("adds up");

  // With no sheet recorded, the job runs on the blank times the number out.
  await sheet.getByLabel("Number out across", { exact: true }).fill("2");
  await expect(sheet.getByTestId("sheet-follows")).toContainText("the blank times the number out");

  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  const saved = await rpc<SavedSpec>(request, "getSpec", { specNo });
  expect(saved).toMatchObject({
    blankWidth16ths: w0 + 16,
    blankLength16ths: l0 + 62,
    blankManual: false,
    scoresManual: false,
    sheetManual: false,
    sheetDeckle16ths: 0,
  });
  const sum = (xs: ReadonlyArray<number>) => xs.reduce((a, b) => a + b, 0);
  expect(sum(saved.millScores16ths)).toBe(saved.blankWidth16ths);
  expect(sum(saved.crossScores16ths)).toBe(saved.blankLength16ths);
});

test("keeps a blank typed over as manual until Recalculate", async ({ page, request }) => {
  test.setTimeout(90_000);
  // A blank stored before RL One kept the flag, that differs from the calculation.
  const specNo = await rscItem(request, { blankWidth16ths: 388, blankLength16ths: 980 });
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog");
  const width = sheet.getByLabel("Blank width (in)", { exact: true });
  const length = sheet.getByLabel("Blank length (in)", { exact: true });

  // Shown as manual and left as it is, even when the box changes.
  await expect(sheet.getByTestId("calc-Blank")).toContainText("Manual");
  await expect(width).toHaveValue("24.25");
  await expect(length).toHaveValue("61.25");
  await sheet.getByLabel("Length (in)", { exact: true }).fill("19");
  await expect(sheet.getByRole("button", { name: "Reset to calculated" })).toBeVisible();
  await expect(length).toHaveValue("61.25");

  // Saved as manual, and still manual when opened again.
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  expect(await rpc<SavedSpec>(request, "getSpec", { specNo })).toMatchObject({
    blankWidth16ths: 388,
    blankLength16ths: 980,
    blankManual: true,
  });
  await page.reload();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(sheet.getByTestId("calc-Blank")).toContainText("Manual");

  // Recalculate takes the calculation, and the scores with it.
  await sheet.getByRole("button", { name: "Reset to calculated" }).click();
  await expect(sheet.getByTestId("calc-Blank")).toContainText("Calculated");
  await expect(length).not.toHaveValue("61.25");
  await sheet.getByRole("button", { name: "Recalculate scores" }).click();
  await expect(sheet.getByTestId("cross-scores-total")).toContainText("adds up");
  await expect(sheet.getByTestId("calc-Scores")).toContainText("Calculated");
  await expect(sheet.getByTestId("mill-scores-total")).toContainText("adds up");

  // Typing over it, once unlocked, makes it manual again.
  await expect(width).toHaveAttribute("readonly", "");
  await sheet.getByRole("button", { name: "Change sheet size" }).click();
  await width.fill("25");
  await expect(sheet.getByTestId("calc-Blank")).toContainText("Manual sheet size, calculated");
  await expect(sheet.getByTestId("mill-scores-total")).toContainText("short");
  await expect(sheet.getByTestId("scores-off-blank")).toContainText("blank width is now 25″");
});

test("edits scores a row each, against the blank", async ({ page, request }) => {
  test.setTimeout(90_000);
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Scores ${code}` });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ keyed blank ${code}`,
    blankWidth16ths: 24 * 16,
    blankLength16ths: 40 * 16,
  });
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog");

  await fillScores(sheet, "Mill scores", ["6", "12", "4"]);
  await expect(sheet.getByTestId("mill-scores-total")).toContainText("Total 22″ of 24″");
  await expect(sheet.getByTestId("mill-scores-total")).toContainText("2″ short");
  await sheet.getByRole("button", { name: "Add score to Mill scores" }).click();
  await scoreField(sheet, "Mill scores", 4).fill("2");
  await expect(sheet.getByTestId("mill-scores-total")).toContainText("adds up");

  // Drag the last score to the top.
  const handle = (n: number) =>
    sheet.getByRole("button", { name: `Drag score ${n} of Mill scores` });
  // Mid-screen first: a drag near the sheet's edge scrolls it, and the rows leave the pointer.
  await handle(2).evaluate((el) => el.scrollIntoView({ block: "center" }));
  const from = await handle(4).boundingBox();
  const to = await handle(1).boundingBox();
  if (!from || !to) throw new Error("No drag handles");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y - 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  // The first row lights up once the drag is over it; let go sooner and it drops nowhere.
  await expect(sheet.getByTestId("mill-scores-row").first()).toHaveClass(/ring-2/);
  await page.mouse.up();
  await expect(scoreField(sheet, "Mill scores", 1)).toHaveValue("2");
  await expect(scoreField(sheet, "Mill scores", 2)).toHaveValue("6");

  // Delete one; the total shows it no longer adds up, and save says so.
  await sheet.getByRole("button", { name: "Delete score 2 of Mill scores" }).click();
  await expect(sheet.getByTestId("mill-scores-total")).toContainText("6″ short");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet.getByRole("alert")).toContainText("The mill scores add up to 18");
  await sheet.getByRole("button", { name: "Add score to Mill scores" }).click();
  await scoreField(sheet, "Mill scores", 4).fill("6");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  const saved = await rpc<SavedSpec>(request, "getSpec", { specNo });
  expect(saved.millScores16ths).toEqual([32, 192, 64, 96]);
  // A keyed blank has no calculation, so nothing was decided about it.
  expect(saved.blankManual).toBeNull();
});
