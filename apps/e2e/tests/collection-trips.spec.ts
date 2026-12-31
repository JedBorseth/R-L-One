import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

/**
 * Collections from suppliers: the collection schedule's status and trip (OrderlineBOX
 * PCKe019) and collection trips (PCKm031). ZZ data only.
 */

interface Po {
  readonly poNo: number;
  readonly lines: ReadonlyArray<{ readonly id: number; readonly lineNo: number }>;
}

async function setUp(request: APIRequestContext) {
  const supplierCode = testCode(10);
  const supplierName = `ZZ Supplier ${supplierCode}`;
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });
  const po = await rpc<Po>(request, "createPurchaseOrder", {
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
  await rpc(request, "saveDriver", { code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc(request, "saveTruck", {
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
  request,
}) => {
  const { supplierCode, supplierName, po, truckCode, driverCode } = await setUp(request);
  page.on("dialog", (d) => void d.accept());

  // The schedule records an amended status (UpdateStatus) and filters on it.
  await page.goto(`/collection-schedule?supplier=${supplierCode}`);
  await expect(page.getByRole("heading", { name: "Collection schedule" })).toBeVisible({
    timeout: 30_000,
  });
  const first = page.getByRole("combobox", { name: `Collection status for PO ${po.poNo}/1` });
  await expect(first).toBeVisible({ timeout: 30_000 });
  await first.click();
  await page.getByRole("option", { name: "Ready" }).click();
  await page.getByRole("button", { name: "Update statuses (1)" }).click();
  await expect(page.getByText("1 status updated")).toBeVisible();
  await page.getByLabel("On order", { exact: true }).uncheck();
  await expect(page).toHaveURL(/show=ready%2Ccollected%2Clate|show=ready,collected,late/);
  await expect(page.getByRole("row").filter({ hasText: "ZZ collect 2" })).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "ZZ collect 1" })).toBeVisible();

  // A new collection trip, on the truck, with its usual driver.
  await page.goto("/trips/collections");
  await expect(page.getByRole("heading", { name: "Collection trips" })).toBeVisible();
  // A click before the page hydrates does nothing: try until the dialog opens.
  const dialog = page.getByRole("dialog", { name: "New collection trip" });
  await expect(async () => {
    await page.getByRole("button", { name: "New collection trip" }).click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByRole("combobox", { name: "Truck" }).click();
  await page.getByRole("option", { name: new RegExp(`ZZ Truck ${truckCode}`) }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  const heading = page.getByRole("heading", { name: /^Collection trip RT-\d+$/ });
  await expect(heading).toBeVisible({ timeout: 30_000 });
  const label = ((await heading.textContent()) ?? "").replace("Collection trip ", "");
  await expect(page.getByText(`ZZ Driver ${driverCode}`)).toBeVisible();
  await expect(page.getByText("Nothing to collect yet.")).toBeVisible();

  // Plan the ready line onto it from the schedule.
  await page.goto(`/collection-schedule?supplier=${supplierCode}`);
  const tripSelect = page.getByRole("combobox", { name: `Collection trip for PO ${po.poNo}/1` });
  await expect(tripSelect).toBeVisible({ timeout: 30_000 });
  await tripSelect.click();
  await page.getByRole("option", { name: new RegExp(`^${label} ·`) }).click();
  await expect(tripSelect).toContainText(label);

  // The trip collects it, then goes out and comes back with it.
  await page.goto(`/trips/collections/${label.replace("RT-", "")}`);
  const collections = page.getByRole("list", { name: `Collections on ${label}` });
  await expect(collections).toContainText(supplierName, { timeout: 30_000 });
  await expect(collections).toContainText(`PO ${po.poNo}/1`);
  await expect(page.getByTestId("collection-pallets")).toHaveText("1 of 4");
  await page.getByRole("button", { name: "Truck has left" }).click();
  await page.getByRole("button", { name: "Back with the goods" }).click();
  await expect(page.getByRole("link", { name: `Receive from ${supplierName}` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Not back yet" })).toBeVisible();

  // Its collection sheet prints the supplier and the line.
  await page.getByRole("link", { name: "Collection sheet" }).click();
  await expect(page.getByRole("heading", { name: `Collection sheet ${label}` })).toBeVisible({
    timeout: 30_000,
  });
  const sheet = await downloadPdf(page);
  expect(sheet.text).toContain(supplierName);
  expect(sheet.text).toContain(`${po.poNo}/1`);

  // Done marked the line collected; the schedule shows it with its trip.
  await page.goto(`/collection-schedule?supplier=${supplierCode}&show=collected`);
  const row = page.getByRole("row").filter({ hasText: "ZZ collect 1" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByRole("link", { name: label })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "ZZ collect 2" })).toBeHidden();
});

test("zones and colours the schedule, and a driver collects on the phone", async ({
  page,
  request,
}) => {
  const { supplierCode, supplierName, po, truckCode, driverCode } = await setUp(request);
  const date = businessDaysFromToday(3);
  // The supplier's post code maps to a zone in green (Setup > Freight, PCKm020).
  const zone = testCode(8);
  const postcode = testCode(6);
  await rpc(request, "upsertReferenceCode", { kind: "zone", code: zone, description: "ZZ zone" });
  await rpc(request, "updateSupplier", { code: supplierCode, postcode: `${postcode} 1` });
  await rpc(request, "saveDeliveryPostCode", {
    postcode,
    allCodes: true,
    zoneCode: zone,
    colour: "green",
  });
  const trip = await rpc<{ tripNo: number }>(request, "createCollectionTrip", {
    tripDate: date,
    truckCode,
    poLineIds: po.lines.map((l) => l.id),
  });
  const label = `RT-${trip.tripNo}`;

  try {
    // The schedule sorts and groups by zone, each row in its post code's colour.
    await page.goto(`/collection-schedule?supplier=${supplierCode}&sort=zone`);
    const row = page.getByRole("row").filter({ hasText: "ZZ collect 1" });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toHaveAttribute("data-postcode-colour", "green");
    await expect(row).toContainText(zone);
    await expect(page.getByText(`Zone ${zone}`)).toBeVisible();
    await expect(page.getByText(`Zone ${zone}`)).toContainText("2 lines");

    // Plan the day leaves the truck out: it is out collecting.
    const settings = await rpc<{ plantLocation: unknown }>(request, "getTransportSettings", null);
    if (!settings.plantLocation) {
      await rpc(request, "updateTransportSettings", {
        ...settings,
        plantLocation: { lat: 49.05, lng: -122.38 },
      });
    }
    await page.goto(`/trips?date=${date}`);
    const plan = page.getByRole("dialog", { name: "Plan the day" });
    await expect(async () => {
      await page.getByRole("button", { name: "Plan the day" }).click();
      await expect(plan).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    const ours = plan.locator("label").filter({ hasText: `ZZ Truck ${truckCode}` });
    await expect(ours).toContainText(`out collecting, ${label}`, { timeout: 30_000 });
    await expect(ours.getByRole("checkbox")).not.toBeChecked();
    await page.keyboard.press("Escape");

    // The driver sees the collections on the phone and collects them one by one.
    await page.goto(`/driver?driver=${driverCode}&date=${date}`);
    const run = page.getByRole("region", { name: `Collections ${label}` });
    await expect(run).toContainText(supplierName, { timeout: 30_000 });
    await expect(run).toContainText("2 of 2 to collect");
    await run
      .getByRole("button", { name: `Collected from ${supplierName}, PO ${po.poNo}/1` })
      .click();
    await expect(run).toContainText("1 of 2 to collect");
    await run
      .getByRole("button", { name: `Collected from ${supplierName}, PO ${po.poNo}/2` })
      .click();
    await expect(run).toContainText("All collected");

    // The office sees both lines collected, and the trip done.
    await page.goto(`/collection-schedule?supplier=${supplierCode}&show=collected`);
    await expect(page.getByRole("row").filter({ hasText: "ZZ collect 2" })).toBeVisible({
      timeout: 30_000,
    });
    const done = await rpc<{ status: string }>(request, "getCollectionTrip", {
      tripNo: trip.tripNo,
    });
    expect(done.status).toBe("done");
  } finally {
    await rpc(request, "deleteDeliveryPostCode", { postcode });
  }
});

test("collects part of a line with its pallets by type, and plans the rest on a second trip", async ({
  page,
  request,
}) => {
  const { supplierCode, po, truckCode } = await setUp(request);
  const date = businessDaysFromToday(4);
  const line = po.lines[1]!; // 20 EAC
  const name = `PO ${po.poNo}/${line.lineNo}`;
  const palletType = testCode(8);
  await rpc(request, "upsertReferenceCode", {
    kind: "pallet_type",
    code: palletType,
    description: "ZZ e2e pallet",
    attributes: { weightKg: 20 },
  });
  const first = await rpc<{ tripNo: number }>(request, "createCollectionTrip", {
    tripDate: date,
    truckCode,
    poLineIds: [line.id],
  });
  const second = await rpc<{ tripNo: number }>(request, "createCollectionTrip", {
    tripDate: date,
    truckCode,
  });
  const tripQty = async (tripNo: number) =>
    (
      await rpc<{ collections: ReadonlyArray<{ tripQty: number }> }>(request, "getCollectionTrip", {
        tripNo,
      })
    ).collections[0]?.tripQty;

  // The first trip is to fetch 5 of the 20, on two pallets of the new type.
  await page.goto(`/trips/collections/${first.tripNo}`);
  const quantity = page.getByRole("spinbutton", { name: `Quantity to collect for ${name}` });
  await expect(quantity).toBeVisible({ timeout: 30_000 });
  await quantity.fill("5");
  await quantity.press("Tab");
  await expect.poll(() => tripQty(first.tripNo), { timeout: 15_000 }).toBe(5);

  await page.getByRole("button", { name: `Pallet types for ${name}` }).click();
  const types = page.getByRole("dialog", { name: `Pallets for ${name}` });
  await types.getByRole("spinbutton", { name: `${palletType} pallets` }).fill("2");
  await expect(types.getByTestId("pallet-types-total")).toHaveText("2 pallets in all");
  await types.getByRole("button", { name: "Save" }).click();
  await expect(types).toBeHidden();
  const collections = page.getByRole("list", { name: `Collections on RT-${first.tripNo}` });
  await expect(collections).toContainText(`2 × ${palletType}`);
  await expect(page.getByRole("spinbutton", { name: `Pallets for ${name}` })).toHaveValue("2");

  // Out and back: it collected 5 of the 20.
  await page.getByRole("button", { name: "Truck has left" }).click();
  await page.getByRole("button", { name: "Back with the goods" }).click();
  await expect(collections).toContainText("5 of 20 pcs collected");

  // The schedule offers the rest for another trip.
  await page.goto(`/collection-schedule?supplier=${supplierCode}`);
  const row = page.getByRole("row").filter({ hasText: "ZZ collect 2" });
  await expect(row).toContainText("collected part; 15 left", { timeout: 30_000 });
  await row.getByRole("combobox", { name: `Collection trip for ${name}` }).click();
  await page.getByRole("option", { name: new RegExp(`^RT-${second.tripNo} ·`) }).click();
  await expect(row.getByRole("combobox", { name: `Collection trip for ${name}` })).toContainText(
    `RT-${second.tripNo}`,
  );
  expect(await tripQty(second.tripNo)).toBe(15);
});
