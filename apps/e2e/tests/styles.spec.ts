import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * The styles screens: adding a style, changing it and setting its standard route. Each test
 * makes its own ZZ flute and machines and retires them, and its style, afterwards.
 */

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

const cleanup: Array<() => Promise<unknown>> = [];

test.afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});

/** The value shown under a label on the style's detail list. */
const detail = (page: Page, label: string) =>
  page.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });

/** Picks `option` in the select labelled `label`. */
async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option }).click();
}

test("adds a style, edits it and sets its standard route", async ({ page, request }) => {
  const suffix = testCode(6).slice(2);
  const flute = `ZZ${suffix}`;
  const styleNo = `ZZ${suffix}`;
  const press = `Z${suffix}P`;
  const gluer = `Z${suffix}G`;
  await rpc(request, "upsertFlute", { code: flute, description: "ZZ e2e flute" });
  cleanup.push(() => rpc(request, "upsertFlute", { code: flute, active: false }));
  for (const [code, description] of [
    [press, "ZZ e2e press"],
    [gluer, "ZZ e2e gluer"],
  ] as const) {
    await rpc(request, "createMachine", { code, description, setupMinutes: 30 });
    cleanup.push(() => rpc(request, "updateMachine", { code, active: false }));
  }

  await page.goto("/setup/styles");
  await expect(page.getByRole("heading", { name: "Styles", level: 1 })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });

  // A new style opens on its own page.
  await page.getByRole("button", { name: "New style" }).click();
  const create = page.getByRole("dialog", { name: "New style" });
  await create.getByLabel("Style number").fill(styleNo.toLowerCase());
  await create.getByLabel("Flute", { exact: true }).click();
  await page.getByRole("option", { name: `${flute} · ZZ e2e flute` }).click();
  await create.getByLabel("Description").fill("ZZ e2e tray");
  await create.getByLabel("Minimum job value").fill("75");
  await create.getByLabel("Flap required").click();
  await create.getByRole("button", { name: "Add style" }).click();
  await expect(create).toBeHidden();
  await expect(page).toHaveURL(/\/setup\/styles\/\d+$/);
  const styleId = Number(page.url().split("/").pop());
  cleanup.push(() => rpc(request, "updateStyle", { id: styleId, live: false }));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Style ${styleNo}`);
  await expect(detail(page, "Flap required")).toContainText("Yes");
  await expect(detail(page, "Minimum job value")).toContainText("75.00");
  await expect(page.getByText("No standard route.")).toBeVisible();

  // Edit its settings.
  await page.getByRole("button", { name: "Edit style" }).click();
  const edit = page.getByRole("dialog", { name: `Edit style ${styleNo} ${flute}` });
  await expect(edit.getByLabel("Description")).toHaveValue("ZZ e2e tray");
  await edit.getByLabel("Description").fill("ZZ e2e lidded tray");
  await edit.getByLabel("Two-dimensional").click();
  await edit.getByRole("button", { name: "Save style" }).click();
  await expect(edit).toBeHidden();
  await expect(detail(page, "Description")).toContainText("ZZ e2e lidded tray");
  await expect(detail(page, "Two-dimensional")).toContainText("Yes");

  // Two steps: the press at its standard setup, the gluer with a setup of its own.
  const route = page.locator("section, [data-slot='card']").filter({
    has: page.getByText("Standard route", { exact: true }),
  });
  await page.getByRole("button", { name: "Edit route" }).click();
  await page.getByRole("button", { name: "Add step" }).click();
  await choose(page, "Step 1 machine", new RegExp(`^${press}`));
  await page.getByRole("button", { name: "Add step" }).click();
  await expect(page.getByLabel("Step 2 sequence")).toHaveValue("20");
  await choose(page, "Step 2 machine", new RegExp(`^${gluer}`));
  await page.getByLabel("Step 2 setup minutes").fill("15");
  await page.getByRole("button", { name: "Save route" }).click();
  await expect(page.getByRole("button", { name: "Edit route" })).toBeVisible();
  const pressRow = route.getByRole("row").filter({ hasText: press });
  const gluerRow = route.getByRole("row").filter({ hasText: gluer });
  await expect(pressRow).toContainText("10");
  await expect(pressRow).toContainText("30");
  await expect(gluerRow).toContainText("20");
  await expect(gluerRow).toContainText("15");

  // Take the press off again.
  await page.getByRole("button", { name: "Edit route" }).click();
  await expect(page.getByLabel("Step 1 setup minutes")).toHaveValue("30");
  await page.getByRole("button", { name: "Remove step 1" }).click();
  // The first save's toast can still cover the button (and pauses while the pointer is on it).
  await page.getByRole("button", { name: "Save route" }).press("Enter");
  await expect(page.getByRole("button", { name: "Edit route" })).toBeVisible();
  await expect(pressRow).toHaveCount(0);
  await expect(gluerRow).toBeVisible();
});

test("refuses a style number already used in the flute", async ({ page, request }) => {
  const suffix = testCode(6).slice(2);
  const flute = `ZZ${suffix}`;
  const styleNo = `ZZ${suffix}`;
  await rpc(request, "upsertFlute", { code: flute, description: "ZZ e2e flute" });
  cleanup.push(() => rpc(request, "upsertFlute", { code: flute, active: false }));
  const style = await rpc<{ id: number }>(request, "createStyle", { styleNo, fluteCode: flute });
  cleanup.push(() => rpc(request, "updateStyle", { id: style.id, live: false }));

  await page.goto("/setup/styles");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  await page.getByRole("button", { name: "New style" }).click();
  const create = page.getByRole("dialog", { name: "New style" });
  await create.getByLabel("Style number").fill(styleNo);
  await create.getByLabel("Flute", { exact: true }).click();
  await page.getByRole("option", { name: `${flute} · ZZ e2e flute` }).click();
  await create.getByRole("button", { name: "Add style" }).click();
  await expect(create.getByRole("alert")).toContainText(`Style ${styleNo}/${flute} already exists`);
});
