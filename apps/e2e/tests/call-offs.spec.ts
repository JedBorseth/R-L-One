import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
// The order and despatch screens load several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

test("schedules call-offs on an order line and ships one instalment", async ({ page, request }) => {
  // A made-up ZZ customer's order line of 1,000 with its job, all made up front.
  const { code, orderNo, woNo } = await newJob(request);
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

  // Each instalment is its own row in the despatch list, and so is the 200 not scheduled.
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code, { timeout: 30_000 });
  const ready = page.getByRole("row").filter({ hasText: code });
  await expect(ready).toHaveCount(3);
  await expect(ready.filter({ hasText: "Not scheduled" })).toContainText("200");
  // Ship the later one first.
  const later = ready.filter({ hasText: "2 · ZZREL-B" });
  await later.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const confirm = page.getByRole("dialog", { name: "Create BOL" });
  await expect(confirm).toContainText("Call-off 2 · ZZREL-B");
  await confirm.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(page.getByText(/^BOL \d+ created$/)).toBeVisible();

  // The order shows the instalment delivered and what the line has left.
  await page.goto(`/orders/${orderNo}`);
  await expect(rows.nth(2)).toContainText("Shipped", { timeout: 30_000 });
  await expect(rows.nth(1)).toContainText("To deliver");
  await expect(panel).toContainText("Remaining600");

  // Then the part no instalment calls off; the instalment still to deliver stays as it is.
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code, { timeout: 30_000 });
  await expect(ready).toHaveCount(2);
  await ready.filter({ hasText: "Not scheduled" }).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  await expect(confirm).toContainText("Not scheduled");
  await confirm.getByRole("button", { name: "Ship and invoice" }).click();
  // The new despatch opens over the list, with a row of its own for the line.
  const note = page.getByRole("dialog", { name: /^BOL \d+$/ });
  await expect(note).toBeVisible();
  // Not Escape: for a moment after the BOL shows, the Create BOL dialog fading out behind it
  // still has the key, and the BOL stays open.
  await note.getByRole("button", { name: "Close", exact: true }).click();
  await expect(note).toBeHidden();
  await expect(ready).toHaveCount(1);
  await expect(ready).toContainText("1 · ZZREL-A");
});

test("completing a short job keeps its stock for the call-offs still to ship", async ({
  page,
  request,
}) => {
  const { code, orderNo, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 990 });
  const order = await rpc<{ lines: ReadonlyArray<{ id: number }> }>(request, "getSalesOrder", {
    orderNo,
  });
  const lineId = order.lines[0]?.id;
  await rpc(request, "setCallOffs", {
    lineId,
    callOffs: [
      { dueOn: businessDaysFromToday(-3), quantity: 500, reference: "ZZREL-A" },
      { dueOn: businessDaysFromToday(90), quantity: 500, reference: "ZZREL-B" },
    ],
  });

  await page.goto(`/production/${woNo}`);
  // The order still has some to ship, so completing the job early is under More.
  await page.getByRole("button", { name: "More actions" }).click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Complete job" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("still has 1,000 to ship, so it stays open and keeps 990");
  await expect(dialog.getByRole("radio", { name: "Write off to waste" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Complete job" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toContainText("Complete");
  await expect(page.getByRole("button", { name: "Close out" })).toHaveCount(0);

  // The line is late by its first call-off, though its own due date is still to come.
  await page.goto(`/orders/${orderNo}`);
  await expect(page.locator('td[data-col="nextDueOn"]')).toContainText("3 days", {
    timeout: 30_000,
  });
  await page.goto(`/order-lines?customer=${code}&dueTo=${businessDaysFromToday(-1)}`);
  await expect(page.getByRole("row").filter({ hasText: `${orderNo}/1` })).toBeVisible({
    timeout: 30_000,
  });
});

test("changes the releases still to come after one shipped over, and fills in the rest", async ({
  page,
  request,
}) => {
  const { code, orderNo, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 320 });
  const order = await rpc<{ lines: ReadonlyArray<{ id: number }> }>(request, "getSalesOrder", {
    orderNo,
  });
  const lineId = order.lines[0]!.id;
  const schedule = await rpc<{ callOffs: ReadonlyArray<{ id: number }> }>(request, "setCallOffs", {
    lineId,
    callOffs: [
      { dueOn: businessDaysFromToday(5), quantity: 300, reference: "ZZREL-A" },
      { dueOn: businessDaysFromToday(20), quantity: 300, reference: "ZZREL-B" },
    ],
  });
  await rpc(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: lineId, quantity: 320, callOffId: schedule.callOffs[0]!.id }],
  });

  await page.goto(`/orders/${orderNo}`);
  const panel = page.getByRole("region", { name: "Call-offs for line 1" });
  // 680 are left, 300 of them on the second release.
  await expect(panel).toContainText("Unscheduled380", { timeout: 30_000 });
  await panel.getByRole("button", { name: "Edit schedule" }).click();
  const dialog = page.getByRole("dialog", { name: "Call-offs for line 1" });
  await expect(dialog).toContainText("320 shipped");
  const later = businessDaysFromToday(30);
  await dialog.getByLabel("Due date, call-off 2").fill(later);
  // The rest in one go: 200 every week, and the 180 that leaves.
  await dialog.getByLabel("Quantity of each instalment").fill("200");
  await dialog.getByLabel("First instalment's due date").fill(businessDaysFromToday(40));
  await dialog.getByRole("button", { name: "Fill in 2" }).click();
  await expect(dialog.getByLabel("Quantity, call-off 4")).toHaveValue("180");
  await dialog.getByRole("button", { name: "Save schedule" }).click();
  await expect(dialog).toBeHidden();
  await expect(panel).toContainText("Unscheduled0");
  const [saved] = await rpc<
    ReadonlyArray<{ callOffs: ReadonlyArray<{ quantity: number; dueOn: string }> }>
  >(request, "listCallOffs", { orderNo });
  expect(saved!.callOffs.map((c) => c.quantity)).toEqual([300, 300, 200, 180]);
  expect(saved!.callOffs[1]!.dueOn).toBe(later);
});
