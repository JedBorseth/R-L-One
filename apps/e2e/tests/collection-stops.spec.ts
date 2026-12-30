import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { downloadPdf } from "./pdf-text.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { delivery, testDate } from "./transport-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 240_000 });

/**
 * A collection stop among a delivery trip's drops (docs/transport.md, "Collection stops"):
 * added on the trips board, shown on the collection schedule, the drop list and driver mode,
 * and collected there. ZZ data only.
 */
test("adds a collection stop between drops and the driver collects it on the phone", async ({
  page,
  request,
}) => {
  const date = testDate();
  const supplierCode = testCode("", 10);
  const supplierName = `ZZ Mill ${supplierCode}`;
  await rpc(request, "createSupplier", {
    code: supplierCode,
    name: supplierName,
    addressLines: ["9 ZZ Mill Lane"],
    city: "Milltown",
    location: { lat: 49.15, lng: -122.45 },
  });
  const po = await rpc<{ poNo: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createPurchaseOrder",
    {
      type: "sundry",
      supplierCode,
      lines: [1, 2].map((n) => ({
        description: `ZZ board ${n}`,
        quantity: 10 * n,
        unitCode: "EAC",
        price: 1,
        dueOn: date,
      })),
    },
  );
  const driverCode = testCode().slice(0, 8);
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveDriver", { code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 5000,
    usualDriverCode: driverCode,
  });
  const first = await delivery(request, date, { lat: 49.1, lng: -122.3 });
  const second = await delivery(request, date, { lat: 49.2, lng: -122.6 });
  const settings = await rpc<{ plantLocation: unknown }>(request, "getTransportSettings", null);
  if (!settings.plantLocation) {
    await rpc(request, "updateTransportSettings", {
      ...settings,
      plantLocation: { lat: 49.05, lng: -122.38 },
    });
  }
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: date,
    truckCode,
    despatchNos: [first.despatchNo, second.despatchNo],
  });
  const label = `RT-${trip.tripNo}`;

  try {
    // On the trips board: a collection stop after the first drop, for the first PO line.
    await page.goto(`/trips?date=${date}`);
    const card = page.getByRole("article", { name: label });
    await expect(card).toBeVisible({ timeout: 30_000 });
    const dialog = page.getByRole("dialog", { name: /Add a collection stop/ });
    // A click before the page hydrates does nothing: try until the dialog opens.
    await expect(async () => {
      await card.getByRole("button", { name: "Add collection stop" }).click();
      await expect(dialog).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await dialog.getByRole("combobox", { name: "Supplier" }).click();
    await page.getByRole("option", { name: new RegExp(supplierCode) }).click();
    await dialog.getByRole("combobox", { name: "Where on the trip" }).click();
    await page.getByRole("option", { name: `After drop 1, ${first.name}` }).click();
    await dialog.getByRole("checkbox", { name: `Collect PO ${po.poNo}/1` }).check();
    await dialog.getByRole("button", { name: "Add collection stop" }).click();
    await expect(dialog).toBeHidden();

    // It sits between the drops, timed, marked as a pick-up.
    const stops = card.getByRole("list").first().locator(":scope > li");
    await expect(stops).toHaveCount(3);
    await expect(stops.nth(0)).toContainText(String(first.despatchNo));
    await expect(stops.nth(1)).toContainText("Collection stop");
    await expect(stops.nth(1)).toContainText(supplierName);
    await expect(stops.nth(1)).toContainText(`PO ${po.poNo}/1`);
    await expect(stops.nth(1)).toContainText(/ETA \d\d:\d\d/);
    await expect(stops.nth(2)).toContainText(String(second.despatchNo));

    // It moves like a stop: before the first drop.
    await card
      .getByRole("button", { name: `Move the collection stop at ${supplierName} up` })
      .click();
    await expect(stops.nth(0)).toContainText(supplierName);

    // The collection schedule shows the line on the delivery trip, and puts the other on it.
    await page.goto(`/collection-schedule?supplier=${supplierCode}`);
    const row1 = page.getByRole("row").filter({ hasText: "ZZ board 1" });
    await expect(row1).toBeVisible({ timeout: 30_000 });
    await expect(row1).toContainText(label);
    const tripSelect = page.getByRole("combobox", {
      name: `Collection trip for PO ${po.poNo}/2`,
    });
    await tripSelect.click();
    await page.getByRole("option", { name: new RegExp(`^${label} ·.*ZZ Truck`) }).click();
    await expect(tripSelect).toContainText(label);

    // The drop list prints the pick-up in its place, with what to collect.
    await page.goto(`/trips/${trip.tripNo}/print?doc=drop`);
    await expect(page.getByRole("heading", { name: `Drop list ${label}` })).toBeVisible({
      timeout: 30_000,
    });
    // The PDF's text: the pick-up row first, before the first drop.
    const { text, pages } = await downloadPdf(page);
    expect(pages).toHaveLength(1);
    expect(text).toMatch(/Received by \/ time\s*PICK-UP/);
    const pickupRow = text.slice(text.indexOf("PICK-UP"));
    expect(pickupRow).toContain(`Collect from ${supplierName}`);
    expect(pickupRow).toContain("9 ZZ Mill Lane");
    expect(pickupRow).toContain(`PO ${po.poNo}/1`);
    expect(pickupRow).toContain(`PO ${po.poNo}/2`);
    expect(pickupRow.indexOf(`PO ${po.poNo}/2`)).toBeLessThan(
      pickupRow.indexOf(String(second.despatchNo)),
    );

    // Driver mode on a phone: the stop in its place, collected with one tap.
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`/driver?driver=${driverCode}&date=${date}`);
    const run = page.getByRole("region", { name: label });
    const pickup = run.getByRole("listitem", { name: `Collection stop: ${supplierName}` });
    await expect(pickup).toBeVisible({ timeout: 30_000 });
    await expect(run.locator(":scope > ol > li").first()).toHaveAttribute(
      "aria-label",
      `Collection stop: ${supplierName}`,
    );
    await expect(pickup.getByRole("link", { name: "Navigate" })).toHaveAttribute(
      "href",
      /google\.com\/maps\/dir/,
    );
    await pickup
      .getByRole("button", { name: `Collected from ${supplierName}, PO ${po.poNo}/1` })
      .click();
    await expect(pickup).toContainText("Collected 10 EAC");
    await expect(run).toContainText("3 of 3 to go");
    await pickup
      .getByRole("button", { name: `Collected from ${supplierName}, PO ${po.poNo}/2` })
      .click();
    await expect(pickup).toContainText("Collected 20 EAC");
    await expect(run).toContainText("2 of 3 to go");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  } finally {
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});
