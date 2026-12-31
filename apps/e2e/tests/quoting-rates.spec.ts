import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { createTestMachine } from "./print-helpers.ts";
import { acquireQuotingSettingsLock, rpc } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

// The quoting settings and rate tables are shared by every test and quote: the tests here
// run one after another, hold the shared settings lock against parallel specs (like approval),
// and restore everything in afterEach so even a timeout leaves the database clean.
test.describe.configure({ mode: "serial" });

interface Setup {
  readonly settings: { readonly nearBreakPct: number; readonly minBreakValue: number } & Record<
    string,
    unknown
  >;
  readonly rates: Record<string, unknown>;
}

const getSetup = (request: APIRequestContext) => rpc<Setup>(request, "getQuotingSetup", null);

async function openRates(page: Page) {
  await page.goto("/setup/quoting-rates");
  await expect(page.getByRole("heading", { name: "Quoting rates", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save settings" })).toBeVisible({
    timeout: 30_000,
  });
}

/** The panel of one rate table, by its title. */
const ratesPanel = (page: Page, title: RegExp) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name: title }) });

let releaseLock: (() => void) | undefined;
let restoreNearBreak: number | undefined;
let restoreMinimum: number | undefined;
let restoreBoxesRates: { readonly value: unknown } | undefined;

test.afterEach(async ({ request }) => {
  try {
    if (restoreNearBreak !== undefined) {
      const before = restoreNearBreak;
      restoreNearBreak = undefined;
      await rpc(request, "updateQuotingSettings", { settings: { nearBreakPct: before } });
    }
    if (restoreMinimum !== undefined) {
      const before = restoreMinimum;
      restoreMinimum = undefined;
      await rpc(request, "updateQuotingSettings", { settings: { minBreakValue: before } });
    }
    if (restoreBoxesRates !== undefined) {
      const before = restoreBoxesRates.value;
      restoreBoxesRates = undefined;
      await rpc(request, "setQuotingRates", { ratesKey: "boxes", value: before ?? {} });
    }
  } finally {
    releaseLock?.();
    releaseLock = undefined;
  }
});

test("saves a quoting setting, keeps it after a reload", async ({ page, request }) => {
  releaseLock = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  const before = (await getSetup(request)).settings.nearBreakPct;
  restoreNearBreak = before;
  const next = before === 12.5 ? 13.5 : 12.5;

  await openRates(page);
  const nearBreak = page.getByRole("textbox", { name: "Near break" });
  await expect(nearBreak).toHaveValue(String(before));
  const save = page.getByRole("button", { name: "Save settings" });
  await expect(save).toBeDisabled();

  await nearBreak.fill(String(next));
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText("Quoting settings saved")).toBeVisible();
  await expect(save).toBeDisabled();

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Near break" })).toHaveValue(String(next));
});

test("a rate table's help text is valid markup", async ({ page }) => {
  await openRates(page);
  await expect(page.getByText("A collapsed partition is (long + short pieces)")).toBeVisible();
  // React reports a paragraph inside a paragraph as a hydration error.
  await expect(page.locator("p p")).toHaveCount(0);
});

test("warns that a named approver can't approve", async ({ page }) => {
  await openRates(page);
  // Typed but never saved, so nobody else's quotes are affected.
  const email = "zz-never-signed-in@rlpackaging.ca";
  await page.getByRole("combobox", { name: "Approver email" }).fill(email);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("button", { name: `Remove ${email}` })).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: `${email} can't approve quotes` }),
  ).toContainText("they haven't signed in to RL One");
});

test("sets a minimum order value per quantity break", async ({ page, request }) => {
  releaseLock = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  const before = (await getSetup(request)).settings.minBreakValue;
  restoreMinimum = before;
  // A dollar: low enough that quotes other specs open in parallel never reach it.
  const next = before === 1 ? 2 : 1;

  await openRates(page);
  const minimum = page.getByRole("textbox", { name: "Minimum order value" });
  await expect(minimum).toHaveValue(String(before));
  await minimum.fill(String(next));
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Quoting settings saved")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Minimum order value" })).toHaveValue(
    String(next),
  );
  expect((await getSetup(request)).settings.minBreakValue).toBe(next);
});

test("edits a rate table, saves it, then resets it to the defaults", async ({ page, request }) => {
  releaseLock = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  const before = (await getSetup(request)).rates.boxes;
  restoreBoxesRates = { value: before };

  // Start from the defaults so the test knows what it sees.
  await rpc(request, "setQuotingRates", { ratesKey: "boxes", value: {} });
  await openRates(page);
  const boxes = ratesPanel(page, /Slotted boxes/);
  await expect(boxes.getByText("Starting figures", { exact: true })).toBeVisible();
  const handling = boxes.getByRole("textbox", { name: "Handling $ (light)" });
  const placeholder = await handling.inputValue();
  const next = String(Number(placeholder) + 17);

  await handling.fill(next);
  await expect(boxes.getByText("Unsaved changes")).toBeVisible();
  await boxes.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("rates saved").first()).toBeVisible();
  await expect(boxes.getByText("Unsaved changes")).toBeHidden();
  await expect(boxes.getByText("Starting figures", { exact: true })).toBeHidden();

  await page.reload();
  const reloaded = ratesPanel(page, /Slotted boxes/);
  await expect(reloaded.getByRole("textbox", { name: "Handling $ (light)" })).toHaveValue(next);

  // Reset to defaults and save: the placeholders are back.
  await reloaded.getByRole("button", { name: "Reset to defaults" }).click();
  await expect(reloaded.getByRole("textbox", { name: "Handling $ (light)" })).toHaveValue(
    placeholder,
  );
  await reloaded.getByRole("button", { name: "Save", exact: true }).click();
  await expect(reloaded.getByText("Starting figures", { exact: true })).toBeVisible();
  await expect(reloaded.getByRole("button", { name: "Reset to defaults" })).toBeDisabled();
  expect((await getSetup(request)).rates.boxes).toEqual({});
});

test("adds a flute to the allowances and picks a machine from Setup's list", async ({
  page,
  request,
}) => {
  releaseLock = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  restoreBoxesRates = { value: (await getSetup(request)).rates.boxes };
  await rpc(request, "setQuotingRates", { ratesKey: "boxes", value: {} });
  const code = await createTestMachine(request, {
    description: "ZZ stripper",
    operators: 1,
    labourRate: 77,
  });

  await openRates(page);
  const boxes = ratesPanel(page, /Slotted boxes/);
  const add = boxes.getByRole("button", { name: "Add flute" });
  await boxes.getByRole("textbox", { name: "Another flute" }).fill("cb");
  // Double wall reads either way round: CB is BC's row.
  await expect(add).toBeDisabled();
  await boxes.getByRole("textbox", { name: "Another flute" }).fill("a");
  await add.click();
  await boxes.getByRole("textbox", { name: "A cal" }).fill("0.19");
  await boxes
    .getByRole("combobox", { name: "Stripping: RL One machine" })
    .selectOption({ label: `${code} · ZZ stripper` });
  await boxes.getByRole("button", { name: "Save", exact: true }).click();
  await expect(boxes.getByText("Unsaved changes")).toBeHidden();

  await page.reload();
  await expect(boxes.getByRole("button", { name: "Remove A flute" })).toBeVisible();
  await expect(boxes.getByRole("combobox", { name: "Stripping: RL One machine" })).toHaveValue(
    code,
  );
  // The machine has an hourly rate on Setup > Machines, so a row naming it reads it from there.
  const hourly = boxes.getByRole("textbox", { name: "Jumbo plain Wages $/h" });
  await boxes
    .getByRole("combobox", { name: "Jumbo plain RL One machine" })
    .selectOption({ label: `${code} · ZZ stripper` });
  await expect(hourly).toBeDisabled();
  await expect(hourly).toHaveValue("77");
});

test("a rate change waits for its date, and says whose margin it takes down", async ({
  page,
  request,
}) => {
  releaseLock = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  restoreBoxesRates = { value: (await getSetup(request)).rates.boxes };
  const starts = businessDaysFromToday(30);

  await openRates(page);
  const boxes = ratesPanel(page, /Slotted boxes/);
  const handling = boxes.getByRole("textbox", { name: "Handling $ (light)" });
  const now = await handling.inputValue();
  const next = String(Number(now) + 23);
  await handling.fill(next);

  // What it would do, before anything is saved.
  await boxes.getByRole("button", { name: "What it affects" }).click();
  const affects = page.getByRole("dialog", { name: /^What the .*Slotted boxes.* rates affect$/ });
  await expect(affects).toContainText("open quotes at both rates", { timeout: 60_000 });
  await page.keyboard.press("Escape");

  await boxes.getByRole("button", { name: "Save for a date…" }).click();
  const dialog = page.getByRole("dialog", { name: /^Save the .* rates for a date$/ });
  await dialog.getByLabel("Start on").fill(starts);
  await dialog.getByRole("button", { name: "Save for this date" }).click();
  await expect(dialog).toBeHidden();

  // Today's rates stay; the change is listed, opens and goes.
  await expect(handling).toHaveValue(now);
  const day = shownDate(starts);
  await expect(boxes.getByText(`1 change starts on ${day}`)).toBeVisible();
  await boxes.getByRole("button", { name: `Open and edit the rates for ${day}` }).click();
  await expect(handling).toHaveValue(next);
  await expect(boxes.getByText(`Starts ${day}`)).toBeVisible();
  await boxes.getByRole("button", { name: `Remove the rates for ${day}` }).click();
  await expect(boxes.getByRole("list", { name: "Rates waiting for their date" })).toBeHidden();
  await expect(handling).toHaveValue(now);
});

test("the rate cards fit a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openRates(page);
  await expect(
    ratesPanel(page, /Slotted boxes/).getByRole("button", { name: "Save", exact: true }),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the partition rates show the chipboard roll weight and price per ton", async ({
  page,
  request,
}) => {
  const saved = (await getSetup(request)).rates.partition as
    | { readonly chipRoll?: { readonly lbPerMSF?: number; readonly perTon?: number } }
    | undefined;
  await openRates(page);
  const partitions = ratesPanel(page, /^Partitions/);
  // The made-up placeholders (100 lb/MSF, $800/ton) unless real rates were saved or imported.
  await expect(partitions.getByRole("textbox", { name: "Chipboard weight" })).toHaveValue(
    String(saved?.chipRoll?.lbPerMSF ?? 100),
  );
  await expect(partitions.getByRole("textbox", { name: "Chipboard price" })).toHaveValue(
    String(saved?.chipRoll?.perTon ?? 800),
  );
  await expect(
    partitions.getByText(/bought off the roll by weight \(2,000 lb a ton\)/),
  ).toBeVisible();
});
