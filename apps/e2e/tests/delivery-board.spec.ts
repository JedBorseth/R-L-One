import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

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
  return { order: `${created.order.orderNo}/${created.line.lineNo}`, lineId: created.line.id };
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
