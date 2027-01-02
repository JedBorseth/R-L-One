import { expect, type Rpc, test } from "./fixtures.ts";
import { jobOn } from "./jobs.ts";
import { findUnplanned, planDrawer } from "./plan-board.ts";
import { createTestMachine } from "./print-helpers.ts";
import { openPage, press, says } from "./screen.ts";

// Wide enough for the week and the drawer side by side.
test.use({ viewport: { width: 1800, height: 1000 } });

/** A made-up machine. */
const newMachine = (rpc: Rpc, fields: Record<string, unknown> = {}) =>
  createTestMachine(rpc, {
    description: "ZZ suggestion press",
    operators: 2,
    runSpeed: 1000,
    setupMinutes: 30,
    ...fields,
  });

/** A job due three weeks out, on `machineCode`. Its blank is 25" x 50", one out: so is its sheet. */
const newJob = (rpc: Rpc, machineCode: string) =>
  jobOn(rpc, machineCode, "ZZ Suggest", {
    dueIn: 21,
    blankWidth16ths: 25 * 16,
    blankLength16ths: 50 * 16,
  });

test("suggests a day for an unplanned job and plans it from the drawer", async ({ page, rpc }) => {
  const machineCode = await newMachine(rpc);
  const { woNo } = await newJob(rpc, machineCode);

  await openPage(page, "/planning?layout=calendar", "Planning");
  const card = await findUnplanned(page, woNo);
  await expect(card).toBeVisible();
  const bar = planDrawer(page).locator("[data-suggestion]");
  await expect(bar).toContainText("Suggested");
  await expect(bar).not.toContainText("Behind");

  await press(bar, `Plan job ${woNo} on its suggested days`);
  await expect(page.getByText("Planned 1 operation of 1 job on suggested days")).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("warns when a job's sheet does not fit its machine and names one it fits", async ({
  page,
  rpc,
}) => {
  // Takes sheets up to 20" wide; the machine it carries takes any size.
  const small = await newMachine(rpc, { isPlanningResource: true, maxSheetWidth16ths: 20 * 16 });
  const big = await newMachine(rpc, { planningResourceCode: small });
  const { woNo } = await newJob(rpc, small);

  await page.goto("/planning?layout=calendar");
  await findUnplanned(page, woNo);
  await expect(
    planDrawer(page).getByText(`Sheet doesn't fit ${small} · fits ${big}`),
  ).toBeVisible();

  // The job's route says the same, and plans it on the suggested day.
  await page.goto(`/production/${woNo}`);
  const warning = page.getByRole("alert").filter({ hasText: "sheet is" });
  await says(warning, `25" × 50" sheet is wider than 20" for ${small}`, `It fits ${big}.`);
  await press(page, "Plan on suggested days");
  await expect(page.getByText("Planned 1 step on suggested days")).toBeVisible();
  await expect(page.getByRole("button", { name: "Plan on suggested days" })).toHaveCount(0);
});
