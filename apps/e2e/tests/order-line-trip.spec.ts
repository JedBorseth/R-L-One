import { businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { newJob, testCode } from "./print-helpers.ts";

// Wide enough for the line's Trip column: a narrower screen leaves it out.
test.use({ viewport: { width: 1920, height: 900 } });
test.describe.configure({ timeout: 180_000 });

test("an order line shows its planned trip, and a new due date takes it off", async ({
  page,
  rpc,
}) => {
  const job = await newJob(rpc);
  const due = businessDaysFromToday(10);
  const newDue = businessDaysFromToday(17);
  const truckCode = testCode().slice(0, 8);
  await rpc.saveTruck({
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 10_000,
  });
  const trip = await rpc.createTrip({
    tripDate: due,
    truckCode,
  });
  const label = `RT-${trip.tripNo}`;

  try {
    const order = await rpc.getSalesOrder({
      orderNo: job.orderNo,
    });
    const lineId = order.lines[0]?.id;
    if (lineId === undefined) throw new Error("the order has no line");
    await rpc.planOrderLines({ tripNo: trip.tripNo, salesOrderLineIds: [lineId] });

    // The line names its trip and the trip's day, linked to the trips board.
    await page.goto(`/orders/${job.orderNo}`);
    const line = page.getByRole("row").filter({ hasText: "ZZ printed carton" });
    await expect(line).toContainText(`Planned on ${label}, ${shownDate(due)}`);
    await expect(line.getByRole("link", { name: label })).toBeVisible();

    // A new due date says the line is planned, and offers to take it off the trip.
    await page.getByRole("button", { name: "Actions for line 1" }).click();
    await page.getByRole("menuitem", { name: "Amend quantity, date or price…" }).click();
    const dialog = page.getByRole("dialog", { name: "Amend line 1" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(`Planned on ${label}`)).toBeHidden();
    await dialog.getByLabel("Due date", { exact: true }).fill(newDue);
    await dialog.getByRole("combobox", { name: "Why it moves" }).click();
    await page.getByRole("option", { name: "Customer asked" }).click();
    await expect(dialog.getByText(`Planned on ${label}`)).toBeVisible();
    const takeOff = dialog.getByRole("checkbox", { name: `Take it off ${label}` });
    await expect(takeOff).toBeChecked();
    await takeOff.uncheck();
    await expect(dialog).toContainText(`The line stays on the trip for ${shownDate(due)}.`);
    await takeOff.check();
    await dialog.getByRole("button", { name: "Save amendment" }).click();

    await expect(page.getByText("Line 1 amended")).toBeVisible();
    await expect(page.getByText(`It was taken off ${label}.`)).toBeVisible();
    await expect(line).toContainText(shownDate(newDue));
    await expect(line).not.toContainText("Planned on");
    await expect(page.getByRole("list", { name: "Line changes" })).toContainText(
      `Taken off ${label}`,
    );
  } finally {
    await rpc.deleteTrip({ tripNo: trip.tripNo });
    await rpc.setTruckActive({ code: truckCode, active: false });
  }
});
