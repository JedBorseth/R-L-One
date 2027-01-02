import { expect, test } from "./fixtures.ts";
import { pressUntil, supplierNamed } from "./office-helpers.ts";
import { downloadPdf } from "./pdf-text.ts";
import { closeWith } from "./records.ts";
import { choose, contains, fitsWidth, linksTo, press, rowWith, says } from "./screen.ts";
import { delivery, ON_MAP, plantOnMap, testDate, tripWith } from "./transport-helpers.ts";

test.describe.configure({ timeout: 240_000 });

/**
 * A collection stop among a delivery trip's drops (docs/transport.md, "Collection stops"):
 * added on the trips board, shown on the collection schedule, the drop list and driver mode,
 * and collected there. ZZ data only.
 */
test("adds a collection stop between drops and the driver collects it on the phone", async ({
  page,
  rpc,
  newTruckAndDriver,
}) => {
  const date = testDate();
  const supplierCode = await supplierNamed(rpc, "ZZ Mill", {
    addressLines: ["9 ZZ Mill Lane"],
    city: "Milltown",
    location: { lat: 49.15, lng: -122.45 },
  });
  const supplierName = `ZZ Mill ${supplierCode}`;
  const po = await rpc.createPurchaseOrder({
    type: "sundry",
    supplierCode,
    lines: [1, 2].map((n) => ({
      description: `ZZ board ${n}`,
      quantity: 10 * n,
      unitCode: "EAC",
      price: 1,
      dueOn: date,
    })),
  });
  const { truckCode, driverCode } = await newTruckAndDriver();
  const first = await delivery(rpc, date, ON_MAP);
  const second = await delivery(rpc, date, { lat: 49.2, lng: -122.6 });
  await plantOnMap(rpc);
  const tripNo = await tripWith(rpc, date, truckCode, first, second);
  const label = `RT-${tripNo}`;

  // On the trips board: a collection stop after the first drop, for the first PO line.
  await page.goto(`/trips?date=${date}`);
  const card = page.getByRole("article", { name: label });
  await expect(card).toBeVisible();
  const dialog = await pressUntil(
    card,
    "Add collection stop",
    page.getByRole("dialog", { name: /Add a collection stop/ }),
  );
  await choose(dialog, "Supplier", new RegExp(supplierCode));
  await choose(dialog, "Where on the trip", `After drop 1, ${first.name}`);
  await dialog.getByRole("checkbox", { name: `Collect PO ${po.poNo}/1` }).check();
  await closeWith(dialog, "Add collection stop");

  // It sits between the drops, timed, marked as a pick-up.
  const stops = card.getByRole("list").first().locator(":scope > li");
  await expect(stops).toHaveCount(3);
  await expect(stops.nth(0)).toContainText(String(first.despatchNo));
  await says(stops.nth(1), "Collection stop", supplierName, `PO ${po.poNo}/1`, /ETA \d\d:\d\d/);
  await expect(stops.nth(2)).toContainText(String(second.despatchNo));

  // It moves like a stop: before the first drop.
  await press(card, `Move the collection stop at ${supplierName} up`);
  await expect(stops.nth(0)).toContainText(supplierName);

  // The collection schedule shows the line on the delivery trip, and puts the other on it.
  await page.goto(`/collection-schedule?supplier=${supplierCode}`);
  const row1 = rowWith(page, "ZZ board 1");
  await expect(row1).toBeVisible();
  await expect(row1).toContainText(label);
  const tripSelect = `Collection trip for PO ${po.poNo}/2`;
  await choose(page, tripSelect, new RegExp(`^${label} ·.*ZZ Truck`));
  await expect(page.getByRole("combobox", { name: tripSelect })).toContainText(label);

  // The drop list prints the pick-up in its place, with what to collect.
  await page.goto(`/trips/${tripNo}/print?doc=drop`);
  await expect(page.getByRole("heading", { name: `Drop list ${label}` })).toBeVisible();
  // The PDF's text: the pick-up row first, before the first drop.
  const { text, pages } = await downloadPdf(page);
  expect(pages).toHaveLength(1);
  expect(text).toMatch(/Received by \/ time\s*PICK-UP/);
  const pickupRow = text.slice(text.indexOf("PICK-UP"));
  contains(
    pickupRow,
    `Collect from ${supplierName}`,
    "9 ZZ Mill Lane",
    `PO ${po.poNo}/1`,
    `PO ${po.poNo}/2`,
  );
  expect(pickupRow.indexOf(`PO ${po.poNo}/2`)).toBeLessThan(
    pickupRow.indexOf(String(second.despatchNo)),
  );

  // Driver mode on a phone: the stop in its place, collected with one tap.
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/driver?driver=${driverCode}&date=${date}`);
  const run = page.getByRole("region", { name: label });
  const pickup = run.getByRole("listitem", { name: `Collection stop: ${supplierName}` });
  await expect(pickup).toBeVisible();
  await expect(run.locator(":scope > ol > li").first()).toHaveAttribute(
    "aria-label",
    `Collection stop: ${supplierName}`,
  );
  await linksTo(pickup, "Navigate", /google\.com\/maps\/dir/);
  await press(pickup, `Collected from ${supplierName}, PO ${po.poNo}/1`);
  await expect(pickup).toContainText("Collected 10 pcs");
  await expect(run).toContainText("3 of 3 to go");
  await press(pickup, `Collected from ${supplierName}, PO ${po.poNo}/2`);
  await expect(pickup).toContainText("Collected 20 pcs");
  await expect(run).toContainText("2 of 3 to go");
  await fitsWidth(page);
});
