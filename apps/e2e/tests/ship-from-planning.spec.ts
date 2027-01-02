import { businessToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { closeWith } from "./records.ts";
import { linksTo, openDialog, press, rowWith, says } from "./screen.ts";
import { draftBol, readyToShip, restFollows, toShipOf } from "./shipping-helpers.ts";
import { tripWith } from "./transport-helpers.ts";

test.use({ viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 180_000 });

/**
 * The Ship button on the planning views (Trello card 83): the trips day page, the delivery
 * schedule's table and the delivery board ship an order line in a dialog over the view, then
 * open its BOL there. Truck has left warns first while a trip has no stops or lines not shipped
 * (Trello card uzbqB2qN). Every record is a made-up ZZ one.
 */

/** A trip today, on a truck of its own, with the order line planned on it. */
async function plannedToday(
  rpc: Rpc,
  newTruck: (truck: { floorSpots: number; maxWeightLb: number }) => Promise<{ truckCode: string }>,
  lineId: number,
) {
  const { truckCode } = await newTruck({ floorSpots: 20, maxWeightLb: 40_000 });
  const tripNo = await tripWith(rpc, businessToday(), truckCode);
  await rpc.planOrderLines({ tripNo, salesOrderLineIds: [lineId] });
  return tripNo;
}

test("ships part of a trip's planned line from the trips day page, onto the trip", async ({
  page,
  rpc,
  newTruck,
}) => {
  const { lineId, ref } = await readyToShip(rpc, 600);
  const tripNo = await plannedToday(rpc, newTruck, lineId);

  await page.goto(`/trips?date=${businessToday()}&trip=${tripNo}`);
  const trip = page.getByRole("article", { name: `RT-${tripNo}` });
  const planned = trip.getByRole("region", { name: `Order lines planned on RT-${tripNo}` });
  // The Ship button is on the line itself, not one per customer above the lines.
  await press(planned, `Ship order ${ref}`);

  // One line to ship: straight to the BOL, with its quantity to change for a part load.
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await toShipOf(dialog, ref).fill("400");
  await restFollows(dialog, ref);
  await closeWith(dialog, "Ship and invoice");

  // Its BOL opens over the day, which stays where it was.
  const sheet = page.getByRole("dialog", { name: /^BOL \d+$/ });
  await linksTo(sheet, "Print BOL", /\/print\?back=%2Ftrips/);
  await expect(page).toHaveURL(/\/trips\?/);
  await page.keyboard.press("Escape");

  // The BOL is the trip's stop, shown as shipped; the rest of the line is still planned.
  await expect(trip.getByText("Shipped", { exact: true })).toBeVisible();
  await expect(planned.getByRole("button", { name: `Ship order ${ref}` })).toBeVisible();
});

test("warns before Truck has left while a trip has no stops or lines not shipped", async ({
  page,
  rpc,
  newTruck,
}) => {
  const { code, lineId, ref } = await readyToShip(rpc, 600);
  const tripNo = await plannedToday(rpc, newTruck, lineId);

  await page.goto(`/trips?date=${businessToday()}&trip=${tripNo}`);
  const trip = page.getByRole("article", { name: `RT-${tripNo}` });

  // No stops yet: the warning lists the planned line, and the truck can't leave.
  await press(trip, "Truck has left");
  const warning = page.getByRole("alertdialog", { name: `RT-${tripNo} has no stops` });
  const lines = warning.getByRole("table", { name: `Lines not shipped on RT-${tripNo}` });
  const row = rowWith(lines, ref);
  await says(row, code, "1,000");
  await expect(warning.getByRole("button", { name: "Truck has left anyway" })).toHaveCount(0);
  await closeWith(warning, "Go back");
  await expect(trip).toContainText("Planned");

  // Ship part of it from the warning: the BOL becomes the trip's stop.
  await press(trip, "Truck has left");
  await press(row, `Ship order ${ref}`);
  await expect(warning).toBeHidden();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await toShipOf(dialog, ref).fill("400");
  await restFollows(dialog, ref);
  await closeWith(dialog, "Ship and invoice");
  await expect(page.getByRole("dialog", { name: /^BOL \d+$/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trip.getByText("Shipped", { exact: true })).toBeVisible();

  // The rest is still not shipped: the warning says so, and the truck can leave anyway.
  await press(trip, "Truck has left");
  const rest = page.getByRole("alertdialog", { name: `RT-${tripNo} has lines not shipped` });
  await expect(rowWith(rest, ref)).toContainText("600");
  await closeWith(rest, "Truck has left anyway");
  await expect(trip).toContainText("Out");
  await expect(trip.getByRole("button", { name: "Truck is back" })).toBeVisible();
});

test("ships from the delivery schedule table, prints the BOL and comes back", async ({
  page,
  rpc,
}) => {
  const { line, ref } = await readyToShip(rpc);
  await page.goto(`/trips/schedule?from=${line.dueOn}&to=${line.dueOn}`);
  const row = rowWith(page, ref);
  const dialog = await openDialog(row, `Ship order ${ref}`, "Create BOL", { timeout: 30_000 });
  await expect(toShipOf(dialog, ref)).toHaveValue("1000");
  await closeWith(dialog, "Ship and invoice");

  // Shipped in full, the line leaves the schedule; its BOL stays open over it.
  const sheet = page.getByRole("dialog", { name: /^BOL \d+$/ });
  await expect(sheet).toBeVisible();
  // Not `row`: the BOL lists the same order line, and the page behind it is hidden from roles.
  await expect(rowWith(sheet, ref)).toBeVisible();
  await expect(page.locator("main tr").filter({ hasText: ref })).toHaveCount(0);
  await sheet.getByRole("link", { name: "Print BOL" }).click();
  await expect(page).toHaveURL(/\/despatches\/\d+\/print\?back=/);
  // The way back to the days it came from, not the sidebar's link to the schedule.
  await page.locator('main a[href^="/trips/schedule?from="]').click();
  await expect(page).toHaveURL(new RegExp(`/trips/schedule\\?from=${line.dueOn}`));
});

test("confirms a delivery board card's printed BOL from its Ship button", async ({ page, rpc }) => {
  const { code, line, lineId, ref, orderNo } = await readyToShip(rpc);
  const draftNo = await draftBol(rpc, code, lineId, 1000);
  await rpc.setRecordWatch({ kind: "salesOrder", key: String(orderNo), watching: true });

  await page.goto(`/trips/schedule?view=board&starred=true&week=${line.dueOn}`);
  const card = page.locator("[data-delivery-card]").filter({
    has: page.getByRole("button", { name: new RegExp(`^Order ${ref} for `) }),
  });
  await expect(card).toContainText(`BOL D${draftNo}`);
  await press(card, `Ship order ${ref}`);

  // On a printed BOL, Ship confirms that draft with what was loaded.
  const confirm = page.getByRole("dialog", { name: `Confirm D${draftNo}` });
  await closeWith(confirm, "Ship and invoice");
  await expect(page.getByRole("dialog", { name: /^BOL \d+$/ })).toBeVisible();
  await expect(page).toHaveURL(/\/trips\/schedule\?view=board/);
  await expect(card).toHaveCount(0);
});
