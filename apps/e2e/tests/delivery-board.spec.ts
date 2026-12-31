import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, nextMonday, shownDate } from "./dates.ts";
import { drop } from "./drag.ts";
import { rpc, stubPrint, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1100 } });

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

/** A ZZ customer's order line due on `dueOn`, starred by the signed-in user. */
async function newOrder(request: APIRequestContext, dueOn: string) {
  return (await newOrderLine(request, dueOn)).order;
}

/** The same, with its line's id; `stocked`: free stock of its part covers it. */
async function newOrderLine(request: APIRequestContext, dueOn: string, stocked = false) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Delivery ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ delivery carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{
    order: { orderNo: number };
    line: { id: number; lineNo: number; partId: number };
  }>(request, "createOrderFromSpec", { specNo: spec.specNo, quantity: 1000, price: 1.5, dueOn });
  if (stocked)
    await rpc(request, "adjustStock", {
      confirmSharedStock: true,
      partId: created.line.partId,
      quantityDelta: 1000,
      reasonText: "ZZ e2e stock",
    });
  await rpc(request, "setRecordWatch", {
    kind: "salesOrder",
    key: String(created.order.orderNo),
    watching: true,
  });
  return {
    order: `${created.order.orderNo}/${created.line.lineNo}`,
    lineId: created.line.id,
    code,
  };
}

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
  await drop(page);
}

test("plans a delivery by dragging it onto a day's trip", async ({ page, request }) => {
  test.setTimeout(120_000);
  // On the board of its own week, a Monday is the first day after the holding lanes, on screen
  // with them whatever today is. A day past the edge makes the board scroll under the pointer.
  const day = nextMonday();
  const order = await newOrder(request, day);
  const truckCode = testCode();
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Board truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 10_000,
  });
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", { tripDate: day, truckCode });

  // The board, starred orders only, so the lanes hold this test's order.
  await page.goto(`/trips/schedule?view=board&starred=true&week=${day}`);
  await expect(page.getByRole("radio", { name: "Board" })).toHaveAttribute("aria-checked", "true");
  const unscheduled = page.locator('section[data-delivery-lane="unscheduled"]');
  const card = (lane: Locator) =>
    lane.getByRole("button", { name: new RegExp(`^Order ${order} for `) });
  await expect(card(unscheduled)).toBeVisible();
  await expect(card(unscheduled)).toContainText(`Due ${shownDate(day)}`);

  // Dropped on a day that has a trip: which trip is asked.
  const dayLane = page.locator(`section[data-delivery-lane="${day}"]`);
  await drag(page, card(unscheduled), dayLane.locator("header"), dayText(day));
  const ask = page.getByRole("dialog", { name: `Which trip on ${dayText(day)}?` });
  await expect(ask).toBeVisible();
  await ask.getByLabel(new RegExp(`^Trip \\d+ \\(RT-${trip.tripNo}\\) · `)).check();
  await ask.getByRole("button", { name: "Move" }).click();
  await expect(
    page.getByText(
      new RegExp(`^Order ${order} to ${dayText(day)}, Trip \\d+ \\(RT-${trip.tripNo}\\)$`),
    ),
  ).toBeVisible();
  const onTrip = dayLane.locator(`[data-trip="${trip.tripNo}"]`);
  await expect(card(onTrip)).toBeVisible();

  // It stays there after a reload: the move was saved.
  await page.reload();
  await expect(card(onTrip)).toBeVisible();

  // Without dragging: the card's menu moves it to Hold, off the trip.
  await card(onTrip).hover();
  await onTrip.getByRole("button", { name: `Actions: order ${order}` }).click();
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  const moveDialog = page.getByRole("dialog", { name: `Move order ${order}` });
  await moveDialog.getByLabel("Lane").click();
  await page.getByRole("option", { name: "Hold" }).click();
  await moveDialog.getByRole("button", { name: "Move" }).click();
  const hold = page.locator('section[data-delivery-lane="hold"]');
  await expect(card(hold)).toBeVisible();
  await expect(card(onTrip)).toHaveCount(0);

  // A note on the day: added, then deleted.
  const text = `ZZ pickup 10am ish ${testCode()}`;
  await dayLane.getByRole("button", { name: "Add a note" }).click();
  const noteDialog = page.getByRole("dialog", { name: `Note on ${dayText(day)}` });
  await noteDialog.getByLabel("Note").fill(text);
  await noteDialog.getByRole("button", { name: "Save note" }).click();
  const note = dayLane.locator("[data-delivery-note]").filter({ hasText: text });
  await expect(note).toBeVisible();
  await note.hover();
  await note.getByRole("button", { name: "Actions: note" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(note).toHaveCount(0);
});

test("opens from the menu, and puts a waiting delivery on a far-off trip from its card", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  // The last day the board shows: its lane is well past the edge of a laptop's screen.
  await page.setViewportSize({ width: 1366, height: 768 });
  const day = new Date(`${nextMonday()}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 11);
  const friday = day.toISOString().slice(0, 10);
  const order = await newOrder(request, friday);
  const truckCode = testCode();
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Far truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 10_000,
  });
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: friday,
    truckCode,
  });

  // Its own line in the menu, shown as the one open (Trello card 141).
  await page.goto("/");
  const link = page
    .locator('[data-sidebar="menu"]')
    .getByRole("link", { name: "Delivery schedule", exact: true });
  await link.click();
  await expect(page).toHaveURL(/\/trips\/schedule/);
  await expect(link).toHaveAttribute("data-active", "true");

  await page.goto(`/trips/schedule?view=board&starred=true&week=${nextMonday()}`);
  const unscheduled = page.locator('section[data-delivery-lane="unscheduled"]');
  const name = new RegExp(`^Order ${order} for `);
  const waiting = unscheduled.getByRole("button", { name });
  await expect(waiting).toBeVisible();

  // What waits stays on screen beside the trip, however far along the trip's day is. Other tests
  // star orders too, so this one may be some way down the lane's own list.
  await waiting.scrollIntoViewIfNeeded();
  await expect(waiting).toBeInViewport();
  const onto = page.locator(`[data-trip="${trip.tripNo}"]`);

  // Held at the screen's edge below where the days between end, the card still slides the board.
  const strip = page.locator('[data-scroll-x="delivery-board"]:not([data-scroll-bar])');
  await strip.evaluate((el) => {
    el.scrollLeft = 0;
  });
  await expect(onto).not.toBeInViewport();
  const from = await waiting.boundingBox();
  if (!from) throw new Error("the waiting delivery is not visible");
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 4 });
  await page.mouse.move(1340, 640, { steps: 12 });
  let nudge = 0;
  await expect
    .poll(
      async () => {
        nudge = 1 - nudge;
        await page.mouse.move(1340 + nudge, 640);
        return strip.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft);
      },
      { timeout: 20_000 },
    )
    .toBeLessThan(2);
  await expect(onto).toBeInViewport();
  // Put back where it was: the trip is picked from the card below.
  await page.keyboard.press("Escape");
  await drop(page);
  await expect(waiting).toBeVisible();

  await onto.scrollIntoViewIfNeeded();
  await expect(onto).toBeInViewport();
  await expect(waiting).toBeInViewport();

  await unscheduled.getByRole("button", { name: `Add to trip: order ${order}` }).click();
  await page.getByRole("menuitem", { name: new RegExp(`\\(RT-${trip.tripNo}\\)`) }).click();
  await expect(onto.getByRole("button", { name })).toBeVisible();
  await expect(waiting).toHaveCount(0);
  await expect(onto.getByRole("button", { name: `Change trip: order ${order}` })).toBeVisible();
});

test("puts a lane's cards in order and shows only what is ready to deliver", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const day = nextWeekday();
  const ready = await newOrderLine(request, day, true);
  const shortA = await newOrderLine(request, day);
  const shortB = await newOrderLine(request, day);
  const mine = [ready, shortA, shortB];
  // On Hold one after another: each goes last.
  for (const line of mine)
    await rpc(request, "moveDeliveryCard", {
      salesOrderLineId: line.lineId,
      callOffSeq: null,
      lane: "hold",
    });

  await page.goto("/trips/schedule?view=board&starred=true");
  const hold = page.locator('section[data-delivery-lane="hold"]');
  const card = (order: string) =>
    hold.getByRole("button", { name: new RegExp(`^Order ${order} for `) });
  /** This test's orders in Hold, top first (other tests star orders too). */
  const holdOrder = async () =>
    (
      await hold
        .getByRole("button", { name: /^Order \S+ for / })
        .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? ""))
    )
      .map((label) => label.split(" ")[1])
      .filter((order) => mine.some((l) => l.order === order));
  await expect(card(shortB.order)).toBeVisible();
  await expect.poll(holdOrder).toEqual([ready.order, shortA.order, shortB.order]);

  // The lanes' scroll bar is pinned at the top too, and scrolls the board (Trello card 73).
  const topBar = page.locator('[data-scroll-bar="top"]');
  const strip = page.locator('[data-scroll-x="delivery-board"]:not([data-scroll-bar])');
  await expect(topBar).toBeVisible();
  await topBar.evaluate((el) => {
    el.scrollLeft = 400;
  });
  await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(300);
  await topBar.evaluate((el) => {
    el.scrollLeft = 0;
  });
  await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBe(0);

  // Dragged up in front of the first: the order is saved for everyone (Trello card 75).
  await drag(page, card(shortB.order), card(ready.order), `the place of Order ${ready.order}`);
  await expect.poll(holdOrder).toEqual([shortB.order, ready.order, shortA.order]);
  await page.reload();
  await expect(card(shortB.order)).toBeVisible();
  await expect.poll(holdOrder).toEqual([shortB.order, ready.order, shortA.order]);

  // Stock: only what its stock covers, ready to deliver; then only what is short (card 74).
  await page.getByLabel("Stock", { exact: true }).click();
  await page.getByRole("option", { name: "Ready (enough stock)" }).click();
  await expect(page).toHaveURL(/stock=sufficient/);
  await expect(card(ready.order)).toBeVisible();
  await expect(card(shortA.order)).toHaveCount(0);
  await expect(card(shortB.order)).toHaveCount(0);
  await page.getByLabel("Stock", { exact: true }).click();
  await page.getByRole("option", { name: "Short" }).click();
  await expect(card(ready.order)).toHaveCount(0);
  await expect(card(shortA.order)).toBeVisible();
  await expect(card(shortB.order)).toBeVisible();
  await expect(card(shortA.order)).toContainText("Stock short");
});

test("tags a delivery, sets its delivery window, and prints its BOL back on the board", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await stubPrint(page);
  const day = nextWeekday();
  const order = await newOrder(request, day);
  const nextWeek = businessDaysFromToday(7);

  // Next week's board, starred orders only: the card waits in Unscheduled.
  await page.goto(`/trips/schedule?view=board&starred=true&week=${nextWeek}`);
  const unscheduled = page.locator('section[data-delivery-lane="unscheduled"]');
  const card = unscheduled.locator("[data-delivery-card]").filter({
    has: page.getByRole("button", { name: new RegExp(`^Order ${order} for `) }),
  });
  await expect(card).toBeVisible();

  // Tags from the list, ticked one right after another: each is saved, none lost to the next.
  await card.getByRole("button", { name: `Tags: order ${order}` }).click();
  const tick = (name: string) => page.getByRole("menuitemcheckbox", { name, exact: true });
  await tick("Morning").click();
  await tick("Blind ship").click();
  await tick("Rush").click();
  await tick("Rush").click();
  await expect(tick("Morning")).toBeChecked();
  await expect(tick("Blind ship")).toBeChecked();
  await expect(tick("Rush")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(card).toContainText("Morning");
  await expect(card).toContainText("Blind ship");
  await page.reload();
  await expect(card).toContainText("Morning");
  await expect(card).toContainText("Blind ship");
  await expect(card).not.toContainText("Rush");
  await card.getByRole("button", { name: `Tags: order ${order}` }).click();
  await tick("Blind ship").click();
  await page.keyboard.press("Escape");
  await expect(card).not.toContainText("Blind ship");

  // A tag of our own: added to the list, put on the card, then removed from the list.
  const tagName = `ZZ Dock ${testCode()}`;
  await page.getByRole("button", { name: "Tags", exact: true }).click();
  const tagsDialog = page.getByRole("dialog", { name: "Delivery board tags" });
  await tagsDialog.getByLabel("New tag name").fill(tagName);
  await tagsDialog.getByRole("button", { name: "Add tag" }).click();
  await expect(tagsDialog.getByLabel(`Tag name: ${tagName}`)).toBeVisible();
  await tagsDialog.getByRole("button", { name: "Done" }).click();
  await card.getByRole("button", { name: `Tags: order ${order}` }).click();
  await page.getByRole("menuitemcheckbox", { name: tagName }).click();
  await page.keyboard.press("Escape");
  await expect(card).toContainText(tagName);
  await page.getByRole("button", { name: "Tags", exact: true }).click();
  await tagsDialog.getByRole("button", { name: `Remove tag ${tagName}` }).click();
  await tagsDialog.getByRole("button", { name: "Remove from every card" }).click();
  await expect(tagsDialog.getByLabel(`Tag name: ${tagName}`)).toHaveCount(0);
  await tagsDialog.getByRole("button", { name: "Done" }).click();
  await expect(card).not.toContainText(tagName);
  await expect(card).toContainText("Morning");

  // A delivery window, with a note.
  await card.getByRole("button", { name: `Appointment: order ${order}` }).click();
  const appt = page.getByRole("dialog", { name: `Appointment for order ${order}` });
  await appt.getByLabel("Delivery window").click();
  await appt.getByLabel("From", { exact: true }).fill("08:00");
  await appt.getByLabel("To", { exact: true }).fill("12:00");
  await appt.getByLabel("Note", { exact: true }).fill("ZZ dock 4");
  await appt.getByRole("button", { name: "Save appointment" }).click();
  await expect(card).toContainText("Appt 8:00–12:00");
  await expect(card).toContainText("ZZ dock 4");

  // Print BOL: makes the BOL (a draft note), opens it to print, and comes back to this board.
  await card.getByRole("button", { name: `Print BOL: order ${order}` }).click();
  const make = page.getByRole("dialog", { name: `Print BOL for order ${order}` });
  await make.getByRole("button", { name: "Make BOL and print" }).click();
  await expect(page).toHaveURL(/\/despatches\/drafts\/\d+\/print\?back=/);
  await expect(page.getByRole("link", { name: "Delivery board" })).toBeVisible();
  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect(page).toHaveURL(/\/trips\/schedule\?/);
  await expect(page).toHaveURL(new RegExp(`week=${nextWeek}`));
  await expect(card.getByRole("button", { name: `Reprint BOL: order ${order}` })).toBeVisible();
  await expect(card).toContainText(/BOL D\d+ printed \d\d\/\d\d\/\d\d/);

  // Every button fits inside the card, Reprint BOL and Ship side by side (Trello card 84).
  await expect(card.getByRole("button", { name: `Ship order ${order}` })).toBeVisible();
  const fit = await card.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const actions = el.querySelector("[data-card-actions]");
    const buttons = [...(actions?.querySelectorAll("button") ?? [])].map((b) => ({
      name: b.getAttribute("aria-label") ?? b.textContent ?? "",
      rect: b.getBoundingClientRect(),
    }));
    const bol = buttons.find((b) => b.name.startsWith("Reprint BOL"))?.rect;
    const ship = buttons.find((b) => b.name.startsWith("Ship order"))?.rect;
    return {
      outside: buttons
        .filter((b) => b.rect.left < box.left - 0.5 || b.rect.right > box.right + 0.5)
        .map((b) => b.name),
      sideBySide: bol !== undefined && ship !== undefined && Math.abs(bol.top - ship.top) < 1,
      overflowing: actions !== null && actions.scrollWidth > actions.clientWidth + 0.5,
    };
  });
  expect(fit).toEqual({ outside: [], sideBySide: true, overflowing: false });

  // Reprint, then Back without printing: the same board again.
  await card.getByRole("button", { name: `Reprint BOL: order ${order}` }).click();
  await expect(page).toHaveURL(/\/despatches\/drafts\/\d+\/print/);
  await page.getByRole("link", { name: "Delivery board" }).click();
  await expect(page).toHaveURL(new RegExp(`week=${nextWeek}`));
  await expect(card).toContainText("Appt 8:00–12:00");
});

test("adds a trip and a courier trip to a day, picks a card's trip, and moves it on the Trips tab", async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const day = nextWeekday();
  const order = await newOrder(request, day);
  const truckCode = testCode();
  const truckName = `ZZ Add-trip truck ${truckCode}`;
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: truckName,
    floorSpots: 12,
    maxWeightLb: 10_000,
  });

  // From the day's week, so the Trips tab (one week) shows it too.
  await page.goto(`/trips/schedule?view=board&starred=true&week=${day}`);
  const dayLane = page.locator(`section[data-delivery-lane="${day}"]`);
  const card = (where: Locator) =>
    where.getByRole("button", { name: new RegExp(`^Order ${order} for `) });
  await expect(card(page.locator('section[data-delivery-lane="unscheduled"]'))).toBeVisible();

  // Add trip at the top of the day: our truck, in two clicks.
  await dayLane.getByRole("button", { name: `Add trip on ${dayText(day)}` }).click();
  await page.getByRole("menuitem", { name: new RegExp(truckName) }).click();
  await expect(
    page.getByText(new RegExp(`^RT-\\d+ added on ${dayText(day)}: ${truckName}$`)),
  ).toBeVisible();
  const ourTrip = dayLane.locator("[data-trip]").filter({ hasText: truckName });
  await expect(ourTrip).toBeVisible();
  const tripNo = Number(await ourTrip.getAttribute("data-trip"));
  // Named as staff say it: "Trip 2", with its RT number beside.
  const tripName = (await ourTrip.getAttribute("aria-label"))!.split(",")[0]!;
  expect(tripName).toMatch(/^Trip \d+$/);
  await expect(ourTrip).toContainText(`RT-${tripNo}`);

  // And a courier trip, then its carrier.
  await dayLane.getByRole("button", { name: `Add trip on ${dayText(day)}` }).click();
  await page.getByRole("menuitem", { name: "Courier trip" }).click();
  await expect(page.getByText(new RegExp(`^Courier \\d+ added on ${dayText(day)}$`))).toBeVisible();
  const newest = dayLane.locator("[data-courier-trip]").last();
  const courierId = Number(await newest.getAttribute("data-courier-trip"));
  const courier = dayLane.locator(`[data-courier-trip="${courierId}"]`);
  const courierName = (await courier.getAttribute("aria-label"))!;
  expect(courierName).toMatch(/^Courier \d+$/);
  const carrier = `ZZ Carrier ${truckCode}`;
  await courier.hover();
  await courier.getByRole("button", { name: `Actions: ${courierName}` }).click();
  await page.getByRole("menuitem", { name: "Carrier…" }).click();
  const carrierDialog = page.getByRole("dialog", { name: `${courierName} on ${dayText(day)}` });
  await carrierDialog.getByLabel("Carrier").fill(carrier);
  await carrierDialog.getByRole("button", { name: "Save" }).click();
  await expect(courier).toContainText(carrier);

  // The card's Trip picker: onto our trip without the move dialog, then onto the courier.
  const pickTrip = async (from: Locator, name: RegExp) => {
    await card(from).hover();
    await from.getByRole("button", { name: `Actions: order ${order}` }).click();
    await page.getByRole("menuitemradio", { name }).click();
  };
  await pickTrip(page.locator('section[data-delivery-lane="unscheduled"]'), new RegExp(truckName));
  await expect(card(ourTrip)).toBeVisible();
  await pickTrip(ourTrip, new RegExp(carrier));
  await expect(card(courier)).toBeVisible();
  await expect(card(ourTrip)).toHaveCount(0);

  // The Trips tab: a column per trip, the card on the courier's.
  await page.getByRole("radio", { name: "Trips" }).click();
  await expect(page.getByRole("radio", { name: "Trips" })).toHaveAttribute("aria-checked", "true");
  const ourColumn = page.locator(`[data-trip-column="t${tripNo}"]`);
  const courierColumn = page.locator(`[data-trip-column="c${courierId}"]`);
  const notOnTrip = page.locator('[data-trip-column="none"]');
  await expect(ourColumn).toContainText(truckName);
  await expect(ourColumn).toContainText(shownDate(day));
  await expect(ourColumn).toContainText("/12 pallet spaces");
  await expect(courierColumn).toContainText(carrier);
  await expect(card(courierColumn)).toBeVisible();

  // Dragged onto our trip: the trip has the order line.
  await drag(page, card(courierColumn), ourColumn, `${dayText(day)}, ${tripName} (RT-${tripNo})`);
  await expect(card(ourColumn)).toBeVisible();
  await expect(async () => {
    const saved = await rpc<{ lines: ReadonlyArray<{ orderNo: number }> }>(request, "getTrip", {
      tripNo,
    });
    expect(saved.lines.map((l) => String(l.orderNo))).toEqual([order.split("/")[0]]);
  }).toPass({ timeout: 10_000 });

  // Onto "Not on a trip": off the trip, still planned for the day.
  await drag(page, card(ourColumn), notOnTrip, "Not on a trip");
  await expect(card(notOnTrip)).toBeVisible();
  await expect(notOnTrip).toContainText(`Planned ${dayText(day)}`);
  await expect(card(ourColumn)).toHaveCount(0);
  await expect(async () => {
    const saved = await rpc<{ lines: ReadonlyArray<unknown> }>(request, "getTrip", { tripNo });
    expect(saved.lines).toEqual([]);
  }).toPass({ timeout: 10_000 });
});

test("drags notes among a trip's cards, colours them, and sends the trip to Google Maps", async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const day = nextWeekday();
  const first = await newOrderLine(request, day);
  const second = await newOrderLine(request, day);
  // The first customer is on the map; the second has no address, so Google Maps skips it.
  await rpc(request, "updateCustomer", {
    code: first.code,
    location: { lat: 49.1, lng: -122.3 },
    addressLines: ["1 ZZ Road"],
    city: "Testville",
    region: "BC",
  });
  const settings = await rpc<{ plantLocation: unknown }>(request, "getTransportSettings", null);
  if (!settings.plantLocation)
    await rpc(request, "updateTransportSettings", {
      ...settings,
      plantLocation: { lat: 49.05, lng: -122.38 },
    });
  const truckCode = testCode();
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Notes truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 10_000,
  });
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", { tripDate: day, truckCode });
  for (const line of [first, second])
    await rpc(request, "moveDeliveryCard", {
      salesOrderLineId: line.lineId,
      callOffSeq: null,
      lane: "day",
      date: day,
      tripNo: trip.tripNo,
    });

  await page.goto(`/trips/schedule?view=board&starred=true&week=${day}`);
  const dayLane = page.locator(`section[data-delivery-lane="${day}"]`);
  const onTrip = dayLane.locator(`[data-trip="${trip.tripNo}"]`);
  await expect(onTrip.locator("[data-delivery-card]")).toHaveCount(2);
  const tripName = (await onTrip.getAttribute("aria-label"))!.split(",")[0]!;

  // A note on the trip, from its menu, in blue: at the top of the trip.
  const text = `ZZ back door only ${testCode()}`;
  await onTrip.hover();
  await onTrip.getByRole("button", { name: `Actions: ${tripName}, RT-${trip.tripNo}` }).click();
  await page.getByRole("menuitem", { name: "Add a note…" }).click();
  const noteDialog = page.getByRole("dialog", {
    name: `Note on ${dayText(day)}, ${tripName} (RT-${trip.tripNo})`,
  });
  await noteDialog.getByLabel("Note").fill(text);
  await noteDialog.getByRole("radio", { name: "Blue" }).check();
  await noteDialog.getByRole("button", { name: "Save note" }).click();
  const note = onTrip.locator("[data-delivery-note]").filter({ hasText: text });
  await expect(note).toHaveAttribute("data-note-colour", "blue");
  const order = () =>
    onTrip
      .locator("[data-delivery-card], [data-delivery-note]")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-delivery-card") ?? "note"));
  const firstKey = `${first.lineId}-0`;
  const secondKey = `${second.lineId}-0`;
  await expect.poll(order).toEqual(["note", firstKey, secondKey]);

  // Dragged between the trip's two order lines: it stays there, for everyone.
  await drag(
    page,
    note.getByRole("button", { name: `Note: ${text}` }),
    onTrip.locator(`[data-delivery-card="${secondKey}"]`),
    `the place of Order ${second.order}`,
  );
  await expect.poll(order).toEqual([firstKey, "note", secondKey]);
  await page.reload();
  await expect.poll(order).toEqual([firstKey, "note", secondKey]);

  // Recoloured from the note itself.
  await note.hover();
  await note.getByRole("button", { name: "Actions: note" }).click();
  await page.getByRole("menuitemradio", { name: "Green" }).click();
  await expect(note).toHaveAttribute("data-note-colour", "green");

  // Send to Google Maps: the plant, the trip's stop on the map, and the one with no address
  // named as skipped.
  await onTrip.getByRole("button", { name: `Send ${tripName} to Google Maps` }).click();
  const maps = page.getByRole("menuitem", { name: "Open in Google Maps" });
  await expect(maps).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
  await expect(maps).toHaveAttribute("href", /49\.100000,-122\.300000/);
  await expect(page.locator("[data-maps-skipped]")).toContainText(`ZZ Delivery ${second.code}`);
  await page.keyboard.press("Escape");

  // The trip's own page sends its planned lines too, not only the plant (Trello card 82).
  await page.goto(`/trips?date=${day}&trip=${trip.tripNo}`);
  const card = page.getByRole("article").filter({ hasText: `RT-${trip.tripNo}` });
  await expect(card.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute(
    "href",
    /waypoints=49\.100000,-122\.300000/,
  );
  await expect(card.locator("[data-maps-skipped]")).toContainText(`ZZ Delivery ${second.code}`);

  // The Trips tab: the note sits in the trip's column, and one is added there too.
  await page.goto(`/trips/schedule?view=trips&starred=true&week=${day}`);
  const column = page.locator(`[data-trip-column="t${trip.tripNo}"]`);
  await expect(column.locator("[data-delivery-note]").filter({ hasText: text })).toBeVisible();
  const secondNote = `ZZ ring ahead ${testCode()}`;
  await column.getByRole("button", { name: "Add a note" }).click();
  const tabDialog = page.getByRole("dialog", { name: /^Note on / });
  await tabDialog.getByLabel("Note").fill(secondNote);
  await tabDialog.getByRole("button", { name: "Save note" }).click();
  const added = column.locator("[data-delivery-note]").filter({ hasText: secondNote });
  await expect(added).toHaveAttribute("data-note-colour", "yellow");
  await expect(
    column.getByRole("button", { name: `Send ${tripName} to Google Maps` }),
  ).toBeVisible();
});
