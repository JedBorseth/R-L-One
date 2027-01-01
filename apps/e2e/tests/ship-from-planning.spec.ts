import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";
import { restFollows } from "./shipping-helpers.ts";

test.use({ storageState: STAFF_STATE, viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 180_000 });

/**
 * The Ship button on the planning views (Trello card 83): the trips day page, the delivery
 * schedule's table and the delivery board ship an order line in a dialog over the view, then
 * open its BOL there. Truck has left warns first while a trip has no stops or lines not shipped
 * (Trello card uzbqB2qN). Every record is a made-up ZZ one.
 */

type Ready = { salesOrderLineId: number; orderNo: number; lineNo: number; dueOn: string };

/** A made-up customer's order line for 1,000, due in 10 days, with `stock` booked to stock. */
async function readyLine(page: Page, stock: number) {
  const job = await newJob(page.request);
  await rpc(page.request, "bookToStock", { woNo: job.woNo, quantity: stock });
  const [line] = await rpc<ReadonlyArray<Ready>>(page.request, "listDespatchableLines", {
    customerCode: job.code,
  });
  if (!line) throw new Error("the job's order line is not ready to ship");
  return { ...job, line, ref: `${line.orderNo}/${line.lineNo}` };
}

test("ships part of a trip's planned line from the trips day page, onto the trip", async ({
  page,
}) => {
  const { line, ref } = await readyLine(page, 600);
  const truckCode = testCode().slice(0, 8);
  await rpc(page.request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 20,
    maxWeightLb: 40_000,
  });
  try {
    const today = businessToday();
    const { tripNo } = await rpc<{ tripNo: number }>(page.request, "createTrip", {
      tripDate: today,
      truckCode,
    });
    await rpc(page.request, "planOrderLines", {
      tripNo,
      salesOrderLineIds: [line.salesOrderLineId],
    });

    await page.goto(`/trips?date=${today}&trip=${tripNo}`);
    const trip = page.getByRole("article", { name: `RT-${tripNo}` });
    const planned = trip.getByRole("region", { name: `Order lines planned on RT-${tripNo}` });
    // The Ship button is on the line itself, not one per customer above the lines.
    await planned.getByRole("button", { name: `Ship order ${ref}` }).click();

    // One line to ship: straight to the BOL, with its quantity to change for a part load.
    const dialog = page.getByRole("dialog", { name: "Create BOL" });
    await dialog.getByRole("spinbutton", { name: `Quantity to ship for line ${ref}` }).fill("400");
    await restFollows(dialog, ref);
    await dialog.getByRole("button", { name: "Ship and invoice" }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });

    // Its BOL opens over the day, which stays where it was.
    const sheet = page.getByRole("dialog", { name: /^BOL \d+$/ });
    await expect(sheet.getByRole("link", { name: "Print BOL" })).toHaveAttribute(
      "href",
      /\/print\?back=%2Ftrips/,
    );
    await expect(page).toHaveURL(/\/trips\?/);
    await page.keyboard.press("Escape");

    // The BOL is the trip's stop, shown as shipped; the rest of the line is still planned.
    await expect(trip.getByText("Shipped", { exact: true })).toBeVisible();
    await expect(planned.getByRole("button", { name: `Ship order ${ref}` })).toBeVisible();
  } finally {
    await rpc(page.request, "setTruckActive", { code: truckCode, active: false });
  }
});

test("warns before Truck has left while a trip has no stops or lines not shipped", async ({
  page,
}) => {
  const { code, line, ref } = await readyLine(page, 600);
  const truckCode = testCode().slice(0, 8);
  await rpc(page.request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 20,
    maxWeightLb: 40_000,
  });
  try {
    const today = businessToday();
    const { tripNo } = await rpc<{ tripNo: number }>(page.request, "createTrip", {
      tripDate: today,
      truckCode,
    });
    await rpc(page.request, "planOrderLines", {
      tripNo,
      salesOrderLineIds: [line.salesOrderLineId],
    });

    await page.goto(`/trips?date=${today}&trip=${tripNo}`);
    const trip = page.getByRole("article", { name: `RT-${tripNo}` });

    // No stops yet: the warning lists the planned line, and the truck can't leave.
    await trip.getByRole("button", { name: "Truck has left" }).click();
    const warning = page.getByRole("alertdialog", { name: `RT-${tripNo} has no stops` });
    const lines = warning.getByRole("table", { name: `Lines not shipped on RT-${tripNo}` });
    const row = lines.getByRole("row").filter({ hasText: ref });
    await expect(row).toContainText(code);
    await expect(row).toContainText("1,000");
    await expect(warning.getByRole("button", { name: "Truck has left anyway" })).toHaveCount(0);
    await warning.getByRole("button", { name: "Go back" }).click();
    await expect(warning).toBeHidden();
    await expect(trip).toContainText("Planned");

    // Ship part of it from the warning: the BOL becomes the trip's stop.
    await trip.getByRole("button", { name: "Truck has left" }).click();
    await row.getByRole("button", { name: `Ship order ${ref}` }).click();
    await expect(warning).toBeHidden();
    const dialog = page.getByRole("dialog", { name: "Create BOL" });
    await dialog.getByRole("spinbutton", { name: `Quantity to ship for line ${ref}` }).fill("400");
    await restFollows(dialog, ref);
    await dialog.getByRole("button", { name: "Ship and invoice" }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole("dialog", { name: /^BOL \d+$/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trip.getByText("Shipped", { exact: true })).toBeVisible();

    // The rest is still not shipped: the warning says so, and the truck can leave anyway.
    await trip.getByRole("button", { name: "Truck has left" }).click();
    const rest = page.getByRole("alertdialog", { name: `RT-${tripNo} has lines not shipped` });
    await expect(rest.getByRole("row").filter({ hasText: ref })).toContainText("600");
    await rest.getByRole("button", { name: "Truck has left anyway" }).click();
    await expect(rest).toBeHidden();
    await expect(trip).toContainText("Out");
    await expect(trip.getByRole("button", { name: "Truck is back" })).toBeVisible();
  } finally {
    await rpc(page.request, "setTruckActive", { code: truckCode, active: false });
  }
});

test("ships from the delivery schedule table, prints the BOL and comes back", async ({ page }) => {
  const { line, ref } = await readyLine(page, 1000);
  await page.goto(`/trips/schedule?from=${line.dueOn}&to=${line.dueOn}`);
  const row = page.getByRole("row").filter({ hasText: ref });
  await row.getByRole("button", { name: `Ship order ${ref}` }).click({ timeout: 30_000 });

  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(
    dialog.getByRole("spinbutton", { name: `Quantity to ship for line ${ref}` }),
  ).toHaveValue("1000");
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // Shipped in full, the line leaves the schedule; its BOL stays open over it.
  const sheet = page.getByRole("dialog", { name: /^BOL \d+$/ });
  await expect(sheet).toBeVisible();
  // Not `row`: the BOL lists the same order line, and the page behind it is hidden from roles.
  await expect(sheet.getByRole("row").filter({ hasText: ref })).toBeVisible();
  await expect(page.locator("main tr").filter({ hasText: ref })).toHaveCount(0);
  await sheet.getByRole("link", { name: "Print BOL" }).click();
  await expect(page).toHaveURL(/\/despatches\/\d+\/print\?back=/);
  // The way back to the days it came from, not the sidebar's link to the schedule.
  await page.locator('main a[href^="/trips/schedule?from="]').click();
  await expect(page).toHaveURL(new RegExp(`/trips/schedule\\?from=${line.dueOn}`));
});

test("confirms a delivery board card's printed BOL from its Ship button", async ({ page }) => {
  const { code, line, ref, orderNo } = await readyLine(page, 1000);
  const draft = await rpc<{ draftNo: number }>(page.request, "createDraftDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 1000 }],
  });
  await rpc(page.request, "setRecordWatch", {
    kind: "salesOrder",
    key: String(orderNo),
    watching: true,
  });

  await page.goto(`/trips/schedule?view=board&starred=true&week=${line.dueOn}`);
  const card = page.locator("[data-delivery-card]").filter({
    has: page.getByRole("button", { name: new RegExp(`^Order ${ref} for `) }),
  });
  await expect(card).toContainText(`BOL D${draft.draftNo}`);
  await card.getByRole("button", { name: `Ship order ${ref}` }).click();

  // On a printed BOL, Ship confirms that draft with what was loaded.
  const confirm = page.getByRole("dialog", { name: `Confirm D${draft.draftNo}` });
  await confirm.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(confirm).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("dialog", { name: /^BOL \d+$/ })).toBeVisible();
  await expect(page).toHaveURL(/\/trips\/schedule\?view=board/);
  await expect(card).toHaveCount(0);
});
