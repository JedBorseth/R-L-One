import { expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1100 } });

/**
 * Stops on the delivery board that are not deliveries (Trello card 77; docs/transport.md,
 * "Board stops"): a quick pick-up added in Hold and dragged onto a trip, and a PO's lines put
 * on the trip for pickup. ZZ data only.
 */

/** The next weekday after today: always on the board, which shows this week and next. */
const nextWeekday = () => {
  for (let days = 1; ; days++) {
    const day = businessDaysFromToday(days);
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return day;
  }
};

/** "Tue 12/22/26", as the board heads a day. */
const dayText = (iso: string) =>
  `${new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} ${shownDate(iso)}`;

/**
 * Drags with the mouse in small steps, letting go only once the board announces the card is
 * over `over` (what a screen reader hears): a release before then drops it where it was last.
 */
async function drag(page: Page, source: Locator, target: Locator, over: string) {
  await target.scrollIntoViewIfNeeded();
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  if (!from) throw new Error("drag source is not visible");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  const announced = page.locator('[id^="DndLiveRegion-"]').filter({ hasText: `is over ${over}.` });
  await expect(async () => {
    const to = await target.boundingBox();
    if (!to) throw new Error("drop target is not visible");
    await page.mouse.move(to.x + to.width / 2, to.y + Math.min(to.height / 2, 16), { steps: 8 });
    await expect(announced).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await page.mouse.up();
}

test("adds a quick pick-up, drags it onto a trip, and puts a PO on the trip for pickup", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const day = nextWeekday();
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Stops truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 10_000,
  });
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", { tripDate: day, truckCode });
  const supplierCode = testCode("", 10);
  await rpc(request, "createSupplier", {
    code: supplierCode,
    name: `ZZ Pallet Mill ${supplierCode}`,
    addressLines: ["7 ZZ Mill Lane"],
    city: "Milltown",
  });
  const po = await rpc<{ poNo: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createPurchaseOrder",
    {
      type: "sundry",
      supplierCode,
      lines: [
        { description: "ZZ stretch wrap", quantity: 12, unitCode: "EAC", price: 1, dueOn: day },
      ],
    },
  );
  const what = `ZZ 6 empty pallets ${testCode()}`;

  await page.goto(`/trips/schedule?view=board&starred=true&week=${day}`);
  await expect(page.getByRole("radio", { name: "Board" })).toHaveAttribute("aria-checked", "true");
  const hold = page.locator('section[data-delivery-lane="hold"]');
  const dayLane = page.locator(`section[data-delivery-lane="${day}"]`);
  const onTrip = dayLane.locator(`[data-trip="${trip.tripNo}"]`);
  // Named as staff say it ("Trip 2"), then its RT number.
  const tripName = (await onTrip.getAttribute("aria-label"))!.split(",")[0]!;
  const label = `${tripName} (RT-${trip.tripNo})`;

  // A quick pick-up in Hold: what, where, who to ask for.
  const addStop = page.getByRole("dialog", { name: "Add a stop: Hold" });
  // A click before the page hydrates does nothing: try until the menu opens.
  await expect(async () => {
    await hold.getByRole("button", { name: "Add stop: Hold" }).click();
    await expect(page.getByRole("menuitem", { name: "Pick up or drop off…" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Pick up or drop off…" }).click();
  await expect(addStop).toBeVisible();
  await addStop.getByLabel("What", { exact: true }).fill(what);
  await addStop.getByLabel("Address", { exact: true }).fill("12 ZZ Road\nZZ Town");
  await addStop.getByLabel("Ask for", { exact: true }).fill("ZZ Sam");
  await addStop.getByLabel("Pallets", { exact: true }).fill("6");
  await addStop.getByRole("button", { name: "Add stop" }).click();
  await expect(addStop).toBeHidden();
  const stopCard = (lane: Locator) => lane.getByRole("button", { name: `Pick up: ${what}` });
  await expect(stopCard(hold)).toBeVisible();
  await expect(stopCard(hold)).toContainText("12 ZZ Road, ZZ Town");

  // Dragged onto the day's trip: one of the trip's stops.
  await drag(page, stopCard(hold), onTrip, `${dayText(day)}, ${label}`);
  await expect(page.getByText(`Stop to ${dayText(day)}, ${label}`)).toBeVisible();
  await expect(stopCard(onTrip)).toBeVisible();
  await expect(stopCard(hold)).toHaveCount(0);
  const withStop = await rpc<{
    pickups: ReadonlyArray<{ kind: string; description: string; pallets: number }>;
  }>(request, "getTrip", { tripNo: trip.tripNo });
  expect(withStop.pickups.map((p) => [p.kind, p.description, p.pallets])).toEqual([
    ["pickup", what, 6],
  ]);

  // A PO for pickup on the same trip, found by its number.
  await onTrip.getByRole("button", { name: `Add stop: ${dayText(day)}, ${label}` }).click();
  await page.getByRole("menuitem", { name: "Pick up a PO…" }).click();
  const poDialog = page.getByRole("dialog", { name: `Pick up a PO: ${dayText(day)}, ${label}` });
  await poDialog.getByRole("textbox", { name: "PO number" }).fill(String(po.poNo));
  await poDialog.getByRole("checkbox", { name: `Pick up PO ${po.poNo}/1` }).check();
  await poDialog.getByRole("button", { name: "Add PO pickup" }).click();
  await expect(poDialog).toBeHidden();
  const poCard = onTrip.locator("[data-board-stop]").filter({ hasText: `PO ${po.poNo}/1` });
  await expect(poCard).toBeVisible();
  await expect(poCard).toContainText("PO pickup");

  // On the trip it is a collection stop: the driver's Collected and goods-in book it in.
  const saved = await rpc<{
    pickups: ReadonlyArray<{
      kind: string;
      supplierCode: string | null;
      collections: ReadonlyArray<{ poLineId: number }>;
    }>;
  }>(request, "getTrip", { tripNo: trip.tripNo });
  expect(saved.pickups.map((p) => p.kind)).toEqual(["pickup", "collect"]);
  expect(saved.pickups[1]!.supplierCode).toBe(supplierCode);
  expect(saved.pickups[1]!.collections.map((c) => c.poLineId)).toEqual([po.lines[0]!.id]);

  // The quick stop's menu marks it done.
  await stopCard(onTrip).hover();
  await onTrip.getByRole("button", { name: `Actions: pick up ${what}` }).click();
  await page.getByRole("menuitem", { name: "Mark done" }).click();
  await expect(onTrip.locator("[data-board-stop]").filter({ hasText: what })).toContainText("Done");

  // The Trips tab shows the trip's stops in its column.
  await page.getByRole("radio", { name: "Trips" }).click();
  await expect(page.getByRole("radio", { name: "Trips" })).toHaveAttribute("aria-checked", "true");
  const column = page.locator(`[data-trip-column="t${trip.tripNo}"]`);
  await expect(stopCard(column)).toBeVisible();
  await expect(
    column.locator("[data-board-stop]").filter({ hasText: `PO ${po.poNo}/1` }),
  ).toBeVisible();
});
