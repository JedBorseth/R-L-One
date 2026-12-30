import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

test("keeps a truck's registration, tail lift and stacking", async ({ page, request }) => {
  // Wide enough for every column: a narrower screen leaves out the registration.
  await page.setViewportSize({ width: 1920, height: 1080 });
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 12,
    maxWeightLb: 10_000,
  });
  try {
    await page.goto("/setup/transport");
    await expect(page.getByLabel("The plant on the map")).toBeVisible();
    await page.getByRole("button", { name: `Edit ${truckCode}` }).click();
    const dialog = page.getByRole("dialog", { name: `Edit truck ${truckCode}` });
    await dialog.getByLabel("Registration").fill("zz 42 ab");
    await dialog.getByLabel("Vehicle type").fill("Straight truck");
    await dialog.getByLabel("Vehicle height (ft)").fill("13.5");
    await dialog.getByLabel("Length (in)").fill("48");
    await dialog.getByLabel("Width (in)").fill("40");
    await dialog.getByLabel("Stacked high").fill("2");
    await expect(dialog).toContainText("Takes 24 pallets: 12 on the floor, 2 high.");
    await dialog.getByLabel("Tail lift").check();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    const row = page.getByRole("row").filter({ hasText: truckCode });
    await expect(row).toContainText("ZZ 42 AB");
    await expect(row).toContainText("Straight truck");
    await expect(row).toContainText("12 × 2");
    await expect(row).toContainText("Tail lift");
  } finally {
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});

test("plans an order line onto a trip from the schedule, and prints its pick and drop lists", async ({
  page,
  request,
}) => {
  const job = await newJob(request);
  const due = businessDaysFromToday(10);
  // The customer's site needs a tail lift, which the truck doesn't have.
  await rpc(request, "updateCustomer", { code: job.code, deliveryRestrictions: ["tail_lift"] });
  const driverCode = testCode().slice(0, 8);
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveDriver", { code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 10_000,
    usualDriverCode: driverCode,
  });
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: due,
    truckCode,
  });
  const label = `RT-${trip.tripNo}`;
  const order = `${job.orderNo}/1`;

  try {
    // The schedule lists the line, unplanned and short of stock; plan it onto the trip.
    await page.goto(`/trips/schedule?from=${due}&to=${due}`);
    const row = page.getByRole("row").filter({ hasText: order });
    await expect(row).toContainText(`PO-${job.code}`);
    await expect(row).toContainText("1,000");
    await page.getByRole("combobox", { name: `Trip for order ${order}` }).click();
    await page.getByRole("option", { name: new RegExp(`^${label} `) }).click();
    await expect(page.getByText(`Order ${order} on ${label}`)).toBeVisible();
    await expect(page.getByRole("combobox", { name: `Trip for order ${order}` })).toContainText(
      label,
    );
    // Only unplanned lines: it's gone.
    await page.goto(`/trips/schedule?from=${due}&to=${due}&planned=unplanned`);
    await expect(
      page.getByRole("table", { name: "Delivery schedule" }).or(page.getByText("No order lines")),
    ).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: order })).toHaveCount(0);

    // The trip shows the planned line, its pallets, and that the truck has no tail lift.
    await page.goto(`/trips?date=${due}`);
    const card = page.getByRole("article", { name: label });
    const planned = card.getByRole("region", { name: `Order lines planned on ${label}` });
    await expect(planned).toContainText(`Order ${order}`);
    await expect(planned).toContainText("4 pallets");
    await expect(card.getByRole("list", { name: "Delivery restrictions" })).toContainText(
      "needs tail lift",
    );

    // Its pick list and drop list, each a one-page PDF.
    await card.getByRole("link", { name: "Pick list" }).click();
    await expect(page.getByRole("heading", { name: `Pick list ${label}` })).toBeVisible({
      timeout: 30_000,
    });
    const pick = await downloadPdf(page);
    expect(pick.fileName).toBe(`Pick list ${label}.pdf`);
    expect(pick.pages).toHaveLength(1);
    expect(pick.text).toContain(label);
    expect(pick.text).toContain("PLANNED ORDER LINES, NOT ON A BOL YET");
    expect(pick.text).toContain(order);
    await page.getByRole("link", { name: "Drop list" }).click();
    await expect(page.getByRole("heading", { name: `Drop list ${label}` })).toBeVisible();
    const drop = await downloadPdf(page);
    expect(drop.pages).toHaveLength(1);
    expect(drop.text).toContain(label);
    expect(drop.text).toContain(`ZZ Truck ${truckCode}`);
    expect(drop.text).toContain(`ZZ Driver ${driverCode}`);

    // A trip has no page of its own, so the breadcrumbs name it without linking to it.
    const crumbs = page.getByRole("navigation", { name: "breadcrumb" });
    await expect(crumbs).toContainText(`Trip ${trip.tripNo}`);
    await expect(crumbs.getByRole("link")).toHaveText(["Trips"]);

    // Every trip across days, by truck.
    await page.goto(`/trips/list?from=${due}&to=${due}&truck=${truckCode}`);
    const listed = page.getByRole("row").filter({ hasText: label });
    await expect(listed).toContainText(`ZZ Truck ${truckCode}`);
    await expect(listed).toContainText("Planned");

    // By day: the line is on the first day's table, not covered by stock.
    await page.goto(`/trips/by-day?from=${due}`);
    const line = page.getByRole("row").filter({ hasText: order });
    await expect(line).toBeVisible();
    await expect(line).not.toHaveAttribute("data-covered", "true");
  } finally {
    await rpc(request, "deleteTrip", { tripNo: trip.tripNo });
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});
