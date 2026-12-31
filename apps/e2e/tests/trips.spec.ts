import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { openCommandMenu } from "./command-menu.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { delivery, testDate } from "./transport-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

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
  const morning = await delivery(
    request,
    date,
    { lat: 49.2, lng: -122.6 },
    { deliveryWindow: "am" },
  );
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
  await expect(stops.first()).toContainText(`PO PO-${morning.code}BOL ${morning.despatchNo}`);
  await expect(stops.first()).toContainText("Morning");
  await expect(stops.first()).toContainText(/ETA \d\d:\d\d/);

  // Reorder by hand: the other stop first.
  await trip.getByRole("button", { name: `Move BOL ${anyTime.despatchNo} up` }).click();
  await expect(stops.first()).toContainText(String(anyTime.despatchNo));

  // Planning again says which trip goes, and the driver who goes with it.
  const label = await trip.getAttribute("aria-label");
  await page.getByRole("button", { name: "Plan the day" }).click();
  await expect(plan.getByRole("region", { name: "Trips replaced" })).toContainText(
    `${label} · ZZ Truck ${truckCode} · ZZ Driver ${driverCode}`,
  );
  await plan.getByRole("button", { name: "Cancel" }).click();
  await expect(plan).toBeHidden();

  // It fits a phone.
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(trip).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

  // Out on the road it is locked.
  await trip.getByRole("button", { name: "Truck has left" }).click();
  await expect(trip).toContainText("Out");
  await expect(trip.getByRole("button", { name: `Move BOL ${anyTime.despatchNo} up` })).toHaveCount(
    0,
  );
  await trip.getByRole("button", { name: "Truck is back" }).click();
  await expect(trip).toContainText("Done");
  await rpc(request, "setTruckActive", { code: truckCode, active: false });
});

test("asks where an address is when Plan the day can't place it, and plans it then", async ({
  page,
  request,
}) => {
  const date = testDate();
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 4,
    maxWeightLb: 2000,
  });
  // One going to the account's own address, one to a site of its customer's.
  const lost = await delivery(request, date, null);
  const site = await delivery(request, date, null, {
    site: { name: "ZZ Far Yard", addressLines: ["9 ZZ Yard Road"], city: "Othertown" },
  });
  const settings = await rpc<{ plantLocation: unknown }>(request, "getTransportSettings", null);
  if (!settings.plantLocation) {
    await rpc(request, "updateTransportSettings", {
      ...settings,
      plantLocation: { lat: 49.05, lng: -122.38 },
    });
  }

  await page.goto(`/trips?date=${date}`);
  await expect(page.getByRole("link", { name: String(lost.despatchNo) })).toBeVisible();
  await page.getByRole("button", { name: "Plan the day" }).click();
  const plan = page.getByRole("dialog", { name: "Plan the day" });
  const unmapped = plan.getByRole("region", { name: "Not on the map" });
  await expect(unmapped).toContainText("2 addresses have no place on the map");
  await expect(plan).not.toContainText("Nothing to plan for this day");

  // The place, pasted as Google Maps gives it, is kept on the address and the day planned again.
  const place = (name: string) =>
    unmapped
      .getByRole("listitem")
      .filter({ has: page.getByRole("textbox", { name: `Place on the map for ${name}` }) });
  const yard = place("ZZ Far Yard");
  await yard.getByRole("textbox").fill("somewhere near the bridge");
  await yard.getByRole("button", { name: "Save" }).click();
  await expect(yard.getByRole("alert")).toContainText("No place in that");
  await yard
    .getByRole("textbox")
    .fill("https://www.google.com/maps/place/ZZ/@49.2,-122.3,15z/data=!3d49.2!4d-122.3");
  await yard.getByRole("button", { name: "Save" }).click();
  await expect(plan.getByRole("region", { name: "Planned trip 1" })).toContainText(
    String(site.despatchNo),
  );
  await expect(yard).toHaveCount(0);
  // On the site it is for, not on the customer's own address.
  expect(await rpc(request, "listDeliveryAddresses", { customerCode: site.code })).toMatchObject([
    { name: "ZZ Far Yard", location: { lat: 49.2, lng: -122.3 } },
  ]);
  expect(await rpc(request, "getCustomer", { code: site.code })).toMatchObject({ location: null });

  await unmapped.getByRole("textbox").fill("49.21, -122.31");
  await unmapped.getByRole("button", { name: "Save" }).click();
  await expect(unmapped).toHaveCount(0);
  await expect(plan).toContainText(String(lost.despatchNo));
  expect(await rpc(request, "getCustomer", { code: lost.code })).toMatchObject({
    location: { lat: 49.21, lng: -122.31 },
  });
  await rpc(request, "setTruckActive", { code: truckCode, active: false });
});

test("starts a trip by hand from a waiting despatch, with the truck's usual driver", async ({
  page,
  request,
}) => {
  // Its trip is deleted at the end, and a shipped BOL off its trip waits on every day after: later
  // than any day another test plans.
  const date = testDate().replace(/^\d{4}/, "2097");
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
  await page.getByRole("button", { name: `Add BOL ${stop.despatchNo} to a trip` }).click();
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

  // ⌘K finds the trip by its number, and opens it on its own day.
  const { trips } = await rpc<{ trips: ReadonlyArray<{ tripNo: number; truckCode: string }> }>(
    request,
    "getTripBoard",
    { date },
  );
  const tripNo = trips.find((t) => t.truckCode === truckCode)!.tripNo;
  await page.goto("/");
  const { menu, input } = await openCommandMenu(page);
  await input.fill(`trip ${tripNo}`);
  await expect(menu.getByRole("group", { name: "Trips", exact: true })).toContainText(
    `RT-${tripNo}`,
  );
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/trips\\?.*date=${date}`));

  // A sheet pallet takes two floor spots: the truck is over.
  await trip.getByLabel(`Spots for BOL ${stop.despatchNo}`).fill("2");
  await trip.getByLabel(`Spots for BOL ${stop.despatchNo}`).blur();
  await expect(trip).toContainText("2 / 1 · over");
  // Spots that can't be go back to what is saved.
  const spots = trip.getByLabel(`Spots for BOL ${stop.despatchNo}`);
  await spots.fill("99");
  await spots.blur();
  await expect(page.getByText("Floor spots: a whole number from 1 to 60")).toBeVisible();
  await expect(spots).toHaveValue("2");

  // Deleting asks first.
  await trip.getByRole("button", { name: /^Delete RT-/ }).click();
  const sure = page.getByRole("alertdialog", { name: /^Delete RT-/ });
  await expect(sure).toContainText("Its 1 BOL goes back to Waiting for a trip.");
  await sure.getByRole("button", { name: "Cancel" }).click();
  await expect(trip).toBeVisible();
  await trip.getByRole("button", { name: /^Delete RT-/ }).click();
  await sure.getByRole("button", { name: "Delete trip" }).click();
  await expect(trip).toBeHidden();
  await rpc(request, "setTruckActive", { code: truckCode, active: false });
});

test("the BOLs on the print buttons are the BOLs that print, without a cancelled one", async ({
  page,
  request,
}) => {
  // A load that came back waits on every day after, so later than any day another test plans.
  const date = testDate().replace(/^\d{4}/, "2096");
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 5000,
  });
  const stops = [
    await delivery(request, date, { lat: 49.1, lng: -122.3 }),
    await delivery(request, date, { lat: 49.2, lng: -122.4 }),
    await delivery(request, date, { lat: 49.3, lng: -122.5 }),
  ];
  const [back] = stops;
  const { tripNo } = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: date,
    truckCode,
    despatchNos: stops.map((s) => s.despatchNo),
  });
  await page.goto(`/trips?date=${date}`);
  const day = page.getByRole("group", { name: "Print the day" });
  const trip = page.getByRole("article").filter({ hasText: `ZZ Truck ${truckCode}` });
  await expect(day.getByRole("link", { name: "Print 3 BOLs" })).toBeVisible();

  // The first comes back undelivered, and the office cancels it: it stays on the trip as history.
  await rpc(request, "recordNotDelivered", {
    tripNo,
    despatchNo: back!.despatchNo,
    reason: "ZZ customer closed",
    location: null,
    capturedAt: `${date}T20:00:00.000Z`,
    idempotencyKey: `${testCode()}-back`,
  });
  await rpc(request, "cancelDespatch", { despatchNo: back!.despatchNo, reason: "ZZ test" });
  await page.reload();
  await expect(trip).toContainText(String(back!.despatchNo));
  await expect(trip.getByRole("link", { name: "Print 2 BOLs" })).toBeVisible();
  await day.getByRole("link", { name: "Print 2 BOLs" }).click();
  await expect(page).toHaveTitle(/^2 BOLs /);
  await rpc(request, "setTruckActive", { code: truckCode, active: false });
});

test("keeps every press of a stop's arrow, and never undoes a colleague's change", async ({
  page,
  request,
}) => {
  const date = testDate();
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 9000,
  });
  const drops: Array<number> = [];
  for (let i = 0; i < 4; i++) {
    drops.push((await delivery(request, date, { lat: 49.1 + i / 100, lng: -122.3 })).despatchNo);
  }
  const [a, b, c, d] = drops as [number, number, number, number];
  const { tripNo } = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: date,
    truckCode,
    despatchNos: [a, b, c],
  });
  const order = async () =>
    (
      await rpc<{ stops: ReadonlyArray<{ despatchNo: number }> }>(request, "getTrip", { tripNo })
    ).stops.map((s) => s.despatchNo);
  try {
    // On a phone, where a stop's customer keeps room to be read.
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`/trips?date=${date}`);
    const trip = page.getByRole("article", { name: `RT-${tripNo}` });
    const up = trip.getByRole("button", { name: `Move BOL ${c} up` });
    await expect(up).toBeVisible({ timeout: 30_000 });
    const name = trip.getByRole("listitem").first().getByRole("link").first();
    expect((await name.boundingBox())!.width).toBeGreaterThan(90);

    // Two quick presses move it two places.
    await up.click();
    await up.click();
    await expect.poll(order).toEqual([c, a, b]);

    // A colleague adds a BOL; a change made before this screen shows it is refused.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
      await held;
      await route.continue();
    });
    await trip.getByRole("button", { name: `Move BOL ${b} up` }).click();
    await rpc(request, "setTripStops", {
      tripNo,
      stops: [c, a, b, d].map((despatchNo) => ({ despatchNo })),
    });
    release();
    await expect(page.getByText(/Someone else has just changed its stops/)).toBeVisible();
    expect(await order()).toEqual([c, a, b, d]);
  } finally {
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});

test("loads go on a trip as fast as they are pressed, and several at once", async ({
  page,
  request,
}) => {
  const date = testDate();
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 20000,
  });
  try {
    const loads: Array<number> = [];
    for (let i = 0; i < 4; i++) {
      loads.push((await delivery(request, date, { lat: 49.1 + i / 10, lng: -122.3 })).despatchNo);
    }
    const [a, b, c, d] = loads as [number, number, number, number];
    const { tripNo } = await rpc<{ tripNo: number }>(request, "createTrip", {
      tripDate: date,
      truckCode,
    });
    const on = async () =>
      (
        await rpc<{ stops: ReadonlyArray<{ despatchNo: number }> }>(request, "getTrip", { tripNo })
      ).stops.map((s) => s.despatchNo);

    await page.goto(`/trips?date=${date}`);
    const add = (no: number) => page.getByRole("button", { name: `Add BOL ${no} to a trip` });
    await expect(add(d)).toBeVisible({ timeout: 30_000 });
    // One right after another, before the board has shown the first.
    for (const no of [a, b]) {
      await add(no).click();
      await page.getByRole("menuitem", { name: `RT-${tripNo}` }).click();
    }
    await expect.poll(async () => new Set(await on())).toEqual(new Set([a, b]));

    // The rest ticked and added in one go.
    await expect(add(a)).toBeHidden({ timeout: 30_000 });
    await expect(add(b)).toBeHidden();
    await page.getByRole("checkbox", { name: `Pick BOL ${c}` }).click();
    await page.getByRole("checkbox", { name: `Pick BOL ${d}` }).click();
    await page.getByRole("button", { name: "Add 2 to trip" }).click();
    await page.getByRole("menuitem", { name: `RT-${tripNo}` }).click();
    await expect.poll(async () => (await on()).slice(2)).toEqual([c, d]);
    await expect(add(d)).toBeHidden();
  } finally {
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});
