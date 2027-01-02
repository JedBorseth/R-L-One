import { expect, test } from "./fixtures.ts";
import { openDialog, pickAction, press, says } from "./screen.ts";
import { newSite, readyToShip, restFollows } from "./shipping-helpers.ts";
import { testCode } from "./test-codes.ts";
import { delivery, ON_MAP, testDate, tripWith } from "./transport-helpers.ts";

test.describe.configure({ timeout: 180_000 });

/**
 * A BOL off its trip waits on every day from then on, so these are later than any day another
 * test plans (`testDate`).
 */
const lateDate = () => testDate().replace(/^\d{4}/, "2097");

test("ships a delivery tagged blind on a blind BOL, with its morning window for the driver", async ({
  page,
  rpc,
  newTruckAndDriver,
}) => {
  const date = lateDate();
  const { truckCode, driverCode } = await newTruckAndDriver();
  const { code, orderNo, lineId, ref } = await readyToShip(rpc, 250);
  const site = await newSite(rpc, code, { name: "ZZ End Customer" });
  await rpc.updateSalesOrder({ orderNo, deliveryAddressId: site.id });
  const tag = (name: string, more: object) =>
    rpc.saveDeliveryTag({ name, colour: "grey", ...more });
  const blindName = `ZZ blind ${testCode()}`;
  const blind = await tag(blindName, { blind: true });
  const early = await tag(`ZZ early ${testCode()}`, { deliveryWindow: "am" });
  try {
    const tripNo = await tripWith(rpc, date, truckCode);
    await rpc.planOrderLines({ tripNo, salesOrderLineIds: [lineId] });
    await rpc.setDeliveryCardTags({
      salesOrderLineId: lineId,
      callOffSeq: null,
      add: [blind.tagId, early.tagId],
      remove: [],
    });

    await page.goto(`/trips?date=${date}`);
    const card = page.getByRole("article", { name: `RT-${tripNo}` });
    const planned = card.getByRole("region", { name: /^Order lines planned on/ });
    await says(planned, "Morning", blindName);

    const form = await openDialog(card, `Ship order ${ref}`);
    await expect(form.getByRole("checkbox", { name: /Blind BOL/ })).toBeChecked();
    await says(
      form,
      "Tagged to ship blind on the delivery board.",
      "From the delivery board: Morning",
    );
    await restFollows(form, ref);
    await press(form, "Ship and invoice");
    // The new BOL opens over the day; the trip is behind it.
    await expect(page.getByRole("dialog", { name: /^BOL \d+$/ })).toBeVisible();
    await page.keyboard.press("Escape");

    // On the trip as a stop, with the board's word kept though its card is gone.
    await expect(card).toContainText("Shipped");
    const { stops } = await rpc.getTrip({ tripNo });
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
  }
});

test("a shipped BOL taken off its trip waits in sight, and goes on another day's trip", async ({
  page,
  rpc,
  newTruck,
}) => {
  const date = lateDate();
  const { truckCode } = await newTruck();
  const { despatchNo } = await delivery(rpc, date, ON_MAP);
  const nextDay = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const first = await tripWith(rpc, nextDay, truckCode, { despatchNo });
  const second = await tripWith(rpc, nextDay, truckCode);

  await page.goto(`/trips?date=${nextDay}`);
  await press(page, `Take BOL ${despatchNo} off RT-${first}`, { timeout: 30_000 });
  const waiting = page.getByRole("listitem").filter({
    has: page.getByRole("button", { name: `Add BOL ${despatchNo} to a trip` }),
  });
  await expect(waiting).toContainText(`Shipped, not on a trip: taken off RT-${first}`);

  // On the delivery board too, whatever week it shows.
  await page.goto("/trips/schedule?view=board");
  await says(page.getByRole("region", { name: "Shipped, not on a trip" }), `BOL ${despatchNo}`);

  await page.goto(`/trips?date=${nextDay}`);
  await pickAction(waiting, `Add BOL ${despatchNo} to a trip`, new RegExp(`^RT-${second} `));
  await says(page.getByRole("article", { name: `RT-${second}` }), `BOL ${despatchNo}`);
  await expect(waiting).toBeHidden();
  // The ship date is the invoice's date: moving the goods leaves it alone.
  expect((await rpc.getDespatch({ despatchNo })).despatchDate).toBe(date);
});
