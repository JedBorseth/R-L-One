import type { Locator, Page } from "@playwright/test";
import { addDays, businessDaysFromToday, nextMonday, shownDate } from "./dates.ts";
import { dragOver, drop } from "./drag.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { stubPrint, testCode } from "./print-helpers.ts";
import { addStock, orderedItem } from "./records.ts";
import { choose, fillIn, linksTo, openDialog, pickAction, press, says, shows } from "./screen.ts";
import { ON_MAP, plantOnMap, tripWith } from "./transport-helpers.ts";

test.use({ viewport: { width: 1800, height: 1100 } });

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
async function starredLine(rpc: Rpc, dueOn: string) {
  const line = await orderedItem(rpc, "ZZ Delivery", { dueOn });
  await rpc.setRecordWatch({ kind: "salesOrder", key: String(line.orderNo), watching: true });
  return line;
}

/** The board from the week of `week`, starred orders only, so its lanes hold this test's orders. */
const openBoard = (page: Page, week: string) =>
  page.goto(`/trips/schedule?view=board&starred=true&week=${week}`);

/** A lane of the board: "unscheduled", "hold" or a day. */
const laneOf = (page: Page, lane: string) => page.locator(`section[data-delivery-lane="${lane}"]`);

/** The card of order line `ref` in a lane, on a trip or in a trip's column. */
const cardOf = (where: Page | Locator, ref: string) =>
  where.getByRole("button", { name: new RegExp(`^Order ${ref} for `) });

const noteSaying = (where: Locator, text: string) =>
  where.locator("[data-delivery-note]").filter({ hasText: text });

test("plans a delivery by dragging it onto a day's trip", async ({ page, rpc, newTruck }) => {
  test.setTimeout(120_000);
  // On the board of its own week, a Monday is the first day after the holding lanes, on screen
  // with them whatever today is. A day past the edge makes the board scroll under the pointer.
  const day = nextMonday();
  const { ref } = await starredLine(rpc, day);
  const { truckCode } = await newTruck();
  const tripNo = await tripWith(rpc, day, truckCode);

  await openBoard(page, day);
  await expect(page.getByRole("radio", { name: "Board" })).toHaveAttribute("aria-checked", "true");
  const waiting = cardOf(laneOf(page, "unscheduled"), ref);
  await expect(waiting).toBeVisible();
  await expect(waiting).toContainText(`Due ${shownDate(day)}`);

  // Dropped on a day that has a trip: which trip is asked.
  const dayLane = laneOf(page, day);
  await dragOver(waiting, dayLane.locator("header"), dayText(day));
  const ask = page.getByRole("dialog", { name: `Which trip on ${dayText(day)}?` });
  await expect(ask).toBeVisible();
  await ask.getByLabel(new RegExp(`^Trip \\d+ \\(RT-${tripNo}\\) · `)).check();
  await press(ask, "Move");
  const moved = new RegExp(`^Order ${ref} to ${dayText(day)}, Trip \\d+ \\(RT-${tripNo}\\)$`);
  await expect(page.getByText(moved)).toBeVisible();
  const onTrip = dayLane.locator(`[data-trip="${tripNo}"]`);
  const card = cardOf(onTrip, ref);
  await expect(card).toBeVisible();

  // It stays there after a reload: the move was saved.
  await page.reload();
  await expect(card).toBeVisible();

  // Without dragging: the card's menu moves it to Hold, off the trip.
  await card.hover();
  await pickAction(onTrip, `Actions: order ${ref}`, "Move to…");
  const moveDialog = page.getByRole("dialog", { name: `Move order ${ref}` });
  await moveDialog.getByLabel("Lane").click();
  await page.getByRole("option", { name: "Hold" }).click();
  await press(moveDialog, "Move");
  await expect(cardOf(laneOf(page, "hold"), ref)).toBeVisible();
  await expect(card).toHaveCount(0);

  // A note on the day: added, then deleted.
  const text = `ZZ pickup 10am ish ${testCode()}`;
  const noteDialog = await openDialog(dayLane, "Add a note", `Note on ${dayText(day)}`);
  await noteDialog.getByLabel("Note").fill(text);
  await press(noteDialog, "Save note");
  const note = noteSaying(dayLane, text);
  await expect(note).toBeVisible();
  await note.hover();
  await pickAction(note, "Actions: note", "Delete");
  await expect(note).toHaveCount(0);
});

test("opens from the menu, and puts a waiting delivery on a far-off trip from its card", async ({
  page,
  rpc,
  newTruck,
}) => {
  test.setTimeout(120_000);
  // The last day the board shows: its lane is well past the edge of a laptop's screen.
  await page.setViewportSize({ width: 1366, height: 768 });
  const friday = addDays(nextMonday(), 11);
  const { ref } = await starredLine(rpc, friday);
  const { truckCode } = await newTruck();
  const tripNo = await tripWith(rpc, friday, truckCode);

  // Its own line in the menu, shown as the one open (Trello card 141).
  await page.goto("/");
  const link = page
    .locator('[data-sidebar="menu"]')
    .getByRole("link", { name: "Delivery schedule", exact: true });
  await link.click();
  await expect(page).toHaveURL(/\/trips\/schedule/);
  await expect(link).toHaveAttribute("data-active", "true");

  await openBoard(page, nextMonday());
  const unscheduled = laneOf(page, "unscheduled");
  const waiting = cardOf(unscheduled, ref);
  await expect(waiting).toBeVisible();

  // What waits stays on screen beside the trip, however far along the trip's day is. Other tests
  // star orders too, so this one may be some way down the lane's own list.
  await waiting.scrollIntoViewIfNeeded();
  await expect(waiting).toBeInViewport();
  const onto = page.locator(`[data-trip="${tripNo}"]`);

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

  await pickAction(unscheduled, `Add to trip: order ${ref}`, new RegExp(`\\(RT-${tripNo}\\)`));
  await expect(cardOf(onto, ref)).toBeVisible();
  await expect(waiting).toHaveCount(0);
  await expect(onto.getByRole("button", { name: `Change trip: order ${ref}` })).toBeVisible();
});

test("puts a lane's cards in order and shows only what is ready to deliver", async ({
  page,
  rpc,
}) => {
  test.setTimeout(120_000);
  const day = nextWeekday();
  const ready = await starredLine(rpc, day);
  await addStock(rpc, ready.partId, 1000);
  const shortA = await starredLine(rpc, day);
  const shortB = await starredLine(rpc, day);
  const mine = [ready, shortA, shortB];
  // On Hold one after another: each goes last.
  for (const line of mine)
    await rpc.moveDeliveryCard({ salesOrderLineId: line.lineId, callOffSeq: null, lane: "hold" });

  await page.goto("/trips/schedule?view=board&starred=true");
  const hold = laneOf(page, "hold");
  const card = (line: { ref: string }) => cardOf(hold, line.ref);
  /** This test's orders in Hold, top first (other tests star orders too). */
  const holdOrder = async () =>
    (
      await hold
        .getByRole("button", { name: /^Order \S+ for / })
        .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? ""))
    )
      .map((label) => label.split(" ")[1])
      .filter((order) => mine.some((l) => l.ref === order));
  await expect(card(shortB)).toBeVisible();
  await expect.poll(holdOrder).toEqual([ready.ref, shortA.ref, shortB.ref]);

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
  await dragOver(card(shortB), card(ready), `the place of Order ${ready.ref}`);
  await expect.poll(holdOrder).toEqual([shortB.ref, ready.ref, shortA.ref]);
  await page.reload();
  await expect(card(shortB)).toBeVisible();
  await expect.poll(holdOrder).toEqual([shortB.ref, ready.ref, shortA.ref]);

  // Stock: only what its stock covers, ready to deliver; then only what is short (card 74).
  await choose(page, /^Stock$/, "Ready (enough stock)");
  await expect(page).toHaveURL(/stock=sufficient/);
  await expect(card(ready)).toBeVisible();
  await expect(card(shortA)).toHaveCount(0);
  await expect(card(shortB)).toHaveCount(0);
  await choose(page, /^Stock$/, "Short");
  await expect(card(ready)).toHaveCount(0);
  await expect(card(shortA)).toBeVisible();
  await expect(card(shortB)).toBeVisible();
  await expect(card(shortA)).toContainText("Stock short");
});

test("tags a delivery, sets its delivery window, and prints its BOL back on the board", async ({
  page,
  rpc,
}) => {
  test.setTimeout(120_000);
  await stubPrint(page);
  const { ref } = await starredLine(rpc, nextWeekday());
  const nextWeek = businessDaysFromToday(7);

  // Next week's board: the card waits in Unscheduled.
  await openBoard(page, nextWeek);
  const cards = laneOf(page, "unscheduled").locator("[data-delivery-card]");
  const card = cards.filter({ has: cardOf(page, ref) });
  await expect(card).toBeVisible();

  // Tags from the list, ticked one right after another: each is saved, none lost to the next.
  await press(card, `Tags: order ${ref}`);
  const tick = (name: string) => page.getByRole("menuitemcheckbox", { name, exact: true });
  await tick("Morning").click();
  await tick("Blind ship").click();
  await tick("Rush").click();
  await tick("Rush").click();
  await expect(tick("Morning")).toBeChecked();
  await expect(tick("Blind ship")).toBeChecked();
  await expect(tick("Rush")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await says(card, "Morning", "Blind ship");
  await page.reload();
  await says(card, "Morning", "Blind ship");
  await expect(card).not.toContainText("Rush");
  await press(card, `Tags: order ${ref}`);
  await tick("Blind ship").click();
  await page.keyboard.press("Escape");
  await expect(card).not.toContainText("Blind ship");

  // A tag of our own: added to the list, put on the card, then removed from the list.
  const tagName = `ZZ Dock ${testCode()}`;
  const tagsDialog = await openDialog(page, "Tags", "Delivery board tags", { exact: true });
  await tagsDialog.getByLabel("New tag name").fill(tagName);
  await press(tagsDialog, "Add tag");
  await expect(tagsDialog.getByLabel(`Tag name: ${tagName}`)).toBeVisible();
  await press(tagsDialog, "Done");
  await press(card, `Tags: order ${ref}`);
  await page.getByRole("menuitemcheckbox", { name: tagName }).click();
  await page.keyboard.press("Escape");
  await expect(card).toContainText(tagName);
  await press(page, "Tags", { exact: true });
  await press(tagsDialog, `Remove tag ${tagName}`);
  await press(tagsDialog, "Remove from every card");
  await expect(tagsDialog.getByLabel(`Tag name: ${tagName}`)).toHaveCount(0);
  await press(tagsDialog, "Done");
  await expect(card).not.toContainText(tagName);
  await expect(card).toContainText("Morning");

  // A delivery window, with a note.
  await press(card, `Appointment: order ${ref}`);
  const appt = page.getByRole("dialog", { name: `Appointment for order ${ref}` });
  await appt.getByLabel("Delivery window").click();
  await fillIn(appt, { From: "08:00", To: "12:00", Note: "ZZ dock 4" }, { exact: true });
  await press(appt, "Save appointment");
  await says(card, "Appt 8:00–12:00", "ZZ dock 4");

  // Print BOL: makes the BOL (a draft note), opens it to print, and comes back to this board.
  const make = await openDialog(card, `Print BOL: order ${ref}`, `Print BOL for order ${ref}`);
  await press(make, "Make BOL and print");
  await expect(page).toHaveURL(/\/despatches\/drafts\/\d+\/print\?back=/);
  await expect(page.getByRole("link", { name: "Delivery board" })).toBeVisible();
  await press(page, "Print", { exact: true });
  await expect(page).toHaveURL(/\/trips\/schedule\?/);
  await expect(page).toHaveURL(new RegExp(`week=${nextWeek}`));
  await expect(card.getByRole("button", { name: `Reprint BOL: order ${ref}` })).toBeVisible();
  await expect(card).toContainText(/BOL D\d+ printed \d\d\/\d\d\/\d\d/);

  // Every button fits inside the card, Reprint BOL and Ship side by side (Trello card 84).
  await expect(card.getByRole("button", { name: `Ship order ${ref}` })).toBeVisible();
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
  await press(card, `Reprint BOL: order ${ref}`);
  await expect(page).toHaveURL(/\/despatches\/drafts\/\d+\/print/);
  await page.getByRole("link", { name: "Delivery board" }).click();
  await expect(page).toHaveURL(new RegExp(`week=${nextWeek}`));
  await expect(card).toContainText("Appt 8:00–12:00");
});

test("adds a trip and a courier trip to a day, picks a card's trip, and moves it on the Trips tab", async ({
  page,
  rpc,
  newTruck,
}) => {
  test.setTimeout(150_000);
  const day = nextWeekday();
  const { ref, orderNo } = await starredLine(rpc, day);
  const { truckCode, truckName } = await newTruck({ floorSpots: 12 });

  // From the day's week, so the Trips tab (one week) shows it too.
  await openBoard(page, day);
  const dayLane = laneOf(page, day);
  const card = (where: Locator) => cardOf(where, ref);
  const unscheduled = laneOf(page, "unscheduled");
  await expect(card(unscheduled)).toBeVisible();

  // Add trip at the top of the day: our truck, in two clicks.
  await pickAction(dayLane, `Add trip on ${dayText(day)}`, new RegExp(truckName));
  await shows(page, new RegExp(`^RT-\\d+ added on ${dayText(day)}: ${truckName}$`));
  const ourTrip = dayLane.locator("[data-trip]").filter({ hasText: truckName });
  await expect(ourTrip).toBeVisible();
  const tripNo = Number(await ourTrip.getAttribute("data-trip"));
  // Named as staff say it: "Trip 2", with its RT number beside.
  const tripName = (await ourTrip.getAttribute("aria-label"))!.split(",")[0]!;
  expect(tripName).toMatch(/^Trip \d+$/);
  await expect(ourTrip).toContainText(`RT-${tripNo}`);

  // And a courier trip, then its carrier.
  await pickAction(dayLane, `Add trip on ${dayText(day)}`, "Courier trip");
  await expect(page.getByText(new RegExp(`^Courier \\d+ added on ${dayText(day)}$`))).toBeVisible();
  const newest = dayLane.locator("[data-courier-trip]").last();
  const courierId = Number(await newest.getAttribute("data-courier-trip"));
  const courier = dayLane.locator(`[data-courier-trip="${courierId}"]`);
  const courierName = (await courier.getAttribute("aria-label"))!;
  expect(courierName).toMatch(/^Courier \d+$/);
  const carrier = `ZZ Carrier ${truckCode}`;
  await courier.hover();
  await pickAction(courier, `Actions: ${courierName}`, "Carrier…");
  const carrierDialog = page.getByRole("dialog", { name: `${courierName} on ${dayText(day)}` });
  await carrierDialog.getByLabel("Carrier").fill(carrier);
  await press(carrierDialog, "Save");
  await expect(courier).toContainText(carrier);

  // The card's Trip picker: onto our trip without the move dialog, then onto the courier.
  const pickTrip = async (from: Locator, name: RegExp) => {
    await card(from).hover();
    await press(from, `Actions: order ${ref}`);
    await page.getByRole("menuitemradio", { name }).click();
  };
  await pickTrip(unscheduled, new RegExp(truckName));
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
  await says(ourColumn, truckName, shownDate(day), "/12 pallet spaces");
  await expect(courierColumn).toContainText(carrier);
  await expect(card(courierColumn)).toBeVisible();

  // Dragged onto our trip: the trip has the order line.
  await dragOver(card(courierColumn), ourColumn, `${dayText(day)}, ${tripName} (RT-${tripNo})`);
  await expect(card(ourColumn)).toBeVisible();
  const ordersOnTrip = async () => (await rpc.getTrip({ tripNo })).lines.map((l) => l.orderNo);
  await expect.poll(ordersOnTrip, { timeout: 10_000 }).toEqual([orderNo]);

  // Onto "Not on a trip": off the trip, still planned for the day.
  await dragOver(card(ourColumn), notOnTrip, "Not on a trip");
  await expect(card(notOnTrip)).toBeVisible();
  await expect(notOnTrip).toContainText(`Planned ${dayText(day)}`);
  await expect(card(ourColumn)).toHaveCount(0);
  await expect.poll(ordersOnTrip, { timeout: 10_000 }).toEqual([]);
});

test("drags notes among a trip's cards, colours them, and sends the trip to Google Maps", async ({
  page,
  rpc,
  newTruck,
}) => {
  test.setTimeout(150_000);
  const day = nextWeekday();
  const first = await starredLine(rpc, day);
  const second = await starredLine(rpc, day);
  // The first customer is on the map; the second has no address, so Google Maps skips it.
  await rpc.updateCustomer({
    code: first.code,
    location: ON_MAP,
    addressLines: ["1 ZZ Road"],
    city: "Testville",
    region: "BC",
  });
  await plantOnMap(rpc);
  const { truckCode } = await newTruck();
  const tripNo = await tripWith(rpc, day, truckCode);
  const onIt = { callOffSeq: null, lane: "day", date: day, tripNo } as const;
  for (const { lineId } of [first, second])
    await rpc.moveDeliveryCard({ salesOrderLineId: lineId, ...onIt });

  await openBoard(page, day);
  const dayLane = laneOf(page, day);
  const onTrip = dayLane.locator(`[data-trip="${tripNo}"]`);
  await expect(onTrip.locator("[data-delivery-card]")).toHaveCount(2);
  const tripName = (await onTrip.getAttribute("aria-label"))!.split(",")[0]!;

  // A note on the trip, from its menu, in blue: at the top of the trip.
  const text = `ZZ back door only ${testCode()}`;
  await onTrip.hover();
  await pickAction(onTrip, `Actions: ${tripName}, RT-${tripNo}`, "Add a note…");
  const onTheTrip = `${dayText(day)}, ${tripName} (RT-${tripNo})`;
  const noteDialog = page.getByRole("dialog", { name: `Note on ${onTheTrip}` });
  await noteDialog.getByLabel("Note").fill(text);
  await noteDialog.getByRole("radio", { name: "Blue" }).check();
  await press(noteDialog, "Save note");
  const note = noteSaying(onTrip, text);
  await expect(note).toHaveAttribute("data-note-colour", "blue");
  const order = () =>
    onTrip
      .locator("[data-delivery-card], [data-delivery-note]")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-delivery-card") ?? "note"));
  const firstKey = `${first.lineId}-0`;
  const secondKey = `${second.lineId}-0`;
  await expect.poll(order).toEqual(["note", firstKey, secondKey]);

  // Dragged between the trip's two order lines: it stays there, for everyone.
  const handle = note.getByRole("button", { name: `Note: ${text}` });
  const lower = onTrip.locator(`[data-delivery-card="${secondKey}"]`);
  await dragOver(handle, lower, `the place of Order ${second.ref}`);
  await expect.poll(order).toEqual([firstKey, "note", secondKey]);
  await page.reload();
  await expect.poll(order).toEqual([firstKey, "note", secondKey]);

  // Recoloured from the note itself.
  await note.hover();
  await press(note, "Actions: note");
  await page.getByRole("menuitemradio", { name: "Green" }).click();
  await expect(note).toHaveAttribute("data-note-colour", "green");

  // Send to Google Maps: the plant, the trip's stop on the map, and the one with no address
  // named as skipped.
  await press(onTrip, `Send ${tripName} to Google Maps`);
  const maps = page.getByRole("menuitem", { name: "Open in Google Maps" });
  await expect(maps).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
  await expect(maps).toHaveAttribute("href", /49\.100000,-122\.300000/);
  await expect(page.locator("[data-maps-skipped]")).toContainText(`ZZ Delivery ${second.code}`);
  await page.keyboard.press("Escape");

  // The trip's own page sends its planned lines too, not only the plant (Trello card 82).
  await page.goto(`/trips?date=${day}&trip=${tripNo}`);
  const card = page.getByRole("article").filter({ hasText: `RT-${tripNo}` });
  await linksTo(card, "Open in Google Maps", /waypoints=49\.100000,-122\.300000/);
  await expect(card.locator("[data-maps-skipped]")).toContainText(`ZZ Delivery ${second.code}`);

  // The Trips tab: the note sits in the trip's column, and one is added there too.
  await page.goto(`/trips/schedule?view=trips&starred=true&week=${day}`);
  const column = page.locator(`[data-trip-column="t${tripNo}"]`);
  await expect(noteSaying(column, text)).toBeVisible();
  const secondNote = `ZZ ring ahead ${testCode()}`;
  const tabDialog = await openDialog(column, "Add a note", /^Note on /);
  await tabDialog.getByLabel("Note").fill(secondNote);
  await press(tabDialog, "Save note");
  const added = noteSaying(column, secondNote);
  await expect(added).toHaveAttribute("data-note-colour", "yellow");
  await expect(
    column.getByRole("button", { name: `Send ${tripName} to Google Maps` }),
  ).toBeVisible();
});
