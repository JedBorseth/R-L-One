import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { newJob } from "./print-helpers.ts";
import { closeWith } from "./records.ts";
import { fillIn, isRefused, openDialog, press, rowWith } from "./screen.ts";

// The order and despatch screens load several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

test("schedules call-offs on an order line and ships one instalment", async ({ page, rpc }) => {
  // A made-up ZZ customer's order line of 1,000 with its job, all made up front.
  const { code, orderNo, woNo } = await newJob(rpc);
  await rpc.bookToStock({ woNo, quantity: 1000 });

  await page.goto(`/orders/${orderNo}`);
  const panel = page.getByRole("region", { name: "Call-offs for line 1" });
  const dialog = await openDialog(page, "Schedule call-offs", "Call-offs for line 1", {
    timeout: 30_000,
  });
  await fillIn(dialog, {
    "Due date, call-off 1": businessDaysFromToday(20),
    "Quantity, call-off 1": "400",
    "Reference, call-off 1": "ZZREL-B",
  });
  await press(dialog, "Add instalment");
  await fillIn(dialog, {
    "Due date, call-off 2": businessDaysFromToday(5),
    "Quantity, call-off 2": "700",
    "Reference, call-off 2": "ZZREL-A",
  });
  // Together they may not exceed the line.
  await isRefused(dialog, "Save schedule", "more than the 1,000 ordered");
  await dialog.getByLabel("Quantity, call-off 2").fill("400");
  await expect(dialog.getByText("800 of 1,000 scheduled")).toBeVisible();
  await closeWith(dialog, "Save schedule");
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
  const ready = rowWith(page, code);
  await expect(ready).toHaveCount(3);
  await expect(ready.filter({ hasText: "Not scheduled" })).toContainText("200");
  // Ship the later one first.
  const later = ready.filter({ hasText: "2 · ZZREL-B" });
  await later.getByRole("checkbox").check();
  const confirm = await openDialog(page, "Create shipment…", "Create BOL");
  await expect(confirm).toContainText("Call-off 2 · ZZREL-B");
  await press(confirm, "Ship and invoice");
  await expect(page.getByText(/^BOL \d+ created$/)).toBeVisible();

  // The order shows the instalment delivered and what the line has left.
  await page.goto(`/orders/${orderNo}`);
  await expect(rows.nth(2)).toContainText("Shipped");
  await expect(rows.nth(1)).toContainText("To deliver");
  await expect(panel).toContainText("Remaining600");

  // Then the part no instalment calls off; the instalment still to deliver stays as it is.
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code, { timeout: 30_000 });
  await expect(ready).toHaveCount(2);
  await ready.filter({ hasText: "Not scheduled" }).getByRole("checkbox").check();
  await press(page, "Create shipment…");
  await expect(confirm).toContainText("Not scheduled");
  await press(confirm, "Ship and invoice");
  // The new despatch opens over the list, with a row of its own for the line.
  const note = page.getByRole("dialog", { name: /^BOL \d+$/ });
  await expect(note).toBeVisible();
  // Not Escape: for a moment after the BOL shows, the Create BOL dialog fading out behind it
  // still has the key, and the BOL stays open.
  await press(note, "Close", { exact: true });
  await expect(note).toBeHidden();
  await expect(ready).toHaveCount(1);
  await expect(ready).toContainText("1 · ZZREL-A");
});

test("completing a short job keeps its stock for the call-offs still to ship", async ({
  page,
  rpc,
}) => {
  const { code, orderNo, woNo } = await newJob(rpc);
  await rpc.bookToStock({ woNo, quantity: 990 });
  const order = await rpc.getSalesOrder({ orderNo });
  const lineId = order.lines[0]?.id;
  await rpc.setCallOffs({
    lineId,
    callOffs: [
      { dueOn: businessDaysFromToday(-3), quantity: 500, reference: "ZZREL-A" },
      { dueOn: businessDaysFromToday(90), quantity: 500, reference: "ZZREL-B" },
    ],
  });

  await page.goto(`/production/${woNo}`);
  // The order still has some to ship, so completing the job early is under More.
  await press(page, "More actions", { timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Complete job" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("still has 1,000 to ship, so it stays open and keeps 990");
  await expect(dialog.getByRole("radio", { name: "Write off to waste" })).toHaveCount(0);
  await closeWith(dialog, "Complete job");
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toContainText("Complete");
  await expect(page.getByRole("button", { name: "Close out" })).toHaveCount(0);

  // The line is late by its first call-off, though its own due date is still to come.
  await page.goto(`/orders/${orderNo}`);
  await expect(page.locator('td[data-col="nextDueOn"]')).toContainText("3 days");
  await page.goto(`/order-lines?customer=${code}&dueTo=${businessDaysFromToday(-1)}`);
  await expect(rowWith(page, `${orderNo}/1`)).toBeVisible();
});

test("changes the releases still to come after one shipped over, and fills in the rest", async ({
  page,
  rpc,
}) => {
  const { code, orderNo, woNo } = await newJob(rpc);
  await rpc.bookToStock({ woNo, quantity: 320 });
  const order = await rpc.getSalesOrder({ orderNo });
  const lineId = order.lines[0]!.id;
  const schedule = await rpc.setCallOffs({
    lineId,
    callOffs: [
      { dueOn: businessDaysFromToday(5), quantity: 300, reference: "ZZREL-A" },
      { dueOn: businessDaysFromToday(20), quantity: 300, reference: "ZZREL-B" },
    ],
  });
  await rpc.createDespatch({
    customerCode: code,
    lines: [{ salesOrderLineId: lineId, quantity: 320, callOffId: schedule.callOffs[0]!.id }],
  });

  await page.goto(`/orders/${orderNo}`);
  const panel = page.getByRole("region", { name: "Call-offs for line 1" });
  // 680 are left, 300 of them on the second release.
  await expect(panel).toContainText("Unscheduled380");
  const dialog = await openDialog(panel, "Edit schedule", "Call-offs for line 1");
  await expect(dialog).toContainText("320 shipped");
  const later = businessDaysFromToday(30);
  await dialog.getByLabel("Due date, call-off 2").fill(later);
  // The rest in one go: 200 every week, and the 180 that leaves.
  await fillIn(dialog, {
    "Quantity of each instalment": "200",
    "First instalment's due date": businessDaysFromToday(40),
  });
  await press(dialog, "Fill in 2");
  await expect(dialog.getByLabel("Quantity, call-off 4")).toHaveValue("180");
  await closeWith(dialog, "Save schedule");
  await expect(panel).toContainText("Unscheduled0");
  const [saved] = await rpc.listCallOffs({ orderNo });
  expect(saved!.callOffs.map((c) => c.quantity)).toEqual([300, 300, 200, 180]);
  expect(saved!.callOffs[1]!.dueOn).toBe(later);
});
