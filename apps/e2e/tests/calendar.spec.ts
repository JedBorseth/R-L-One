import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

test("sets, changes and removes a machine's day", async ({ page, request }) => {
  // A ZZ machine and a day far ahead, so the plant's real calendar is never touched.
  const code = testCode(6);
  await rpc(request, "createMachine", { code, description: "ZZ calendar machine" });
  const year = 2090 + Math.floor(Math.random() * 9);
  const day = `${year}-03-${String(10 + Math.floor(Math.random() * 18)).padStart(2, "0")}`;

  await page.goto(`/setup/calendar?machine=${code}&from=${year}-01-01&to=${year}-12-31`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Production calendar");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByRole("button", { name: "Set a day" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("For")).toContainText(code);
  await dialog.getByLabel("Day", { exact: true }).fill(day);
  await dialog.getByLabel("Hours").fill("0");
  await dialog.getByLabel("Note").fill("ZZ shutdown");
  await dialog.getByRole("button", { name: "Save day" }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: "ZZ shutdown" });
  await expect(row).toContainText(code);
  await expect(row).toContainText("Closed");

  // With no machine typed the list has every machine's days, not only the plant's.
  await page.goto(`/setup/calendar?from=${year}-01-01&to=${year}-12-31`);
  await expect(row).toContainText(code);
  await page.goto(`/setup/calendar?machine=${code}&from=${year}-01-01&to=${year}-12-31`);

  await row.getByRole("button", { name: "Change" }).click();
  await dialog.getByLabel("Hours").fill("4.5");
  await dialog.getByLabel("Note").fill("ZZ short day");
  await dialog.getByRole("button", { name: "Save day" }).click();
  await expect(dialog).toBeHidden();
  const changed = page.getByRole("row").filter({ hasText: "ZZ short day" });
  await expect(changed).toContainText("4.5");
  // Hours on a closed day make it a short day.
  await expect(changed).toContainText("Short day");

  await changed.getByRole("button", { name: "Remove" }).click();
  const confirm = page.getByRole("alertdialog", { name: /Remove the exception/ });
  await confirm.getByRole("button", { name: "Remove" }).click();
  await expect(confirm).toBeHidden();
  await expect(changed).toHaveCount(0);
});

test("gives a machine its own Monday and marks a day as catch-up", async ({ page, request }) => {
  const code = testCode(6);
  await rpc(request, "createMachine", { code, description: "ZZ ten-hour Mondays" });
  const year = 2090 + Math.floor(Math.random() * 9);
  await page.goto(`/setup/calendar?machine=${code}&from=${year}-01-01&to=${year}-12-31`);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  // The company week: Monday catch-up, Tuesday to Friday 9.5 hours, weekends closed.
  const monday = page.getByRole("row").filter({ hasText: "Monday" });
  await expect(monday).toContainText("Catch-up");
  await expect(monday).toContainText("Company");
  await expect(page.getByRole("row").filter({ hasText: "Tuesday" })).toContainText("9.5");
  await expect(page.getByTestId("working-week-total")).toContainText(
    "38 normal hours a week over 4 days",
  );

  await page.getByRole("button", { name: "Change Monday" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Catch-up day")).toBeChecked();
  await dialog.getByLabel("Hours").fill("10");
  await dialog.getByRole("button", { name: "Save Monday" }).click();
  await expect(dialog).toBeHidden();
  await expect(monday).toContainText("10");
  await expect(monday).toContainText(code);

  await monday.getByRole("button", { name: "Use company hours" }).click();
  await expect(monday).toContainText("Company");

  // A Saturday overtime shift, marked catch-up.
  await page.getByRole("button", { name: "Set a day" }).click();
  await dialog.getByLabel("Day", { exact: true }).fill(`${year}-06-07`);
  await dialog.getByLabel("Hours").fill("5");
  await dialog.getByRole("combobox", { name: "Kind of day" }).click();
  await page.getByRole("option", { name: "Catch-up or overtime" }).click();
  await dialog.getByLabel("Note").fill("ZZ overtime");
  await dialog.getByRole("button", { name: "Save day" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "ZZ overtime" })).toContainText("Catch-up");

  await expect(page.getByLabel("Buffer (working days before due)")).toBeVisible();
});

test("sets a range of days, clears it, and copies a machine's calendar to every machine", async ({
  page,
  request,
}) => {
  const code = testCode(6);
  await rpc(request, "createMachine", { code, description: "ZZ range machine" });
  const year = 2090 + Math.floor(Math.random() * 9);
  await page.goto(`/setup/calendar?machine=${code}&from=${year}-01-01&to=${year}-12-31`);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  // Short Fridays through March.
  await page.getByRole("button", { name: "Set a range" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("For")).toContainText(code);
  await dialog.getByLabel("From", { exact: true }).fill(`${year}-03-01`);
  await dialog.getByLabel("To", { exact: true }).fill(`${year}-03-31`);
  for (const day of ["Mon", "Tue", "Wed", "Thu"]) await dialog.getByLabel(day).uncheck();
  await dialog.getByLabel("Hours").fill("6");
  await expect(dialog.getByRole("combobox", { name: "Kind of day" })).toContainText("Short day");
  await dialog.getByLabel("Note").fill("ZZ short Friday");
  await dialog.getByRole("button", { name: "Set days" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^\d day(s)? set for /)).toBeVisible();
  const rows = page.getByRole("row").filter({ hasText: "ZZ short Friday" });
  await expect(rows.first()).toContainText("Short day");
  const fridays = await rows.count();
  expect(fridays).toBeGreaterThanOrEqual(4);

  // A holiday on one day.
  await page.getByRole("button", { name: "Set a day" }).click();
  await dialog.getByLabel("Day", { exact: true }).fill(`${year}-07-01`);
  await dialog.getByRole("combobox", { name: "Kind of day" }).click();
  await page.getByRole("option", { name: "Holiday" }).click();
  await dialog.getByLabel("Note").fill("ZZ holiday");
  await dialog.getByRole("button", { name: "Save day" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "ZZ holiday" })).toContainText("Holiday");

  // Copying the calendar to every machine asks first.
  await page.getByRole("button", { name: "Copy to every machine" }).click();
  const confirm = page.getByRole("alertdialog", {
    name: `Copy ${code}'s calendar to every machine?`,
  });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();

  // Clearing March puts the Fridays back on the working week.
  await page.getByRole("button", { name: "Set a range" }).click();
  await dialog.getByLabel("From", { exact: true }).fill(`${year}-03-01`);
  await dialog.getByLabel("To", { exact: true }).fill(`${year}-03-31`);
  await dialog.getByRole("button", { name: "Clear these days" }).click();
  await expect(dialog).toBeHidden();
  await expect(rows).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: "ZZ holiday" })).toHaveCount(1);
});
