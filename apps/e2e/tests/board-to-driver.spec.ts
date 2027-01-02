import { expect, test } from "./fixtures.ts";
import { newJob, testCode } from "./print-helpers.ts";
import { openDialog, pickAction, press, says } from "./screen.ts";
import { restFollows } from "./shipping-helpers.ts";
import { delivery, testDate } from "./transport-helpers.ts";

test.describe.configure({ timeout: 180_000 });

/**
 * A BOL off its trip waits on every day from then on, so these are later than any day another
 * test plans (`testDate`).
 */
const lateDate = () => testDate().replace(/^\d{4}/, "2097");

test("ships a delivery tagged blind on a blind BOL, with its morning window for the driver", async ({
  page,
  rpc,
}) => {
  const date = lateDate();
  const driverCode = testCode().slice(0, 8);
  const truckCode = testCode().slice(0, 8);
  await rpc.saveDriver({ code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc.saveTruck({
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 9000,
    usualDriverCode: driverCode,
  });
  const { code, woNo, orderNo } = await newJob(rpc);
  await rpc.bookToStock({ woNo, quantity: 250, pallets: [{ quantity: 250 }] });
  const site = await rpc.createDeliveryAddress({
    customerCode: code,
    name: "ZZ End Customer",
    addressLines: ["9 ZZ Yard"],
    city: "Othertown",
  });
  await rpc.updateSalesOrder({ orderNo, deliveryAddressId: site.id });
  const [line] = await rpc.listDespatchableLines({ customerCode: code });
  if (!line) throw new Error("the job's order line is not ready to ship");
  const tag = (name: string, more: object) =>
    rpc.saveDeliveryTag({ name, colour: "grey", ...more });
  const blindName = `ZZ blind ${testCode()}`;
  const blind = await tag(blindName, { blind: true });
  const early = await tag(`ZZ early ${testCode()}`, { deliveryWindow: "am" });
  try {
    const trip = await rpc.createTrip({ tripDate: date, truckCode });
    await rpc.planOrderLines({ tripNo: trip.tripNo, salesOrderLineIds: [line.salesOrderLineId] });
    await rpc.setDeliveryCardTags({
      salesOrderLineId: line.salesOrderLineId,
      callOffSeq: null,
      add: [blind.tagId, early.tagId],
      remove: [],
    });

    await page.goto(`/trips?date=${date}`);
    const card = page.getByRole("article", { name: `RT-${trip.tripNo}` });
    const planned = card.getByRole("region", { name: /^Order lines planned on/ });
    await says(planned, "Morning", blindName);

    const form = await openDialog(card, `Ship order ${orderNo}/${line.lineNo}`);
    await expect(form.getByRole("checkbox", { name: /Blind BOL/ })).toBeChecked();
    await says(
      form,
      "Tagged to ship blind on the delivery board.",
      "From the delivery board: Morning",
    );
    await restFollows(form, `${orderNo}/${line.lineNo}`);
    await press(form, "Ship and invoice");
    // The new BOL opens over the day; the trip is behind it.
    await expect(page.getByRole("dialog", { name: /^BOL \d+$/ })).toBeVisible();
    await page.keyboard.press("Escape");

    // On the trip as a stop, with the board's word kept though its card is gone.
    await expect(card).toContainText("Shipped");
    const { stops } = await rpc.getTrip({ tripNo: trip.tripNo });
    const despatchNo = stops[0]!.despatchNo;
    expect(await rpc.getDespatch({ despatchNo })).toMatchObject({
      blind: true,
      deliveryWindow: "am",
    });
    await page.goto(`/driver?driver=${driverCode}&date=${date}`);
    const stop = page.getByRole("listitem", { name: /^Stop 1: / });
    await says(
      stop,
      "Morning",
      blindName,
      `Blind load. Don't say it is from RL Packaging or ZZ Print ${code}.`,
    );
    // The screen the receiver signs says what the packing slip does: where it goes and the goods,
    // never who sold them.
    await press(stop, "Deliver to ZZ End Customer", { exact: true });
    const signing = page.getByRole("region", { name: "Deliver to ZZ End Customer" });
    await expect(signing).toContainText(`Packing slip ${despatchNo}`);
    await says(signing.getByRole("list", { name: "On this load" }), "250 × ZZ printed carton");
    await expect(signing).not.toContainText(`ZZ Print ${code}`);
    await expect(signing).not.toContainText(/RL Packaging|BOL/);
  } finally {
    await rpc.deleteDeliveryTag({ tagId: blind.tagId });
    await rpc.deleteDeliveryTag({ tagId: early.tagId });
    await rpc.setTruckActive({ code: truckCode, active: false });
  }
});

test("a shipped BOL taken off its trip waits in sight, and goes on another day's trip", async ({
  page,
  rpc,
}) => {
  const date = lateDate();
  const truckCode = testCode().slice(0, 8);
  await rpc.saveTruck({
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 9000,
  });
  const { despatchNo } = await delivery(rpc, date, { lat: 49.1, lng: -122.3 });
  const newTrip = (tripDate: string, despatchNos: ReadonlyArray<number>) =>
    rpc.createTrip({ tripDate, truckCode, despatchNos });
  const nextDay = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const first = await newTrip(nextDay, [despatchNo]);
  const second = await newTrip(nextDay, []);
  const shipDate = async () => (await rpc.getDespatch({ despatchNo })).despatchDate;
  try {
    await page.goto(`/trips?date=${nextDay}`);
    await press(page, `Take BOL ${despatchNo} off RT-${first.tripNo}`, { timeout: 30_000 });
    const waiting = page.getByRole("listitem").filter({
      has: page.getByRole("button", { name: `Add BOL ${despatchNo} to a trip` }),
    });
    await expect(waiting).toContainText(`Shipped, not on a trip: taken off RT-${first.tripNo}`);

    // On the delivery board too, whatever week it shows.
    await page.goto("/trips/schedule?view=board");
    await says(page.getByRole("region", { name: "Shipped, not on a trip" }), `BOL ${despatchNo}`);

    await page.goto(`/trips?date=${nextDay}`);
    await pickAction(
      waiting,
      `Add BOL ${despatchNo} to a trip`,
      new RegExp(`^RT-${second.tripNo} `),
    );
    await says(page.getByRole("article", { name: `RT-${second.tripNo}` }), `BOL ${despatchNo}`);
    await expect(waiting).toBeHidden();
    // The ship date is the invoice's date: moving the goods leaves it alone.
    expect(await shipDate()).toBe(date);
  } finally {
    await rpc.setTruckActive({ code: truckCode, active: false });
  }
});
