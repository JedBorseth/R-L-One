import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { testCode } from "./quotes-helpers.ts";
import { addCode, closeWith } from "./records.ts";
import { choose, contains, openDialog, press, rowWith, says, shows } from "./screen.ts";

test.describe.configure({ timeout: 180_000 });

/**
 * Collections from suppliers: the collection schedule's status and trip (OrderlineBOX
 * PCKe019) and collection trips (PCKm031). ZZ data only.
 */

async function setUp(rpc: Rpc) {
  const supplierCode = testCode(10);
  const supplierName = `ZZ Supplier ${supplierCode}`;
  await rpc.createSupplier({ code: supplierCode, name: supplierName });
  const po = await rpc.createPurchaseOrder({
    type: "sundry",
    supplierCode,
    lines: [1, 2].map((n) => ({
      description: `ZZ collect ${n}`,
      quantity: 10 * n,
      unitCode: "EAC",
      price: 1,
      dueOn: businessDaysFromToday(3),
    })),
  });
  const driverCode = testCode(8);
  const truckCode = testCode(8);
  await rpc.saveDriver({ code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc.saveTruck({
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 4,
    maxWeightLb: 5000,
    usualDriverCode: driverCode,
  });
  return { supplierCode, supplierName, po, truckCode, driverCode };
}

test("sets collection statuses, plans a line onto a collection trip and collects it", async ({
  page,
  rpc,
}) => {
  const { supplierCode, supplierName, po, truckCode, driverCode } = await setUp(rpc);
  page.on("dialog", (d) => void d.accept());

  // The schedule records an amended status (UpdateStatus) and filters on it.
  await page.goto(`/collection-schedule?supplier=${supplierCode}`);
  await expect(page.getByRole("heading", { name: "Collection schedule" })).toBeVisible();
  const first = page.getByRole("combobox", { name: `Collection status for PO ${po.poNo}/1` });
  await expect(first).toBeVisible();
  await first.click();
  await page.getByRole("option", { name: "Ready" }).click();
  await press(page, "Update statuses (1)");
  await expect(page.getByText("1 status updated")).toBeVisible();
  await page.getByLabel("On order", { exact: true }).uncheck();
  await expect(page).toHaveURL(/show=ready%2Ccollected%2Clate|show=ready,collected,late/);
  await expect(rowWith(page, "ZZ collect 2")).toBeHidden();
  await expect(rowWith(page, "ZZ collect 1")).toBeVisible();

  // A new collection trip, on the truck, with its usual driver.
  await page.goto("/trips/collections");
  await expect(page.getByRole("heading", { name: "Collection trips" })).toBeVisible();
  // A click before the page hydrates does nothing: try until the dialog opens.
  const dialog = page.getByRole("dialog", { name: "New collection trip" });
  await expect(async () => {
    await press(page, "New collection trip");
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await choose(dialog, "Truck", new RegExp(`ZZ Truck ${truckCode}`));
  await press(dialog, "Save");
  const heading = page.getByRole("heading", { name: /^Collection trip RT-\d+$/ });
  await expect(heading).toBeVisible();
  const label = ((await heading.textContent()) ?? "").replace("Collection trip ", "");
  await shows(page, `ZZ Driver ${driverCode}`, "Nothing to collect yet.");

  // Plan the ready line onto it from the schedule.
  await page.goto(`/collection-schedule?supplier=${supplierCode}`);
  const tripSelect = page.getByRole("combobox", { name: `Collection trip for PO ${po.poNo}/1` });
  await expect(tripSelect).toBeVisible();
  await tripSelect.click();
  await page.getByRole("option", { name: new RegExp(`^${label} ·`) }).click();
  await expect(tripSelect).toContainText(label);

  // The trip collects it, then goes out and comes back with it.
  await page.goto(`/trips/collections/${label.replace("RT-", "")}`);
  const collections = page.getByRole("list", { name: `Collections on ${label}` });
  await says(collections, supplierName, `PO ${po.poNo}/1`);
  await expect(page.getByTestId("collection-pallets")).toHaveText("1 of 4");
  await press(page, "Truck has left");
  await press(page, "Back with the goods");
  await expect(page.getByRole("link", { name: `Receive from ${supplierName}` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Not back yet" })).toBeVisible();

  // Its collection sheet prints the supplier and the line.
  await page.getByRole("link", { name: "Collection sheet" }).click();
  await expect(page.getByRole("heading", { name: `Collection sheet ${label}` })).toBeVisible();
  const sheet = await downloadPdf(page);
  contains(sheet.text, supplierName, `${po.poNo}/1`);

  // Done marked the line collected; the schedule shows it with its trip.
  await page.goto(`/collection-schedule?supplier=${supplierCode}&show=collected`);
  const row = rowWith(page, "ZZ collect 1");
  await expect(row).toBeVisible();
  await expect(row.getByRole("link", { name: label })).toBeVisible();
  await expect(rowWith(page, "ZZ collect 2")).toBeHidden();
});

test("zones and colours the schedule, and a driver collects on the phone", async ({
  page,
  rpc,
}) => {
  const { supplierCode, supplierName, po, truckCode, driverCode } = await setUp(rpc);
  const date = businessDaysFromToday(3);
  // The supplier's post code maps to a zone in green (Setup > Freight, PCKm020).
  const zone = testCode(8);
  const postcode = testCode(6);
  await addCode(rpc, "zone", zone, "ZZ zone");
  await rpc.updateSupplier({ code: supplierCode, postcode: `${postcode} 1` });
  await rpc.saveDeliveryPostCode({ postcode, allCodes: true, zoneCode: zone, colour: "green" });
  const trip = await rpc.createCollectionTrip({
    tripDate: date,
    truckCode,
    poLineIds: po.lines.map((l) => l.id),
  });
  const label = `RT-${trip.tripNo}`;

  try {
    // The schedule sorts and groups by zone, each row in its post code's colour.
    await page.goto(`/collection-schedule?supplier=${supplierCode}&sort=zone`);
    const row = rowWith(page, "ZZ collect 1");
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("data-postcode-colour", "green");
    await expect(page.getByText(`Zone ${zone}`)).toBeVisible();
    await expect(page.getByText(`Zone ${zone}`)).toContainText("2 lines");

    // Plan the day leaves the truck out: it is out collecting.
    const settings = await rpc.getTransportSettings();
    if (!settings.plantLocation) {
      await rpc.updateTransportSettings({
        ...settings,
        plantLocation: { lat: 49.05, lng: -122.38 },
      });
    }
    await page.goto(`/trips?date=${date}`);
    const plan = page.getByRole("dialog", { name: "Plan the day" });
    await expect(async () => {
      await press(page, "Plan the day");
      await expect(plan).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    const ours = plan.locator("label").filter({ hasText: `ZZ Truck ${truckCode}` });
    await expect(ours).toContainText(`out collecting, ${label}`);
    await expect(ours.getByRole("checkbox")).not.toBeChecked();
    await page.keyboard.press("Escape");

    // The driver sees the collections on the phone and collects them one by one.
    await page.goto(`/driver?driver=${driverCode}&date=${date}`);
    const run = page.getByRole("region", { name: `Collections ${label}` });
    await says(run, supplierName, "2 of 2 to collect");
    await press(run, `Collected from ${supplierName}, PO ${po.poNo}/1`);
    await expect(run).toContainText("1 of 2 to collect");
    await press(run, `Collected from ${supplierName}, PO ${po.poNo}/2`);
    await expect(run).toContainText("All collected");

    // The office sees both lines collected, and the trip done.
    await page.goto(`/collection-schedule?supplier=${supplierCode}&show=collected`);
    await expect(rowWith(page, "ZZ collect 2")).toBeVisible();
    const done = await rpc.getCollectionTrip({ tripNo: trip.tripNo });
    expect(done.status).toBe("done");
  } finally {
    await rpc.deleteDeliveryPostCode({ postcode });
  }
});

test("collects part of a line with its pallets by type, and plans the rest on a second trip", async ({
  page,
  rpc,
}) => {
  const { supplierCode, po, truckCode } = await setUp(rpc);
  const date = businessDaysFromToday(4);
  const line = po.lines[1]!; // 20 EAC
  const name = `PO ${po.poNo}/${line.lineNo}`;
  const palletType = testCode(8);
  await addCode(rpc, "pallet_type", palletType, "ZZ e2e pallet", { weightKg: 20 });
  const first = await rpc.createCollectionTrip({ tripDate: date, truckCode, poLineIds: [line.id] });
  const second = await rpc.createCollectionTrip({ tripDate: date, truckCode });
  const tripQty = async (tripNo: number) =>
    (await rpc.getCollectionTrip({ tripNo })).collections[0]?.tripQty;

  // The first trip is to fetch 5 of the 20, on two pallets of the new type.
  await page.goto(`/trips/collections/${first.tripNo}`);
  const quantity = page.getByRole("spinbutton", { name: `Quantity to collect for ${name}` });
  await expect(quantity).toBeVisible();
  await quantity.fill("5");
  await quantity.press("Tab");
  await expect.poll(() => tripQty(first.tripNo), { timeout: 15_000 }).toBe(5);

  const types = await openDialog(page, `Pallet types for ${name}`, `Pallets for ${name}`);
  await types.getByRole("spinbutton", { name: `${palletType} pallets` }).fill("2");
  await expect(types.getByTestId("pallet-types-total")).toHaveText("2 pallets in all");
  await closeWith(types, "Save");
  const collections = page.getByRole("list", { name: `Collections on RT-${first.tripNo}` });
  await expect(collections).toContainText(`2 × ${palletType}`);
  await expect(page.getByRole("spinbutton", { name: `Pallets for ${name}` })).toHaveValue("2");

  // Out and back: it collected 5 of the 20.
  await press(page, "Truck has left");
  await press(page, "Back with the goods");
  await expect(collections).toContainText("5 of 20 pcs collected");

  // The schedule offers the rest for another trip.
  await page.goto(`/collection-schedule?supplier=${supplierCode}`);
  const row = rowWith(page, "ZZ collect 2");
  await expect(row).toContainText("collected part; 15 left");
  await choose(row, `Collection trip for ${name}`, new RegExp(`^RT-${second.tripNo} ·`));
  await expect(row.getByRole("combobox", { name: `Collection trip for ${name}` })).toContainText(
    `RT-${second.tripNo}`,
  );
  expect(await tripQty(second.tripNo)).toBe(15);
});
