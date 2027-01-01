import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { addDays, businessDaysFromToday, shownDate } from "./dates.ts";
import { drop } from "./drag.ts";
import { downloadPdf } from "./pdf-text.ts";
import { createTestMachine } from "./print-helpers.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1100 } });

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** A ZZ customer's job with one step on `machineCode`, unplanned (in the drawer). */
async function newJob(request: APIRequestContext, machineCode: string) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Lanes ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ lanes carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 1000, price: 1.5, dueOn: businessDaysFromToday(20) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode });
  return woNo;
}

/**
 * Drags with the mouse in small steps, once the board has settled. The target is scrolled into
 * view first: with many machines its lane is off to the side of the board. The card is let go
 * only once the board announces it is over `over` (what a screen reader hears): the board
 * catches up with the pointer a render later, and a release before then drops the card on
 * whatever it was over last. The target's box is read again on each try, in case the lanes
 * have moved since.
 */
async function drag(page: Page, source: Locator, target: Locator, over: string) {
  await expect(page.getByRole("region", { name: "Planning board" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await target.scrollIntoViewIfNeeded();
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  if (!from) throw new Error("drag source is not visible");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  // Past the 5px the board needs to pick a card up.
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  const announced = page.locator('[id^="DndLiveRegion-"]').filter({ hasText: `is over ${over}.` });
  await expect(async () => {
    const to = await target.boundingBox();
    if (!to) throw new Error("drop target is not visible");
    await page.mouse.move(to.x + to.width / 2, to.y + Math.min(to.height / 2, 24), { steps: 8 });
    await expect(announced).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await drop(page);
}

/** Cards in a lane, top to bottom, as job numbers. */
const jobsIn = async (lane: Locator) =>
  (await lane
    .locator('[data-operation] > [aria-roledescription="draggable"]')
    .evaluateAll((els) =>
      els.map((el) => /Job (\d+)/.exec(el.getAttribute("aria-label") ?? "")?.[1] ?? ""),
    )) as ReadonlyArray<string>;

test("plans jobs in a machine's lane, asking for the day", async ({ page, request }) => {
  test.setTimeout(120_000);
  const machineCode = await createTestMachine(request, { description: "ZZ lanes press" });
  const first = await newJob(request, machineCode);
  const second = await newJob(request, machineCode);
  // The day asked for may be one the line is closed (a weekend, a holiday): the job then goes
  // on the line's next working day, so the day it landed on is read back from the lane.
  const asked = businessDaysFromToday(3);

  // The lanes are the planning page's default layout.
  await page.goto("/planning");
  await expect(page.getByRole("radio", { name: "Lanes" })).toHaveAttribute("aria-checked", "true");
  const lane = page.locator(`section[data-lane="${machineCode}"]`);
  await expect(lane).toBeVisible();
  await expect(lane.getByText("Nothing planned. Drop a job here.")).toBeVisible();
  const drawer = page.getByRole("complementary", { name: "Planning drawer" });
  const search = drawer.getByRole("textbox", { name: "Search unscheduled" });

  // Dropped in the lane: the day is asked for.
  await search.fill(String(first));
  await drag(
    page,
    drawer.getByRole("button", { name: `Unscheduled job ${first}` }),
    lane,
    `the end of ${machineCode}'s lane`,
  );
  const dialog = page.getByRole("dialog", { name: `Plan job ${first} on ${machineCode}` });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Day").fill(asked);
  await dialog.getByRole("button", { name: /^Plan on / }).click();
  await expect(page.getByText(`Job ${first} planned on ${machineCode}`)).toBeVisible();
  await expect.poll(() => jobsIn(lane)).toEqual([String(first)]);
  // Read the day once the board holds the server's plan, not the move it showed at once.
  await expect(page.getByRole("region", { name: "Planning board" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const days = lane.locator("[data-lane-day]");
  await expect(days).toHaveCount(1);
  const day = await days.getAttribute("data-lane-day");
  if (!day || day < asked)
    throw new Error(`job ${first} landed on ${day}, not on or after ${asked}`);
  // Two days on from it: if that day is closed too, the job only moves later still.
  const later = addDays(day, 2);

  // Dropped on a card: its day is suggested, and it runs before that card.
  await search.fill(String(second));
  await drag(
    page,
    drawer.getByRole("button", { name: `Unscheduled job ${second}` }),
    lane.getByRole("button", { name: `Job ${first} on ${machineCode}`, exact: false }),
    `${machineCode}'s lane, before another job`,
  );
  const again = page.getByRole("dialog", { name: `Plan job ${second} on ${machineCode}` });
  await expect(again.getByLabel("Day")).toHaveValue(shownDate(day));
  await again.getByRole("button", { name: /^Plan on / }).click();
  await expect.poll(() => jobsIn(lane)).toEqual([String(second), String(first)]);

  // A card's menu changes its day; the lane stays in day order.
  await lane.getByRole("button", { name: `Job ${second} on ${machineCode}`, exact: false }).hover();
  await lane.getByRole("button", { name: `Actions: job ${second}` }).click();
  await page.getByRole("menuitem", { name: "Change day…" }).click();
  const change = page.getByRole("dialog", { name: `Plan job ${second} on ${machineCode}` });
  await change.getByLabel("Day").fill(later);
  await change.getByRole("button", { name: /^Plan on / }).click();
  await expect.poll(() => jobsIn(lane)).toEqual([String(first), String(second)]);
  await expect(days).toHaveCount(2);

  // A lane grows with its cards rather than scrolling inside itself.
  const laneScrolls = await lane.evaluate(
    (el) =>
      getComputedStyle(el).maxHeight !== "none" ||
      [el, ...el.querySelectorAll("*")].some((node) =>
        /auto|scroll/.test(getComputedStyle(node).overflowY),
      ),
  );
  expect(laneScrolls).toBe(false);

  // Saved: the plan survives a reload, and the calendar shows the same.
  await page.reload();
  await expect
    .poll(() => jobsIn(page.locator(`section[data-lane="${machineCode}"]`)))
    .toEqual([String(first), String(second)]);
  await page.getByRole("radio", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/layout=calendar/);
  await expect(page.getByRole("heading", { name: /^Week of / })).toBeVisible();
});

test("says which later steps a move takes with it, and undoes it", async ({ page, request }) => {
  test.setTimeout(120_000);
  const first = await createTestMachine(request, { description: "ZZ first press" });
  const second = await createTestMachine(request, { description: "ZZ second press" });
  const woNo = await newJob(request, first);
  await rpc(request, "addJobOperation", { woNo, seq: 20, machineCode: second });
  const { operations, dueOn } = await rpc<{
    operations: ReadonlyArray<{ id: number }>;
    dueOn: string;
  }>(request, "getWorksOrder", { woNo });
  const planned = async () =>
    (
      await rpc<{ operations: ReadonlyArray<{ plannedOn: string | null }> }>(
        request,
        "getWorksOrder",
        { woNo },
      )
    ).operations.map((o) => o.plannedOn);
  for (const [i, op] of operations.entries()) {
    await rpc(request, "planOperation", {
      operationId: op.id,
      plannedOn: businessDaysFromToday(3 + i),
      pushLater: false,
    });
  }
  const before = await planned();

  await page.goto("/planning");
  const lane = page.locator(`section[data-lane="${first}"]`);
  await lane.getByRole("button", { name: `Job ${woNo} on ${first}`, exact: false }).hover();
  await lane.getByRole("button", { name: `Actions: job ${woNo}` }).click();
  await page.getByRole("menuitem", { name: "Change day…" }).click();
  const dialog = page.getByRole("dialog", { name: `Plan job ${woNo} on ${first}` });
  // On the day it is due, its second step can only run after: said in the dialog.
  await dialog.getByLabel("Day").fill(dueOn);
  const also = dialog.getByRole("note", { name: "Later steps that move too" });
  await expect(also).toContainText(second);
  await expect(also).toContainText("after it is due");
  await dialog.getByRole("button", { name: /^Plan on / }).click();
  const said = page.getByText(`Job ${woNo} planned on ${first}`);
  await expect(said).toBeVisible();
  await expect.poll(planned).not.toEqual(before);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("2 steps are back where they were")).toBeVisible();
  expect(await planned()).toEqual(before);
});

test("prints overdue jobs first on today's work-to list", async ({ page, request }) => {
  test.setTimeout(120_000);
  const machineCode = await createTestMachine(request, { description: "ZZ overdue press" });
  const late = await newJob(request, machineCode);
  const { operations } = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(
    request,
    "getWorksOrder",
    { woNo: late },
  );
  await rpc(request, "planOperation", {
    operationId: operations[0]?.id,
    plannedOn: addDays(businessDaysFromToday(0), -10),
  });
  await page.goto(`/planning/work-to?machine=${machineCode}`);
  const { text } = await downloadPdf(page);
  expect(text).toContain(String(late));
  expect(text).toContain("Overdue: planned");
});
