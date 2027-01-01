import { expect, type Locator, type Page, test } from "@playwright/test";
import { emailForRoles, pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { delivery, testDate } from "./transport-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

/** A 1×1 PNG, standing in for the camera. */
const PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver" }).format(new Date());

/** A squiggle on the signature pad. */
async function sign(page: Page, pad: Locator) {
  await expect(page).toHaveURL(/[?&]stop=\d/);
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  if (!box) throw new Error("no signature pad");
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 30, { steps: 5 });
  await page.mouse.move(box.x + 160, box.y + box.height - 30, { steps: 5 });
  await page.mouse.up();
}

test("a driver sees their stops on a phone and signs for deliveries, even offline", async ({
  browser,
  page: office,
  request,
}) => {
  // The driver signs in with their own work account; the office links it to their driver.
  const email = emailForRoles(["driver"]);
  const drivers = await rpc<ReadonlyArray<{ code: string; email: string | null }>>(
    request,
    "listDrivers",
    { includeInactive: true },
  );
  const driverCode = drivers.find((d) => d.email === email)?.code ?? testCode().slice(0, 8);
  await rpc(request, "saveDriver", { code: driverCode, name: "ZZ Phone Driver", email });
  await rpc(request, "setDriverActive", { code: driverCode, active: true });
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 5000,
    usualDriverCode: driverCode,
  });
  const palletSize = `${testCode()} x 48`;
  await rpc(request, "upsertPalletSize", {
    code: palletSize,
    description: palletSize,
    stocked: true,
  });
  const date = testDate();
  const first = await delivery(
    request,
    date,
    { lat: 49.1, lng: -122.3 },
    { callAheadNote: "Ring the ZZ dock 30 min out", phone: "604-555-0142" },
  );
  const second = await delivery(
    request,
    date,
    { lat: 49.2, lng: -122.4 },
    { site: { name: "ZZ Dock", phone: "604-555-0143 313", contactName: "ZZ Dana Dock" } },
  );
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: today(),
    truckCode,
    despatchNos: [first.despatchNo, second.despatchNo],
  });

  const page = await pageAs(browser, ["driver"]);
  try {
    await page.setViewportSize({ width: 375, height: 800 });
    // A driver's home is driver mode, on the whole screen.
    await page.goto("/");
    await expect(page).toHaveURL(/\/driver$/);
    await expect(page.getByRole("heading", { name: "Driver mode" })).toBeVisible();
    const tripSection = page.getByRole("region", { name: `RT-${trip.tripNo}` });
    const stop1 = tripSection.getByRole("listitem", { name: `Stop 1: ${first.name}` });
    await expect(stop1).toContainText("1 ZZ Road");
    await expect(stop1).toContainText(`PO PO-${first.code}BOL ${first.despatchNo}`);
    await expect(stop1.getByRole("link", { name: "Call" })).toHaveAttribute(
      "href",
      "tel:6045550142",
    );
    await expect(stop1.getByRole("link", { name: "Navigate" })).toHaveAttribute(
      "href",
      /google\.com\/maps\/dir/,
    );
    // What is on the load, before the form is opened.
    await expect(stop1.getByRole("list", { name: "On this load" })).toContainText("250 ×");
    await expect(stop1).toContainText("Ring the ZZ dock 30 min out");
    await expect(stop1).not.toContainText("Ask for");
    // A site with its own contact says who to ask for, and Call rings the site.
    const stop2 = tripSection.getByRole("listitem", { name: `Stop 2: ${second.name}` });
    await expect(stop2).toContainText("Ask for ZZ Dana Dock");
    // The extension is dialled after a pause, and said on the button.
    await expect(stop2.getByRole("link", { name: "Call ext. 313" })).toHaveAttribute(
      "href",
      "tel:6045550143,313",
    );
    // A tick that never reached the office does not stay on screen as if it had.
    const called = stop1.getByRole("checkbox", { name: `Called ${first.name}` });
    await page.context().setOffline(true);
    await called.click();
    await expect(page.getByText(/The call was not recorded/)).toBeVisible({ timeout: 30_000 });
    await expect(called).not.toBeChecked();
    await page.context().setOffline(false);
    await called.check();
    await expect(stop1.getByRole("checkbox", { name: `Called ${first.name}` })).toBeChecked();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);

    // At the door: short by a pallet, with a photo.
    await stop1.getByRole("button", { name: `Deliver to ${first.name}` }).click();
    const form = page.getByRole("region", { name: `Deliver to ${first.name}` });
    // No longer than the office can take, or it would never leave the phone.
    await form.getByLabel("Received by").fill("Z".repeat(150));
    await expect(form.getByLabel("Received by")).toHaveValue("Z".repeat(100));
    await form.getByLabel("Received by").fill("ZZ Receiver");
    await form.getByRole("radio", { name: "Short" }).click();
    await form.getByRole("button", { name: "Confirm delivery" }).click();
    await expect(form.getByRole("alert")).toContainText("Add a short note");
    await form.getByLabel("What happened? (required)").fill("ZZ one pallet short");
    // What arrived of the line, no more than was shipped, and the empties handed back.
    const arrived = form.getByRole("spinbutton", { name: / delivered$/ });
    await arrived.fill("300");
    await form.getByRole("button", { name: "Confirm delivery" }).click();
    await expect(form.getByRole("alert")).toContainText("Only 250 of");
    await arrived.fill("200");
    await form.getByRole("button", { name: "Count empty pallets collected" }).click();
    await form.getByLabel(`Empty pallets ${palletSize}`).fill("4");
    await form.getByRole("button", { name: "Confirm delivery" }).click();
    await expect(form.getByRole("alert")).toContainText("Get a signature first");
    await sign(page, form.getByLabel(/^Signature: sign/));
    // The phone's Back asks before it throws a signature away.
    await page.goBack();
    const leave = page.getByRole("dialog", { name: "Leave this delivery?" });
    await leave.getByRole("button", { name: "Stay" }).click();
    await expect(form.getByLabel("Received by")).toHaveValue("ZZ Receiver");
    await form.getByLabel("Photo of the delivery").setInputFiles({
      name: "delivery.png",
      mimeType: "image/png",
      buffer: PHOTO,
    });
    await expect(form.getByRole("img", { name: "Delivery" })).toBeVisible();
    await form.getByRole("button", { name: "Confirm delivery" }).click();
    await expect(page.getByRole("heading", { name: "Delivered" })).toBeVisible();
    await expect(page.getByText("Signed and sent to the office.")).toBeVisible();

    // It is on the despatch, and the receipt is its proof of delivery.
    const despatch = await rpc<{
      delivery: { outcome: string; receiverName: string } | null;
      proofOfDelivery: { fileName: string; contentType: string } | null;
    }>(request, "getDespatch", { despatchNo: first.despatchNo });
    expect(despatch.delivery).toMatchObject({ outcome: "short", receiverName: "ZZ Receiver" });
    expect(despatch.proofOfDelivery).toMatchObject({
      fileName: `delivery-${first.despatchNo}.jpg`,
      contentType: "image/jpeg",
    });

    // The trip's BOLs print together, in the order of its stops.
    await office.goto(`/trips?date=${today()}`);
    await office
      .getByRole("article", { name: `RT-${trip.tripNo}` })
      .getByRole("link", { name: "Print 2 BOLs" })
      .click({ timeout: 30_000 });
    await expect(office.getByRole("heading", { level: 1 })).toHaveText("2 BOLs to print");
    await expect(office).toHaveURL(new RegExp(`${first.despatchNo}(%2C|,)${second.despatchNo}`));

    // The office is told it was signed for before cancelling it.
    await office.goto(`/despatches/${first.despatchNo}`);
    await office.getByRole("button", { name: "Cancel BOL" }).click({ timeout: 30_000 });
    await expect(
      office.getByRole("dialog").getByText("ZZ Receiver signed for this shipment."),
    ).toBeVisible();

    // No signal at the next stop: the signature waits on the phone.
    await page.context().setOffline(true);
    await page.getByRole("button", { name: `Next stop: ${second.name}` }).click();
    const next = page.getByRole("region", { name: `Deliver to ${second.name}` });
    // With nothing signed yet, Back goes to the stops.
    await expect(next).toBeVisible();
    await page.goBack();
    await expect(next).toBeHidden();
    await page
      .getByRole("listitem", { name: `Stop 2: ${second.name}` })
      .getByRole("button", { name: `Deliver to ${second.name}` })
      .click();
    await next.getByLabel("Received by").fill("ZZ Second Receiver");
    await sign(page, next.getByLabel(/^Signature: sign/));
    await next.getByRole("button", { name: "Confirm delivery" }).click();
    await expect(page.getByText("Saved on this phone.")).toBeVisible();
    await expect(page.getByText("1 signed delivery waiting to send.")).toBeVisible();
    await page.getByRole("button", { name: "All stops" }).click();
    await expect(page.getByRole("listitem", { name: `Stop 2: ${second.name}` })).toContainText(
      "waiting to send",
    );

    // Opened again with no signal, the phone shows the stops it kept and what waits to send, from
    // the address the installed app opens too.
    await page.waitForFunction(
      async () =>
        navigator.serviceWorker.controller !== null &&
        (await caches.match("/driver?home")) !== undefined,
    );
    await page.reload();
    for (const address of ["/driver", "/"]) {
      await page.goto(address);
      await expect(page).toHaveURL(/\/driver$/);
      await expect(page.getByText("No connection.")).toBeVisible({ timeout: 30_000 });
      await expect(
        page.getByText(/are kept on this phone and sent when there is signal/),
      ).toBeVisible();
      await expect(page.getByText("1 signed delivery waiting to send.")).toBeVisible();
      await expect(page.getByRole("listitem", { name: `Stop 1: ${first.name}` })).toContainText(
        `BOL ${first.despatchNo}`,
      );
    }

    // Back in signal, it goes by itself.
    await page.context().setOffline(false);
    await expect(page.getByText("1 signed delivery waiting to send.")).toBeHidden({
      timeout: 45_000,
    });
    await expect(page.getByRole("listitem", { name: `Stop 2: ${second.name}` })).toContainText(
      "signed by ZZ Second Receiver",
    );
    const done = await rpc<{ status: string }>(request, "getTrip", { tripNo: trip.tripNo });
    expect(done.status).toBe("done");

    // The office sees what the driver recorded on the BOL.
    await office.goto(`/despatches/${first.despatchNo}`);
    const record = office.getByRole("region", { name: "Delivery", exact: true });
    await expect(record).toContainText("Short");
    await expect(record).toContainText("Received by ZZ Receiver");
    await expect(record).toContainText("ZZ one pallet short");
    await expect(record).toContainText("200 of 250 arrived");
    await expect(record).toContainText(`Empty pallets collected: 4 × ${palletSize}`);
    const sizes = await rpc<ReadonlyArray<{ code: string; onHand: number }>>(
      request,
      "listPalletSizes",
      {},
    );
    expect(sizes.find((s) => s.code === palletSize)?.onHand).toBe(4);
    await expect(office.getByText(`delivery-${first.despatchNo}.jpg`)).toBeVisible();
  } finally {
    await page.context().close();
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});

test("a driver is told a load was refused, or that the office cancelled it", async ({
  page,
  request,
}) => {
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
  const date = testDate();
  const refused = await delivery(request, date, { lat: 49.1, lng: -122.3 });
  const cancelled = await delivery(request, date, { lat: 49.2, lng: -122.4 });
  await rpc(request, "createTrip", {
    tripDate: date,
    truckCode,
    despatchNos: [refused.despatchNo, cancelled.despatchNo],
  });
  try {
    await page.goto(`/driver?driver=${driverCode}&date=${date}`);
    await page
      .getByRole("button", { name: `Deliver to ${refused.name}` })
      .click({ timeout: 30_000 });
    let form = page.getByRole("region", { name: `Deliver to ${refused.name}` });
    await form.getByLabel("Received by").fill("ZZ Receiver");
    await form.getByRole("radio", { name: "Refused" }).click();
    await form.getByLabel("What happened? (required)").fill("ZZ wrong size");
    await sign(page, form.getByLabel(/^Signature: sign/));
    await form.getByRole("button", { name: "Confirm delivery" }).click();
    await expect(page.getByRole("heading", { name: "Refused" })).toBeVisible();

    // The office cancels the next BOL while the driver is at its door.
    await page.getByRole("button", { name: `Next stop: ${cancelled.name}` }).click();
    form = page.getByRole("region", { name: `Deliver to ${cancelled.name}` });
    await form.getByLabel("Received by").fill("ZZ Receiver");
    await sign(page, form.getByLabel(/^Signature: sign/));
    await rpc(request, "cancelDespatch", { despatchNo: cancelled.despatchNo, reason: "ZZ test" });
    await form.getByRole("button", { name: "Confirm delivery" }).click();
    await expect(page.getByRole("heading", { name: "Not taken" })).toBeVisible();
    await expect(page.getByText("Call the office before you leave the goods.")).toBeVisible();
    await expect(page.getByText("It goes to the office by itself")).toBeHidden();
  } finally {
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});

test("a load that comes back goes on another trip, and what was recorded can be changed", async ({
  page,
  request,
}) => {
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
  // A load that came back waits for a trip on every day after it did, so it comes back later than
  // any day another test plans (`testDate`).
  const date = testDate().replace(/^\d{4}/, "2098");
  await page.clock.install({ time: new Date(`${date}T20:00:00Z`) });
  // RL One goes by its own clock for when it was: keep what the phone says, as an older page did.
  await page.route("**/rpc*", async (route) => {
    const body = route.request().postData();
    if (!body?.includes('"sentAt"')) return route.fallback();
    await route.continue({ postData: body.replace(/,"sentAt":"[^"]*"/g, "") });
  });
  const drop = await delivery(request, date, { lat: 49.1, lng: -122.3 });
  const newTrip = () =>
    rpc<{ tripNo: number }>(request, "createTrip", {
      tripDate: date,
      truckCode,
      despatchNos: [drop.despatchNo],
    });
  const first = await newTrip();
  try {
    await page.goto(`/driver?driver=${driverCode}&date=${date}`);
    await page
      .getByRole("button", { name: `Not delivered to ${drop.name}` })
      .click({ timeout: 30_000 });
    const failed = page.getByRole("dialog", { name: `Not delivered: BOL ${drop.despatchNo}` });
    await failed.getByRole("button", { name: "Save as not delivered" }).click();
    await expect(failed.getByRole("alert")).toContainText("Say why it was not delivered.");
    await failed.getByRole("button", { name: "Customer closed" }).click();
    await failed.getByRole("button", { name: "Save as not delivered" }).click();
    await expect(page.getByRole("heading", { name: "Not delivered", exact: true })).toBeVisible();
    await expect(page.getByText("Bring the load back with you.")).toBeVisible();

    // The office sees that it needs another trip, and puts it on one.
    await page.goto("/trips/schedule?view=board");
    await expect(page.getByRole("region", { name: "Came back undelivered" })).toContainText(
      `BOL ${drop.despatchNo} · ${drop.name} · Customer closed`,
      { timeout: 30_000 },
    );
    await page.goto(`/trips?date=${date}`);
    await expect(
      page.getByRole("button", { name: `Add BOL ${drop.despatchNo} to a trip` }),
    ).toBeVisible();
    await expect(
      page.getByText(`Came back from RT-${first.tripNo}: Customer closed`),
    ).toBeVisible();
    // Until then it can still be delivered on the first trip.
    await page.goto(`/driver?driver=${driverCode}&date=${date}`);
    const firstTrip = page.getByRole("region", { name: `RT-${first.tripNo}` });
    const afterAll = firstTrip.getByRole("button", { name: `Deliver to ${drop.name} after all` });
    await afterAll.click({ timeout: 30_000 });
    const second = await newTrip();
    // The form that was open says where the load is now, before anyone signs.
    const moved = page.getByRole("region", { name: `Deliver to ${drop.name}` });
    await expect(moved.getByRole("alert")).toContainText(
      `It is on RT-${second.tripNo} now: deliver it there.`,
      { timeout: 30_000 },
    );
    await expect(moved.getByRole("button", { name: "Confirm delivery" })).toBeDisabled();
    await moved.getByRole("button", { name: "All stops" }).click();
    await expect(firstTrip).toContainText(`It is on RT-${second.tripNo} now: deliver it there.`);
    await expect(afterAll).toBeHidden();
    // The new trip has it to do, and comes before the one that is done.
    const secondTrip = page.getByRole("region", { name: `RT-${second.tripNo}` });
    await expect(secondTrip).toContainText("1 of 1 to go");
    await expect(
      secondTrip.getByRole("button", { name: `Deliver to ${drop.name}`, exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: /^RT-/ }).first()).toContainText(
      `RT-${second.tripNo}`,
    );
    await page.goto(`/despatches/${drop.despatchNo}`);
    const attempt = page.getByRole("region", { name: "Not delivered" });
    await expect(attempt).toContainText(
      new RegExp(`Going again \\d\\d/\\d\\d/98 on RT-${second.tripNo}`),
    );
    await expect(attempt).toContainText("Customer closed");

    // Signed for on the second trip, by the wrong name: put right in driver mode.
    await rpc(request, "recordDelivery", {
      tripNo: second.tripNo,
      despatchNo: drop.despatchNo,
      outcome: "delivered",
      receiverName: "ZZ Wrong Name",
      note: "",
      location: null,
      capturedAt: `${date}T21:00:00.000Z`,
      receipt: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3, 4]).toString("base64"),
      idempotencyKey: `zz-change-${drop.despatchNo}`,
    });
    await page.goto(`/driver?driver=${driverCode}&date=${date}`);
    const again = page.getByRole("region", { name: `RT-${second.tripNo}` });
    await again
      .getByRole("button", { name: `Change delivery to ${drop.name}` })
      .click({ timeout: 30_000 });
    const change = page.getByRole("dialog", {
      name: `Change the delivery of BOL ${drop.despatchNo}`,
    });
    await change.getByLabel("Received by").fill("ZZ Right Name");
    await change.getByRole("button", { name: "Save change" }).click();
    await expect(change).toBeHidden();
    await expect(again).toContainText("signed by ZZ Right Name");

    // The office corrects how it went on the BOL, which keeps every record before.
    await page.goto(`/despatches/${drop.despatchNo}`);
    await page.getByRole("button", { name: "Correct delivery record" }).click({ timeout: 30_000 });
    await change.getByRole("radio", { name: "Short" }).click();
    await change.getByLabel("What was wrong").fill("ZZ one bundle short");
    await change.getByLabel("Why change it? (optional)").fill("ZZ customer phoned");
    await change.getByRole("button", { name: "Save change" }).click();
    await expect(change).toBeHidden();
    const record = page.getByRole("region", { name: "Delivery", exact: true });
    await expect(record).toContainText("ZZ one bundle short");
    const earlier = page.getByRole("region", { name: "Earlier delivery records" });
    await expect(earlier.getByRole("listitem")).toHaveCount(3);
    await expect(earlier).toContainText("Customer closed");
    await expect(earlier).toContainText("Received by ZZ Wrong Name");
    await expect(
      earlier.getByRole("listitem").filter({ hasText: "ZZ customer phoned" }),
    ).toContainText("Received by ZZ Right Name");
  } finally {
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});

test("a trip still out at midnight stays on the phone until it is done", async ({
  page,
  request,
}) => {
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
  const yesterday = businessDaysFromToday(-1);
  const drop = await delivery(request, yesterday, { lat: 49.1, lng: -122.3 });
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: yesterday,
    truckCode,
    despatchNos: [drop.despatchNo],
  });
  // One of yesterday's that never left is still the driver's to do.
  const waiting = await delivery(request, yesterday, { lat: 49.1, lng: -122.3 });
  const notStarted = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: yesterday,
    truckCode,
    despatchNos: [waiting.despatchNo],
  });
  await rpc(request, "setTripStatus", { tripNo: trip.tripNo, status: "dispatched" });
  try {
    // The office's new day doesn't lose sight of it.
    const office = await page.context().newPage();
    await office.goto("/trips");
    const left = office.getByRole("region", { name: "Left from earlier days" });
    await expect(left.getByRole("listitem").first()).toContainText(
      new RegExp(`From ${shownDate(yesterday)}: .*trips? still out, .*trips? not started`),
      { timeout: 30_000 },
    );
    await left.getByRole("link", { name: `From ${shownDate(yesterday)}` }).click();
    await expect(office.getByRole("article", { name: `RT-${trip.tripNo}` })).toBeVisible();
    await office.goto("/trips/schedule?view=board");
    await expect(office.getByRole("region", { name: "Left from earlier days" })).toContainText(
      `From ${shownDate(yesterday)}`,
      { timeout: 30_000 },
    );
    await office.close();

    // The phone's clock is just short of today's midnight, and behind the office's.
    await page.clock.install({ time: new Date(`${businessDaysFromToday(0)}T06:55:00Z`) });
    await page.goto(`/driver?driver=${driverCode}`);
    const section = page.getByRole("region", { name: `RT-${trip.tripNo}` });
    await expect(section).toContainText(`from ${shownDate(yesterday)}`, { timeout: 30_000 });
    await expect(page.getByRole("region", { name: `RT-${notStarted.tripNo}` })).toContainText(
      `from ${shownDate(yesterday)}: not started`,
    );
    await section.getByRole("button", { name: `Deliver to ${drop.name}` }).click();
    const form = page.getByRole("region", { name: `Deliver to ${drop.name}` });
    await form.getByLabel("Received by").fill("ZZ Receiver");
    // Over midnight with the form open: what the phone then loads still has the load on it.
    const loaded = page.waitForResponse(
      (r) => r.request().postData()?.includes("getDriverDay") ?? false,
    );
    await page.clock.fastForward("02:00:00");
    await loaded;
    await expect(form.getByLabel("Received by")).toHaveValue("ZZ Receiver");
    await expect(form.getByRole("alert")).toHaveCount(0);
    await sign(page, form.getByLabel(/^Signature: sign/));
    const pressed = Date.now();
    await form.getByRole("button", { name: "Confirm delivery" }).click();
    await expect(page.getByText("Signed and sent to the office.")).toBeVisible();
    await page.getByRole("button", { name: "All stops" }).click();
    await expect(section).toContainText("All delivered");

    // Stamped by the office's clock, not the phone's.
    const { delivery: record } = await rpc<{ delivery: { capturedAt: string } | null }>(
      request,
      "getDespatch",
      { despatchNo: drop.despatchNo },
    );
    expect(Math.abs(Date.parse(record!.capturedAt) - pressed)).toBeLessThan(120_000);
  } finally {
    await rpc(request, "deleteTrip", { tripNo: notStarted.tripNo });
    await rpc(request, "cancelDespatch", { despatchNo: waiting.despatchNo, reason: "ZZ test" });
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});

test("someone who is neither a driver nor shipping staff can't open driver mode", async ({
  browser,
}) => {
  const page = await pageAs(browser, ["sales"]);
  try {
    await page.goto("/driver");
    await expect(page.getByText(/don't have access|no access/i).first()).toBeVisible();
  } finally {
    await page.context().close();
  }
});
