import type { Page } from "@playwright/test";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { expect } from "./fixtures.ts";
import { createTestMachine } from "./print-helpers.ts";
import { holds, test } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { fitsWidth, openDialog, openPage, panelNamed, press, says, shows } from "./screen.ts";

// The quoting settings and rate tables are shared by every test and quote: a test that changes them
// asks for `quotingSetup`, and the tests here run one after another.
test.describe.configure({ mode: "serial" });

async function openRates(page: Page) {
  await openPage(page, "/setup/quoting-rates", "Quoting rates");
  await expect(page.getByRole("button", { name: "Save settings" })).toBeVisible();
}

/** The rate table of slotted boxes. */
const boxRates = (page: Page) => panelNamed(page, /Slotted boxes/);

test("saves a quoting setting, keeps it after a reload", async ({ page, quotingSetup }) => {
  const before = quotingSetup.settings.nearBreakPct;
  const next = before === 12.5 ? 13.5 : 12.5;

  await openRates(page);
  const nearBreak = page.getByRole("textbox", { name: "Near break" });
  await expect(nearBreak).toHaveValue(String(before));
  const save = page.getByRole("button", { name: "Save settings" });
  await expect(save).toBeDisabled();

  await nearBreak.fill(String(next));
  await expect(save).toBeEnabled();
  await save.click();
  await shows(page, "Quoting settings saved");
  await expect(save).toBeDisabled();

  await page.reload();
  await expect(nearBreak).toHaveValue(String(next));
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
  await press(page, "Add", { exact: true });
  await expect(page.getByRole("button", { name: `Remove ${email}` })).toBeVisible();
  await says(
    page.getByRole("alert").filter({ hasText: `${email} can't approve quotes` }),
    "they haven't signed in to RL One",
  );
});

test("sets a minimum order value per quantity break", async ({ page, rpc, quotingSetup }) => {
  const before = quotingSetup.settings.minBreakValue;
  // A dollar: low enough that quotes other specs open in parallel never reach it.
  const next = before === 1 ? 2 : 1;

  await openRates(page);
  const minimum = page.getByRole("textbox", { name: "Minimum order value" });
  await expect(minimum).toHaveValue(String(before));
  await minimum.fill(String(next));
  await press(page, "Save settings");
  await shows(page, "Quoting settings saved");
  await page.reload();
  await expect(minimum).toHaveValue(String(next));
  expect((await rpc.getQuotingSetup()).settings.minBreakValue).toBe(next);
});

test("edits a rate table, saves it, then resets it to the defaults", async ({
  page,
  rpc,
  quotingSetup: _putBack,
}) => {
  // Start from the defaults so the test knows what it sees.
  await rpc.setQuotingRates({ ratesKey: "boxes", value: {} });
  await openRates(page);
  const boxes = boxRates(page);
  await expect(boxes.getByText("Starting figures", { exact: true })).toBeVisible();
  const handling = boxes.getByRole("textbox", { name: "Handling $ (light)" });
  const placeholder = await handling.inputValue();
  const next = String(Number(placeholder) + 17);

  await handling.fill(next);
  await expect(boxes.getByText("Unsaved changes")).toBeVisible();
  await press(boxes, "Save", { exact: true });
  await expect(page.getByText("rates saved").first()).toBeVisible();
  await expect(boxes.getByText("Unsaved changes")).toBeHidden();
  await expect(boxes.getByText("Starting figures", { exact: true })).toBeHidden();

  await page.reload();
  await expect(handling).toHaveValue(next);

  // Reset to defaults and save: the placeholders are back.
  await press(boxes, "Reset to defaults");
  await expect(handling).toHaveValue(placeholder);
  await press(boxes, "Save", { exact: true });
  await expect(boxes.getByText("Starting figures", { exact: true })).toBeVisible();
  await expect(boxes.getByRole("button", { name: "Reset to defaults" })).toBeDisabled();
  expect((await rpc.getQuotingSetup()).rates.boxes).toEqual({});
});

test("adds a flute to the allowances and picks a machine from Setup's list", async ({
  page,
  rpc,
  quotingSetup: _putBack,
}) => {
  await rpc.setQuotingRates({ ratesKey: "boxes", value: {} });
  const code = await createTestMachine(rpc, {
    description: "ZZ stripper",
    operators: 1,
    labourRate: 77,
  });

  await openRates(page);
  const boxes = boxRates(page);
  const add = boxes.getByRole("button", { name: "Add flute" });
  const another = boxes.getByRole("textbox", { name: "Another flute" });
  await another.fill("cb");
  // Double wall reads either way round: CB is BC's row.
  await expect(add).toBeDisabled();
  await another.fill("a");
  await add.click();
  await boxes.getByRole("textbox", { name: "A cal" }).fill("0.19");
  const stripping = boxes.getByRole("combobox", { name: "Stripping: RL One machine" });
  await stripping.selectOption({ label: `${code} · ZZ stripper` });
  await press(boxes, "Save", { exact: true });
  await expect(boxes.getByText("Unsaved changes")).toBeHidden();

  await page.reload();
  await expect(boxes.getByRole("button", { name: "Remove A flute" })).toBeVisible();
  await expect(stripping).toHaveValue(code);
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
  quotingSetup: _putBack,
}) => {
  const starts = businessDaysFromToday(30);

  await openRates(page);
  const boxes = boxRates(page);
  const handling = boxes.getByRole("textbox", { name: "Handling $ (light)" });
  const now = await handling.inputValue();
  const next = String(Number(now) + 23);
  await handling.fill(next);

  // What it would do, before anything is saved.
  const affects = await openDialog(
    boxes,
    "What it affects",
    /^What the .*Slotted boxes.* rates affect$/,
  );
  await expect(affects).toContainText("open quotes at both rates", { timeout: 60_000 });
  await page.keyboard.press("Escape");

  const dialog = await openDialog(boxes, "Save for a date…", /^Save the .* rates for a date$/);
  await dialog.getByLabel("Start on").fill(starts);
  await closeWith(dialog, "Save for this date");

  // Today's rates stay; the change is listed, opens and goes.
  await expect(handling).toHaveValue(now);
  const day = shownDate(starts);
  await expect(boxes.getByText(`1 change starts on ${day}`)).toBeVisible();
  await press(boxes, `Open and edit the rates for ${day}`);
  await expect(handling).toHaveValue(next);
  await expect(boxes.getByText(`Starts ${day}`)).toBeVisible();
  await press(boxes, `Remove the rates for ${day}`);
  await expect(boxes.getByRole("list", { name: "Rates waiting for their date" })).toBeHidden();
  await expect(handling).toHaveValue(now);
});

test("the rate cards fit a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openRates(page);
  await expect(boxRates(page).getByRole("button", { name: "Save", exact: true })).toBeVisible();
  await fitsWidth(page);
});

test("the partition rates show the chipboard roll weight and price per ton", async ({
  page,
  rpc,
}) => {
  const saved = (await rpc.getQuotingSetup()).rates.partition as
    | { readonly chipRoll?: { readonly lbPerMSF?: number; readonly perTon?: number } }
    | undefined;
  await openRates(page);
  const partitions = panelNamed(page, /^Partitions/);
  // The made-up placeholders (100 lb/MSF, $800/ton) unless real rates were saved or imported.
  await holds(partitions, {
    "Chipboard weight": String(saved?.chipRoll?.lbPerMSF ?? 100),
    "Chipboard price": String(saved?.chipRoll?.perTon ?? 800),
  });
  await expect(
    partitions.getByText(/bought off the roll by weight \(2,000 lb a ton\)/),
  ).toBeVisible();
});
