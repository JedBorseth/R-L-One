import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";
import { restFollows } from "./shipping-helpers.ts";
import { delivery, testDate } from "./transport-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

/**
 * A BOL off its trip waits on every day from then on, so these are later than any day another
 * test plans (`testDate`).
 */
const lateDate = () => testDate().replace(/^\d{4}/, "2097");

test("ships a delivery tagged blind on a blind BOL, with its morning window for the driver", async ({
  page,
  request,
}) => {
  const date = lateDate();
  const driverCode = testCode().slice(0, 8);
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveDriver", { code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 9000,
    usualDriverCode: driverCode,
  });
  const { code, woNo, orderNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 250, pallets: [{ quantity: 250 }] });
  const site = await rpc<{ id: number }>(request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ End Customer",
    addressLines: ["9 ZZ Yard"],
    city: "Othertown",
  });
  await rpc(request, "updateSalesOrder", { orderNo, deliveryAddressId: site.id });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number; lineNo: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const tag = (name: string, more: object) =>
    rpc<{ tagId: number }>(request, "saveDeliveryTag", { name, colour: "grey", ...more });
  const blindName = `ZZ blind ${testCode()}`;
  const blind = await tag(blindName, { blind: true });
  const early = await tag(`ZZ early ${testCode()}`, { deliveryWindow: "am" });
  try {
    const trip = await rpc<{ tripNo: number }>(request, "createTrip", {
      tripDate: date,
      truckCode,
    });
    await rpc(request, "planOrderLines", {
      tripNo: trip.tripNo,
      salesOrderLineIds: [line.salesOrderLineId],
    });
    await rpc(request, "setDeliveryCardTags", {
      salesOrderLineId: line.salesOrderLineId,
      callOffSeq: null,
      add: [blind.tagId, early.tagId],
      remove: [],
    });

    await page.goto(`/trips?date=${date}`);
    const card = page.getByRole("article", { name: `RT-${trip.tripNo}` });
    const planned = card.getByRole("region", { name: /^Order lines planned on/ });
    await expect(planned).toContainText("Morning", { timeout: 30_000 });
    await expect(planned).toContainText(blindName);

    await card.getByRole("button", { name: `Ship order ${orderNo}/${line.lineNo}` }).click();
    const form = page.getByRole("dialog");
    await expect(form.getByRole("checkbox", { name: /Blind BOL/ })).toBeChecked();
    await expect(form).toContainText("Tagged to ship blind on the delivery board.");
    await expect(form).toContainText("From the delivery board: Morning");
    await restFollows(form, `${orderNo}/${line.lineNo}`);
    await form.getByRole("button", { name: "Ship and invoice" }).click();
    // The new BOL opens over the day; the trip is behind it.
    await expect(page.getByRole("dialog", { name: /^BOL \d+$/ })).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");

    // On the trip as a stop, with the board's word kept though its card is gone.
    await expect(card).toContainText("Shipped", { timeout: 30_000 });
    const { stops } = await rpc<{ stops: ReadonlyArray<{ despatchNo: number }> }>(
      request,
      "getTrip",
      { tripNo: trip.tripNo },
    );
    const despatchNo = stops[0]!.despatchNo;
    expect(await rpc(request, "getDespatch", { despatchNo })).toMatchObject({
      blind: true,
      deliveryWindow: "am",
    });
    await page.goto(`/driver?driver=${driverCode}&date=${date}`);
    const stop = page.getByRole("listitem", { name: /^Stop 1: / });
    await expect(stop).toContainText("Morning", { timeout: 30_000 });
    await expect(stop).toContainText(blindName);
    await expect(stop).toContainText(
      `Blind load. Don't say it is from RL Packaging or ZZ Print ${code}.`,
    );
    // The screen the receiver signs says what the packing slip does: where it goes and the goods,
    // never who sold them.
    await stop.getByRole("button", { name: "Deliver to ZZ End Customer", exact: true }).click();
    const signing = page.getByRole("region", { name: "Deliver to ZZ End Customer" });
    await expect(signing).toContainText(`Packing slip ${despatchNo}`);
    await expect(signing.getByRole("list", { name: "On this load" })).toContainText(
      "250 × ZZ printed carton",
    );
    await expect(signing).not.toContainText(`ZZ Print ${code}`);
    await expect(signing).not.toContainText(/RL Packaging|BOL/);
  } finally {
    await rpc(request, "deleteDeliveryTag", { tagId: blind.tagId });
    await rpc(request, "deleteDeliveryTag", { tagId: early.tagId });
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});

test("a shipped BOL taken off its trip waits in sight, and goes on another day's trip", async ({
  page,
  request,
}) => {
  const date = lateDate();
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 9000,
  });
  const { despatchNo } = await delivery(request, date, { lat: 49.1, lng: -122.3 });
  const newTrip = (tripDate: string, despatchNos: ReadonlyArray<number>) =>
    rpc<{ tripNo: number }>(request, "createTrip", { tripDate, truckCode, despatchNos });
  const nextDay = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const first = await newTrip(nextDay, [despatchNo]);
  const second = await newTrip(nextDay, []);
  const shipDate = async () =>
    (await rpc<{ despatchDate: string }>(request, "getDespatch", { despatchNo })).despatchDate;
  try {
    await page.goto(`/trips?date=${nextDay}`);
    await page
      .getByRole("button", { name: `Take BOL ${despatchNo} off RT-${first.tripNo}` })
      .click({ timeout: 30_000 });
    const waiting = page.getByRole("listitem").filter({
      has: page.getByRole("button", { name: `Add BOL ${despatchNo} to a trip` }),
    });
    await expect(waiting).toContainText(`Shipped, not on a trip: taken off RT-${first.tripNo}`);

    // On the delivery board too, whatever week it shows.
    await page.goto("/trips/schedule?view=board");
    await expect(page.getByRole("region", { name: "Shipped, not on a trip" })).toContainText(
      `BOL ${despatchNo}`,
      { timeout: 30_000 },
    );

    await page.goto(`/trips?date=${nextDay}`);
    await waiting.getByRole("button", { name: `Add BOL ${despatchNo} to a trip` }).click();
    await page.getByRole("menuitem", { name: new RegExp(`^RT-${second.tripNo} `) }).click();
    await expect(page.getByRole("article", { name: `RT-${second.tripNo}` })).toContainText(
      `BOL ${despatchNo}`,
    );
    await expect(waiting).toBeHidden();
    // The ship date is the invoice's date: moving the goods leaves it alone.
    expect(await shipDate()).toBe(date);
  } finally {
    await rpc(request, "setTruckActive", { code: truckCode, active: false });
  }
});
