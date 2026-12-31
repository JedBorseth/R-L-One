import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { createTestMachine, rpc, testCode } from "./print-helpers.ts";

/**
 * What the item and tooling forms must not lose: a colleague's save, a sleeve's steps, what is
 * typed when a dialog closes. The colleague is the same user over the API. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });

interface SavedSpec {
  readonly specNo: string;
  readonly description: string;
  readonly length16ths: number;
  readonly blankWidth16ths: number;
  readonly blankLength16ths: number;
  readonly millScores16ths: ReadonlyArray<number>;
  readonly crossScores16ths: ReadonlyArray<number>;
  readonly qtyBreaks: ReadonlyArray<{ readonly quantity: number; readonly priceEach: number }>;
  readonly route: ReadonlyArray<{
    readonly seq: number;
    readonly machineCode: string;
    readonly operators: number;
    readonly piece: string;
  }>;
}

const getSpec = (request: APIRequestContext, specNo: string) =>
  rpc<SavedSpec>(request, "getSpec", { specNo });

/** A pending 12 x 10 x 8 item. */
async function newItem(request: APIRequestContext, design: Record<string, unknown> = {}) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Item forms ${code}` });
  const { specNo } = await rpc<SavedSpec>(request, "createSpec", {
    customerCode: code,
    description: `ZZ carton ${code}`,
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
    ...design,
  });
  return { code, specNo };
}

async function newDie(request: APIRequestContext, fields: Record<string, unknown> = {}) {
  const number = `ZZ-${testCode("", 6)}`;
  const { id } = await rpc<{ id: number }>(request, "createTooling", {
    kind: "die",
    number,
    description: "ZZ tray die",
    ...fields,
  });
  return { id, number };
}

async function openEdit(page: Page, specNo: string) {
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByLabel("Length (in)", { exact: true })).toBeVisible();
  return sheet;
}

test("an item saved by a colleague while it is open keeps their change and mine", async ({
  page,
  request,
}) => {
  const { specNo } = await newItem(request);
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 500, priceEach: 1 }] });

  const sheet = await openEdit(page, specNo);
  await sheet.getByLabel("Description").fill("ZZ carton, my words");
  await rpc(request, "updateSpecVersion", { specNo, length16ths: 224 });
  // Their length comes into the form beside what was typed.
  await expect(sheet.getByLabel("Length (in)", { exact: true })).toHaveValue("14", {
    timeout: 30_000,
  });
  await expect(sheet.getByLabel("Description")).toHaveValue("ZZ carton, my words");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  expect(await getSpec(request, specNo)).toMatchObject({
    length16ths: 224,
    description: "ZZ carton, my words",
  });

  // Both changed its price breaks: neither goes until somebody says which.
  await page.getByRole("button", { name: "Edit price breaks" }).click();
  const breaks = page.getByRole("dialog");
  await breaks.getByLabel("Break 1 price").fill("2");
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [
      { quantity: 500, priceEach: 1 },
      { quantity: 1000, priceEach: 0.5 },
    ],
  });
  const notice = breaks.getByRole("alert").filter({ hasText: "Someone else saved this" });
  await expect(notice).toContainText("Price breaks: theirs is 500 at 1, 1000 at 0.5", {
    timeout: 30_000,
  });
  await breaks.getByRole("button", { name: "Save breaks" }).click();
  await expect(breaks).toContainText("yours was not saved");
  expect((await getSpec(request, specNo)).qtyBreaks).toHaveLength(2);
  await expect(breaks.getByLabel("Break 1 price")).toHaveValue("2");
  await notice.getByRole("button", { name: "Use theirs" }).click();
  await expect(breaks.getByLabel("Break 2 price")).toHaveValue("0.5");
});

test("a laminated item's step still makes the sleeve after it moves, and its figures are checked", async ({
  page,
  request,
}) => {
  const outer = await createTestMachine(request, { description: "ZZ outer", runSpeed: 1000 });
  const sleeve = await createTestMachine(request, { description: "ZZ sleeve", runSpeed: 1000 });
  const { specNo } = await newItem(request, { innerSleeve: true });
  await rpc(request, "setSpecRoute", {
    specNo,
    route: [
      { seq: 10, machineCode: outer, piece: "outer" },
      { seq: 20, machineCode: sleeve, piece: "inner" },
    ],
  });

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit route" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Move step 2 up" }).click();
  const save = dialog.getByRole("button", { name: "Save route" });

  await dialog.getByLabel("Step 1 operators").fill("2.5");
  await save.click();
  // The box itself refuses half an operator, and nothing is saved around it.
  await expect(page.getByRole("alert").filter({ hasText: "Enter a whole number" })).toBeVisible();
  await dialog.getByLabel("Step 1 operators").fill("2");
  await dialog.getByLabel("Step 1 run speed").fill("0");
  await save.click();
  await expect(dialog).toContainText("the run speed is above 0");
  await dialog.getByLabel("Step 1 run speed").fill("900");
  await save.click();
  await expect(dialog).toBeHidden();

  const { route } = await getSpec(request, specNo);
  expect(route.map((op) => [op.machineCode, op.piece])).toEqual([
    [sleeve, "inner"],
    [outer, "outer"],
  ]);
  expect(route[0]?.operators).toBe(2);
});

test("an item's description can't be emptied", async ({ page, request }) => {
  const { specNo } = await newItem(request);
  const sheet = await openEdit(page, specNo);
  await sheet.getByLabel("Description").fill(" ");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toContainText("Describe the product");
});

test("an item's form stays open while it saves, so a refusal is seen", async ({
  page,
  request,
}) => {
  const { specNo } = await newItem(request);
  const sheet = await openEdit(page, specNo);

  // The answer is held back: Escape does nothing until it comes, so a refusal is seen.
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  let asked = false;
  await page.route("**/rpc/**", async (route) => {
    if (route.request().postData()?.includes('"updateSpecVersion"')) {
      asked = true;
      await held;
    }
    await route.continue();
  });
  await sheet.getByLabel("Description").fill("ZZ carton, renamed");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => asked).toBe(true);
  // Someone else changes the design before the save arrives, so the save is refused.
  await rpc(request, "updateSpecVersion", { specNo, altRef: "ZZ-THEIRS" });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(sheet).toBeVisible();
  answer();
  await expect(sheet.getByRole("alert")).toBeVisible();
  await expect(sheet.getByLabel("Description")).toHaveValue("ZZ carton, renamed");
});

test("a die number typed past another die's leaves that die's size behind", async ({
  page,
  request,
}) => {
  // The second number starts with the whole of the first.
  const sized = await newDie(request, { width16ths: 288, length16ths: 360, numberUp: 4 });
  const longer = `${sized.number}2`;
  await rpc(request, "createTooling", { kind: "die", number: longer, description: "ZZ no size" });
  const { specNo } = await newItem(request, { dieCut: true });

  const sheet = await openEdit(page, specNo);
  const number = sheet.getByLabel("Die number");
  const width = sheet.getByLabel("Finished size width (in)");
  await number.fill(sized.number);
  await expect(width).toHaveValue("18");
  await number.press("End");
  await number.pressSequentially("2");
  await expect(number).toHaveValue(longer);
  await expect(width).toHaveValue("");
});

test("a die number typed before the die register has loaded still takes the die's size", async ({
  page,
  request,
}) => {
  const die = await newDie(request, { width16ths: 288, length16ths: 360, numberUp: 4 });
  const { specNo } = await newItem(request, { dieCut: true });
  let arrive = () => {};
  const typed = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (route.request().postData()?.includes('"listTooling"')) await typed;
    await route.continue();
  });

  const sheet = await openEdit(page, specNo);
  await sheet.getByLabel("Die number").fill(die.number);
  await expect(sheet.getByLabel("Finished size width (in)")).toHaveValue("");
  arrive();
  await expect(sheet.getByLabel("Finished size width (in)")).toHaveValue("18");
});

test("an item changed from a box to a pad loses the box's blank and scores", async ({
  page,
  request,
}) => {
  const suffix = testCode("", 6).slice(2);
  const flute = `Z${suffix.slice(0, 1)}`;
  await rpc(request, "upsertFlute", { code: flute, description: "ZZ flute" });
  const style = (name: string, blankLayout: string) =>
    rpc<{ id: number }>(request, "createStyle", {
      styleNo: `ZZ${name}${suffix}`,
      fluteCode: flute,
      description: `ZZ ${blankLayout}`,
      dimsMode: "calculated",
      blankLayout,
    });
  const box = await style("B", "rsc");
  await style("P", "pad");
  const { specNo } = await newItem(request, { styleId: box.id });

  const sheet = await openEdit(page, specNo);
  await expect(sheet.getByTestId("mill-scores-total")).toContainText("adds up");
  await sheet.getByLabel("Style and flute").click();
  await page.getByRole("option", { name: new RegExp(`ZZP${suffix}`) }).click();
  await expect(sheet.getByLabel("Blank width (in)", { exact: true })).toHaveValue(/^1[02]$/);
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  const saved = await getSpec(request, specNo);
  expect([saved.blankWidth16ths, saved.blankLength16ths].sort()).toEqual([160, 192]);
  expect([...saved.millScores16ths, ...saved.crossScores16ths]).toEqual([]);
});

test("a die retired while its form was open stays retired, and Needs repair asks before it drops typing", async ({
  page,
  request,
}) => {
  const die = await newDie(request);
  await page.goto("/tooling/dies");
  await page.getByLabel("Search").fill(die.number);
  const row = page.getByRole("row").filter({ hasText: die.number });
  await row.getByRole("button", { name: "Edit" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: `Edit ${die.number}` });
  await dialog.getByLabel("Made by").fill("ZZ die maker");

  await dialog.getByRole("button", { name: `${die.number} needs repair` }).click();
  const discard = page.getByRole("alertdialog");
  await expect(discard).toContainText("Discard changes?");
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog.getByLabel("Made by")).toHaveValue("ZZ die maker");

  await rpc(request, "retireTooling", { id: die.id, note: "ZZ rule broken" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  const { condition } = await rpc<{ condition: string }>(request, "getTooling", { id: die.id });
  expect(condition).toBe("retired");
});

test("an archived item offers no sample", async ({ page, request }) => {
  const { specNo } = await newItem(request);
  await page.goto(`/specs/${specNo}?tab=samples`);
  const panel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Samples", exact: true }),
  });
  await expect(panel.getByRole("button", { name: "New sample" })).toBeVisible();
  await rpc(request, "archiveSpec", { specNo, archived: true });
  await page.reload();
  await expect(panel).toContainText("No samples.");
  await expect(panel.getByRole("button", { name: "New sample" })).toHaveCount(0);
});
