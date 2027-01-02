import { expect, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { choose, fillIn, openDialog, rowWith, says } from "./screen.ts";

test("sets, changes and removes a machine's day", async ({ page, rpc }) => {
  // A ZZ machine and a day far ahead, so the plant's real calendar is never touched.
  const code = testCode(6);
  await rpc.createMachine({ code, description: "ZZ calendar machine" });
  const year = 2090 + Math.floor(Math.random() * 9);
  const day = `${year}-03-${String(10 + Math.floor(Math.random() * 18)).padStart(2, "0")}`;

  await page.goto(`/setup/calendar?machine=${code}&from=${year}-01-01&to=${year}-12-31`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Production calendar");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  const dialog = await openDialog(page, "Set a day");
  await expect(dialog.getByLabel("For")).toContainText(code);
  await dialog.getByLabel("Day", { exact: true }).fill(day);
  await fillIn(dialog, { Hours: "0", Note: "ZZ shutdown" });
  await closeWith(dialog, "Save day");

  const row = rowWith(page, "ZZ shutdown");
  await says(row, code, "Closed");

  // With no machine typed the list has every machine's days, not only the plant's.
  await page.goto(`/setup/calendar?from=${year}-01-01&to=${year}-12-31`);
  await expect(row).toContainText(code);
  await page.goto(`/setup/calendar?machine=${code}&from=${year}-01-01&to=${year}-12-31`);

  await row.getByRole("button", { name: "Change" }).click();
  await fillIn(dialog, { Hours: "4.5", Note: "ZZ short day" });
  await closeWith(dialog, "Save day");
  const changed = rowWith(page, "ZZ short day");
  await expect(changed).toContainText("4.5");
  // Hours on a closed day make it a short day.
  await expect(changed).toContainText("Short day");

  await changed.getByRole("button", { name: "Remove" }).click();
  const confirm = page.getByRole("alertdialog", { name: /Remove the exception/ });
  await closeWith(confirm, "Remove");
  await expect(changed).toHaveCount(0);
});

test("gives a machine its own Monday and marks a day as catch-up", async ({ page, rpc }) => {
  const code = testCode(6);
  await rpc.createMachine({ code, description: "ZZ ten-hour Mondays" });
  const year = 2090 + Math.floor(Math.random() * 9);
  await page.goto(`/setup/calendar?machine=${code}&from=${year}-01-01&to=${year}-12-31`);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  // The company week: Monday catch-up, Tuesday to Friday 9.5 hours, weekends closed.
  const monday = rowWith(page, "Monday");
  await says(monday, "Catch-up", "Company");
  await expect(rowWith(page, "Tuesday")).toContainText("9.5");
  await expect(page.getByTestId("working-week-total")).toContainText(
    "38 normal hours a week over 4 days",
  );

  const dialog = await openDialog(page, "Change Monday");
  await expect(dialog.getByLabel("Catch-up day")).toBeChecked();
  await dialog.getByLabel("Hours").fill("10");
  await closeWith(dialog, "Save Monday");
  await says(monday, "10", code);

  await monday.getByRole("button", { name: "Use company hours" }).click();
  await expect(monday).toContainText("Company");

  // A Saturday overtime shift, marked catch-up.
  await page.getByRole("button", { name: "Set a day" }).click();
  await dialog.getByLabel("Day", { exact: true }).fill(`${year}-06-07`);
  await dialog.getByLabel("Hours").fill("5");
  await choose(dialog, "Kind of day", "Catch-up or overtime");
  await dialog.getByLabel("Note").fill("ZZ overtime");
  await closeWith(dialog, "Save day");
  await expect(rowWith(page, "ZZ overtime")).toContainText("Catch-up");

  await expect(page.getByLabel("Buffer (working days before due)")).toBeVisible();
});

test("sets a range of days, clears it, and copies a machine's calendar to every machine", async ({
  page,
  rpc,
}) => {
  const code = testCode(6);
  await rpc.createMachine({ code, description: "ZZ range machine" });
  const year = 2090 + Math.floor(Math.random() * 9);
  await page.goto(`/setup/calendar?machine=${code}&from=${year}-01-01&to=${year}-12-31`);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  // Short Fridays through March.
  const dialog = await openDialog(page, "Set a range");
  await expect(dialog.getByLabel("For")).toContainText(code);
  await fillIn(dialog, { From: `${year}-03-01`, To: `${year}-03-31` }, { exact: true });
  for (const day of ["Mon", "Tue", "Wed", "Thu"]) await dialog.getByLabel(day).uncheck();
  await dialog.getByLabel("Hours").fill("6");
  await expect(dialog.getByRole("combobox", { name: "Kind of day" })).toContainText("Short day");
  await dialog.getByLabel("Note").fill("ZZ short Friday");
  await closeWith(dialog, "Set days");
  await expect(page.getByText(/^\d day(s)? set for /)).toBeVisible();
  const rows = rowWith(page, "ZZ short Friday");
  await expect(rows.first()).toContainText("Short day");
  const fridays = await rows.count();
  expect(fridays).toBeGreaterThanOrEqual(4);

  // A holiday on one day.
  await page.getByRole("button", { name: "Set a day" }).click();
  await dialog.getByLabel("Day", { exact: true }).fill(`${year}-07-01`);
  await choose(dialog, "Kind of day", "Holiday");
  await dialog.getByLabel("Note").fill("ZZ holiday");
  await closeWith(dialog, "Save day");
  await expect(rowWith(page, "ZZ holiday")).toContainText("Holiday");

  // Copying the calendar to every machine asks first.
  await page.getByRole("button", { name: "Copy to every machine" }).click();
  const confirm = page.getByRole("alertdialog", {
    name: `Copy ${code}'s calendar to every machine?`,
  });
  await expect(confirm).toBeVisible();
  await closeWith(confirm, "Cancel");

  // Clearing March puts the Fridays back on the working week.
  await page.getByRole("button", { name: "Set a range" }).click();
  await fillIn(dialog, { From: `${year}-03-01`, To: `${year}-03-31` }, { exact: true });
  await closeWith(dialog, "Clear these days");
  await expect(rows).toHaveCount(0);
  await expect(rowWith(page, "ZZ holiday")).toHaveCount(1);
});
