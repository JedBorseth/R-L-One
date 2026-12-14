import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
// The order and despatch screens load several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

test("schedules call-offs on an order line and despatches one instalment", async ({
  page,
  request,
}) => {
  // A made-up ZZ customer's order line of 1,000 with its job, all made up front.
  const { code, woNo } = await newJob(request);
  const orderNo = Math.floor(woNo / 100);
  await rpc(request, "bookToStock", { woNo, quantity: 1000 });

  await page.goto(`/orders/${orderNo}`);
  const panel = page.getByRole("region", { name: "Call-offs for line 1" });
  await page.getByRole("button", { name: "Schedule call-offs" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Call-offs for line 1" });
  await dialog.getByLabel("Due date, call-off 1").fill(businessDaysFromToday(20));
  await dialog.getByLabel("Quantity, call-off 1").fill("400");
  await dialog.getByLabel("Reference, call-off 1").fill("ZZREL-B");
  await dialog.getByRole("button", { name: "Add instalment" }).click();
  await dialog.getByLabel("Due date, call-off 2").fill(businessDaysFromToday(5));
  await dialog.getByLabel("Quantity, call-off 2").fill("700");
  await dialog.getByLabel("Reference, call-off 2").fill("ZZREL-A");
  // Together they may not exceed the line.
  await dialog.getByRole("button", { name: "Save schedule" }).click();
  await expect(dialog.getByRole("alert")).toContainText("more than the 1,000 ordered");
  await dialog.getByLabel("Quantity, call-off 2").fill("400");
  await expect(dialog.getByText("800 of 1,000 scheduled")).toBeVisible();
  await dialog.getByRole("button", { name: "Save schedule" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Call-off schedule saved for line 1")).toBeVisible();

  // Numbered by date, with the line's balances.
  const rows = panel.getByRole("row");
  await expect(rows.nth(1)).toContainText("ZZREL-A");
  await expect(rows.nth(2)).toContainText("ZZREL-B");
  await expect(panel.getByText("Unscheduled")).toBeVisible();
  await expect(panel).toContainText("Remaining1,000");

  // Each instalment is its own row in the despatch list; ship the later one first.
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code, { timeout: 30_000 });
  const ready = page.getByRole("row").filter({ hasText: code });
  await expect(ready).toHaveCount(2);
  const later = ready.filter({ hasText: "Call-off 2 · ZZREL-B" });
  await later.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create despatch…" }).click();
  const confirm = page.getByRole("dialog", { name: "Create despatch note" });
  await expect(confirm).toContainText("Call-off 2 · ZZREL-B");
  await confirm.getByRole("button", { name: "Despatch and invoice" }).click();
  await expect(page.getByText(/^Despatch \d+ created$/)).toBeVisible();

  // The order shows the instalment delivered and what the line has left.
  await page.goto(`/orders/${orderNo}`);
  await expect(rows.nth(2)).toContainText("Despatched", { timeout: 30_000 });
  await expect(rows.nth(1)).toContainText("To deliver");
  await expect(panel).toContainText("Remaining600");
});
