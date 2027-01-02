import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, testCode } from "./print-helpers.ts";
import { closeWith } from "./records.ts";
import { choose, contains, fillIn, openDialog, rowWith, says } from "./screen.ts";

test.describe.configure({ timeout: 180_000 });

test("keeps a truck's registration, tail lift and stacking", async ({ page, rpc }) => {
  // Wide enough for every column: a narrower screen leaves out the registration.
  await page.setViewportSize({ width: 1920, height: 1080 });
  const truckCode = testCode().slice(0, 8);
  await rpc.saveTruck({
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 12,
    maxWeightLb: 10_000,
  });
  try {
    await page.goto("/setup/transport");
    await expect(page.getByLabel("The plant on the map")).toBeVisible();
    const dialog = await openDialog(page, `Edit ${truckCode}`, `Edit truck ${truckCode}`);
    await fillIn(dialog, {
      Registration: "zz 42 ab",
      "Vehicle type": "Straight truck",
      "Vehicle height (ft)": "13.5",
      "Length (in)": "48",
      "Width (in)": "40",
      "Stacked high": "2",
    });
    await expect(dialog).toContainText("Takes 24 pallets: 12 on the floor, 2 high.");
    await dialog.getByLabel("Tail lift").check();
    await closeWith(dialog, "Save");
    const row = rowWith(page, truckCode);
    await says(row, "ZZ 42 AB", "Straight truck", "12 × 2", "Tail lift");
  } finally {
    await rpc.setTruckActive({ code: truckCode, active: false });
  }
});

test("plans an order line onto a trip from the schedule, and prints its pick and drop lists", async ({
  page,
  rpc,
}) => {
  const job = await newJob(rpc);
  const due = businessDaysFromToday(10);
  // The customer's site needs a tail lift, which the truck doesn't have.
  await rpc.updateCustomer({ code: job.code, deliveryRestrictions: ["tail_lift"] });
  const driverCode = testCode().slice(0, 8);
  const truckCode = testCode().slice(0, 8);
  await rpc.saveDriver({ code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc.saveTruck({
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 10_000,
    usualDriverCode: driverCode,
  });
  const trip = await rpc.createTrip({
    tripDate: due,
    truckCode,
  });
  const label = `RT-${trip.tripNo}`;
  const order = `${job.orderNo}/1`;

  try {
    // The schedule lists the line, unplanned and short of stock; plan it onto the trip.
    await page.goto(`/trips/schedule?from=${due}&to=${due}`);
    const row = rowWith(page, order);
    await says(row, `PO-${job.code}`, "1,000");
    await choose(page, `Trip for order ${order}`, new RegExp(`^${label} `));
    await expect(page.getByText(`Order ${order} on ${label}`)).toBeVisible();
    await expect(page.getByRole("combobox", { name: `Trip for order ${order}` })).toContainText(
      label,
    );
    // Only unplanned lines: it's gone.
    await page.goto(`/trips/schedule?from=${due}&to=${due}&planned=unplanned`);
    await expect(
      page.getByRole("table", { name: "Delivery schedule" }).or(page.getByText("No order lines")),
    ).toBeVisible();
    await expect(rowWith(page, order)).toHaveCount(0);

    // The trip shows the planned line, its pallets, and that the truck has no tail lift.
    await page.goto(`/trips?date=${due}`);
    const card = page.getByRole("article", { name: label });
    const planned = card.getByRole("region", { name: `Order lines planned on ${label}` });
    await says(planned, `Order ${order}`, "4 pallets");
    await expect(card.getByRole("list", { name: "Delivery restrictions" })).toContainText(
      "needs tail lift",
    );

    // Its pick list and drop list, each a one-page PDF.
    await card.getByRole("link", { name: "Pick list" }).click();
    await expect(page.getByRole("heading", { name: `Pick list ${label}` })).toBeVisible();
    const pick = await downloadPdf(page);
    expect(pick.fileName).toBe(`Pick list ${label}.pdf`);
    expect(pick.pages).toHaveLength(1);
    contains(pick.text, label, "PLANNED ORDER LINES, NOT ON A BOL YET", order);
    await page.getByRole("link", { name: "Drop list" }).click();
    await expect(page.getByRole("heading", { name: `Drop list ${label}` })).toBeVisible();
    const drop = await downloadPdf(page);
    expect(drop.pages).toHaveLength(1);
    contains(drop.text, label, `ZZ Truck ${truckCode}`, `ZZ Driver ${driverCode}`);

    // A trip has no page of its own, so the breadcrumbs name it without linking to it.
    const crumbs = page.getByRole("navigation", { name: "breadcrumb" });
    await expect(crumbs).toContainText(`Trip ${trip.tripNo}`);
    await expect(crumbs.getByRole("link")).toHaveText(["Trips"]);

    // Every trip across days, by truck.
    await page.goto(`/trips/list?from=${due}&to=${due}&truck=${truckCode}`);
    const listed = rowWith(page, label);
    await says(listed, `ZZ Truck ${truckCode}`, "Planned");

    // By day: the line is on the first day's table, not covered by stock.
    await page.goto(`/trips/by-day?from=${due}`);
    const line = rowWith(page, order);
    await expect(line).toBeVisible();
    await expect(line).not.toHaveAttribute("data-covered", "true");
  } finally {
    await rpc.deleteTrip({ tripNo: trip.tripNo });
    await rpc.setTruckActive({ code: truckCode, active: false });
  }
});
