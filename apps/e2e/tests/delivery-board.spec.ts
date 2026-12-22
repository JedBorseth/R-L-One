import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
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
  const created = await rpc<{ order: { orderNo: number }; line: { lineNo: number } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 1000, price: 1.5, dueOn },
  );
  await rpc(request, "setRecordWatch", {
    kind: "salesOrder",
    key: String(created.order.orderNo),
    watching: true,
  });
  return `${created.order.orderNo}/${created.line.lineNo}`;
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
  await page.mouse.up();
}

test("plans a delivery by dragging it onto a day's trip", async ({ page, request }) => {
  test.setTimeout(120_000);
  const day = nextWeekday();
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
  await page.goto("/trips/schedule?view=board&starred=true");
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
  await ask.getByLabel(new RegExp(`^RT-${trip.tripNo} · `)).check();
  await ask.getByRole("button", { name: "Move" }).click();
  await expect(
    page.getByText(`Order ${order} to ${dayText(day)}, RT-${trip.tripNo}`),
  ).toBeVisible();
  const onTrip = dayLane.locator(`[data-trip="${trip.tripNo}"]`);
  await expect(card(onTrip)).toBeVisible();

  // It stays there: the trip has the order line.
  await page.reload();
  await expect(card(onTrip)).toBeVisible();
  const saved = await rpc<{ lines: ReadonlyArray<{ orderNo: number }> }>(request, "getTrip", {
    tripNo: trip.tripNo,
  });
  expect(saved.lines.map((l) => String(l.orderNo))).toEqual([order.split("/")[0]]);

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

  // A tag from the list.
  await card.getByRole("button", { name: `Tags: order ${order}` }).click();
  await page.getByRole("menuitemcheckbox", { name: "Morning" }).click();
  await page.keyboard.press("Escape");
  await expect(card).toContainText("Morning");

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

  // Reprint, then Back without printing: the same board again.
  await card.getByRole("button", { name: `Reprint BOL: order ${order}` }).click();
  await expect(page).toHaveURL(/\/despatches\/drafts\/\d+\/print/);
  await page.getByRole("link", { name: "Delivery board" }).click();
  await expect(page).toHaveURL(new RegExp(`week=${nextWeek}`));
  await expect(card).toContainText("Appt 8:00–12:00");
});
