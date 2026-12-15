import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

/** A day of its own, far from any real one, so no other test's despatches land on it. */
const testDate = () => {
  const year = 2040 + Math.floor(Math.random() * 50);
  const month = String(1 + Math.floor(Math.random() * 12)).padStart(2, "0");
  const day = String(1 + Math.floor(Math.random() * 28)).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

/** A made-up ZZ customer on the map, with one pallet shipped on our truck that day. */
async function delivery(
  request: APIRequestContext,
  date: string,
  location: { lat: number; lng: number },
  deliveryWindow = "any",
) {
  const { code, woNo } = await newJob(request);
  await rpc(request, "updateCustomer", { code, location, city: "Testville", region: "BC" });
  await rpc(request, "bookToStock", { woNo, quantity: 250, pallets: [{ quantity: 250 }] });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const despatch = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    despatchDate: date,
    deliveryMethod: "own_truck",
    deliveryWindow,
    grossWeight: 400,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 250 }],
  });
  return { code, despatchNo: despatch.despatchNo };
}

test("plans the day's deliveries into a trip, morning stop first, and sends it out", async ({
  page,
  request,
}) => {
  const date = testDate();
  const driverCode = testCode().slice(0, 8);
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveDriver", { code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 2,
    maxWeightLb: 2000,
    usualDriverCode: driverCode,
  });
  const anyTime = await delivery(request, date, { lat: 49.1, lng: -122.3 });
  const morning = await delivery(request, date, { lat: 49.2, lng: -122.6 }, "am");
  // Trips start from the plant: put it on the map if nobody has yet.
  const settings = await rpc<{ plantLocation: unknown }>(request, "getTransportSettings", null);
  if (!settings.plantLocation) {
    await rpc(request, "updateTransportSettings", {
      ...settings,
      plantLocation: { lat: 49.05, lng: -122.38 },
    });
  }

  await page.goto(`/trips?date=${date}`);
  await expect(page.getByRole("heading", { name: "Waiting for a trip (2)" })).toBeVisible();
  await expect(page.getByRole("link", { name: String(anyTime.despatchNo) })).toBeVisible();
  await expect(page.getByRole("link", { name: String(morning.despatchNo) })).toBeVisible();

  // Only our truck runs today (other tests' trucks may be about); it takes both pallets in
  // one trip, the morning stop first.
  await page.getByRole("button", { name: "Plan the day" }).click();
  const plan = page.getByRole("dialog", { name: "Plan the day" });
  for (const box of await plan.getByRole("checkbox").all()) {
    const name = await box.evaluate((el) => el.closest("label")?.textContent ?? "");
    if (!name.includes(truckCode)) await box.uncheck();
  }
  const ours = plan.getByRole("region", { name: "Planned trip 1" });
  await expect(ours).toContainText(`ZZ Truck ${truckCode}`);
  await expect(plan.getByRole("region", { name: "Planned trip 2" })).toHaveCount(0);
  await expect(ours.getByRole("listitem").first()).toContainText(String(morning.despatchNo));
  await plan.getByRole("button", { name: "Use this plan" }).click();
  await expect(plan).toBeHidden();
  await expect(page.getByRole("heading", { name: /Waiting for a trip/ })).toBeHidden();

  const trip = page.getByRole("article").filter({ hasText: String(morning.despatchNo) });
  await expect(trip).toContainText(String(anyTime.despatchNo));
  await expect(trip.getByRole("link", { name: /Google Maps/ }).first()).toHaveAttribute(
    "href",
    /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/,
  );
  const stops = trip.getByRole("listitem");
  await expect(stops.first()).toContainText(String(morning.despatchNo));
  await expect(stops.first()).toContainText("Morning");
  await expect(stops.first()).toContainText(/ETA \d\d:\d\d/);

  // Reorder by hand: the other stop first.
  await trip.getByRole("button", { name: `Move despatch ${anyTime.despatchNo} up` }).click();
  await expect(stops.first()).toContainText(String(anyTime.despatchNo));

  // It fits a phone.
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(trip).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

  // Out on the road it is locked.
  await trip.getByRole("button", { name: "Send out" }).click();
  await expect(trip).toContainText("Out");
  await expect(
    trip.getByRole("button", { name: `Move despatch ${anyTime.despatchNo} up` }),
  ).toHaveCount(0);
  await trip.getByRole("button", { name: "Mark done" }).click();
  await expect(trip).toContainText("Done");
  await rpc(request, "setTruckActive", { code: truckCode, active: false });
});

test("starts a trip by hand from a waiting despatch, with the truck's usual driver", async ({
  page,
  request,
}) => {
  const date = testDate();
  const driverCode = testCode().slice(0, 8);
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveDriver", { code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 1,
    maxWeightLb: 2000,
    usualDriverCode: driverCode,
  });
  const stop = await delivery(request, date, { lat: 49.1, lng: -122.3 });

  await page.goto(`/trips?date=${date}`);
  await page.getByRole("button", { name: `Add despatch ${stop.despatchNo} to a trip` }).click();
  await page.getByRole("menuitem", { name: "New trip" }).click();
  const dialog = page.getByRole("dialog", { name: "New trip" });
  await dialog.getByRole("combobox", { name: "Truck", exact: true }).click();
  await page.getByRole("option", { name: new RegExp(`ZZ Truck ${truckCode}`) }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();

  const trip = page.getByRole("article").filter({ hasText: `ZZ Truck ${truckCode}` });
  await expect(trip).toContainText(`ZZ Driver ${driverCode}`);
  await expect(trip).toContainText(String(stop.despatchNo));
  await expect(trip).toContainText("1 / 1");

  // A sheet pallet takes two floor spots: the truck is over.
  await trip.getByLabel(`Spots for despatch ${stop.despatchNo}`).fill("2");
  await trip.getByLabel(`Spots for despatch ${stop.despatchNo}`).blur();
  await expect(trip).toContainText("2 / 1 · over");
  await trip.getByRole("button", { name: /^Delete RT-/ }).click();
  await rpc(request, "setTruckActive", { code: truckCode, active: false });
});
