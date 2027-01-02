import { businessDaysFromToday } from "./dates.ts";
import { planSettled } from "./drag.ts";
import { expect, test } from "./fixtures.ts";
import { CATCH_UP, laneCard, laneOf, pickOnCard, plannedJob } from "./plan-board.ts";
import { createTestMachine, testCode } from "./print-helpers.ts";
import { addCode } from "./records.ts";
import { openDialog, press } from "./screen.ts";

/**
 * What stops a job running, on the planning board: a hold with its reason, machines with no run
 * speed, and moving a broken-down machine's steps in one go. Also a finger on the board: a swipe
 * over a card scrolls, a card held for a moment is picked up. Made-up ZZ data only.
 */
test.use({ viewport: { width: 1600, height: 1000 } });

test("a job put on hold says why on the board, drops out of the ready ones, and is released", async ({
  page,
  rpc,
}) => {
  test.slow();
  const machineCode = await createTestMachine(rpc, {
    description: "ZZ hold press",
    runSpeed: 1000,
  });
  const held = await plannedJob(rpc, machineCode);
  const ready = await plannedJob(rpc, machineCode);
  // Its second step waits for the first, so it can't run yet.
  const next = await createTestMachine(rpc, { description: "ZZ hold gluer", runSpeed: 1000 });
  const waits = await rpc.addJobOperation({ woNo: ready.woNo, seq: 20, machineCode: next });
  await rpc.planOperation({ operationId: waits.id, plannedOn: businessDaysFromToday(4) });

  await page.goto("/planning");
  await expect(laneCard(page, next, ready.woNo)).toBeVisible();
  // The card's details go with its menu: left up over the next card, they took the press meant
  // to pick that one up.
  const details = page.locator('[data-slot="tooltip-content"]');
  await laneCard(page, machineCode, held.woNo).hover();
  await expect(details).toContainText(`Job ${held.woNo}`);
  await press(laneOf(page, machineCode), `Actions: job ${held.woNo}`);
  await expect(page.getByRole("menuitem", { name: "Put job on hold…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(details).toHaveCount(0);

  await pickOnCard(page, machineCode, held.woNo, "Put job on hold…");
  const dialog = page.getByRole("dialog", { name: "Put job on hold" });
  await expect(dialog.getByRole("button", { name: "Put on hold" })).toBeDisabled();
  await dialog.getByLabel("Reason").fill("ZZ waiting for the customer's artwork");
  await press(dialog, "Put on hold");
  await expect(dialog).toHaveCount(0);
  await expect(laneCard(page, machineCode, held.woNo)).toContainText(
    "ZZ waiting for the customer's artwork",
    CATCH_UP,
  );

  // Only what can run: the held job goes, the other stays.
  await page.getByRole("checkbox", { name: "Ready to run only" }).click();
  await expect(page).toHaveURL(/ready=true/);
  await expect(laneCard(page, machineCode, held.woNo)).toHaveCount(0, CATCH_UP);
  await expect(laneCard(page, machineCode, ready.woNo)).toBeVisible();
  await expect(laneCard(page, next, ready.woNo)).toHaveCount(0);
  await press(page.getByRole("status", { name: "Jobs hidden" }), "Show every job");
  await expect(laneCard(page, machineCode, held.woNo)).toBeVisible();

  // Its page says so too, and releases it.
  await page.goto(`/production/${held.woNo}`);
  const notice = page.getByRole("status", { name: "Job on hold" });
  await expect(notice).toContainText("ZZ waiting for the customer's artwork");
  await press(notice, "Release job");
  await expect(notice).toHaveCount(0, CATCH_UP);
});

test("a machine with no run speed is flagged on the plan, with the way to set it", async ({
  page,
  rpc,
}) => {
  const machineCode = await createTestMachine(rpc, { description: "ZZ speedless press" });
  const { woNo } = await plannedJob(rpc, machineCode);

  await page.goto("/planning");
  await expect(laneCard(page, machineCode, woNo)).toContainText("No speed set");
  await laneOf(page, machineCode)
    .getByRole("link", { name: `Set the speed of ${machineCode}` })
    .click();
  await expect(page).toHaveURL(/\/setup\/machines\?.*edit=/);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Run speed (/h)")).toBeVisible();
  await dialog.getByLabel("Run speed (/h)").fill("1200");
  await dialog.getByRole("checkbox", { name: /Update spec routes and open jobs/ }).click();
  await press(dialog, "Save machine");
  await expect(dialog).toHaveCount(0);

  // The step took the speed, so its run counts.
  await page.goto("/planning");
  await expect(laneCard(page, machineCode, woNo)).toBeVisible();
  await expect(laneCard(page, machineCode, woNo)).not.toContainText("No speed set");
});

test("moves every step of one machine to another in one go", async ({ page, rpc }) => {
  test.slow();
  // Work moves between machines that do the same operation.
  const operationCode = testCode();
  await addCode(rpc, "operation_code", operationCode, `ZZ Printing ${operationCode}`);
  const broken = await createTestMachine(rpc, { description: "ZZ broken press", operationCode });
  const spare = await createTestMachine(rpc, { description: "ZZ spare press", operationCode });
  const first = await plannedJob(rpc, broken);
  const second = await plannedJob(rpc, broken);
  const stays = await plannedJob(rpc, broken);

  await page.goto("/planning");
  await expect(laneCard(page, broken, first.woNo)).toBeVisible();
  const dialog = await openDialog(page, "Move steps", "Move steps");
  await dialog.getByLabel("On machine").click();
  await page.getByRole("option", { name: new RegExp(`^${broken} `) }).click();
  await dialog.getByLabel("Move to machine").click();
  await page.getByRole("option", { name: new RegExp(`^${spare} `) }).click();
  // Only the day picked, until more is asked for.
  await expect(dialog.getByText(`Nothing is planned on ${broken}`)).toBeVisible();
  await press(dialog, "Everything from then on");
  await expect(dialog.getByRole("button", { name: "Move 3 steps" })).toBeEnabled();
  await dialog.getByRole("checkbox", { name: `Tick job ${stays.woNo} step 10` }).click();
  await press(dialog, "Move 2 steps");
  await expect(dialog).toHaveCount(0);

  await expect(laneCard(page, spare, first.woNo)).toBeVisible(CATCH_UP);
  await expect(laneCard(page, spare, second.woNo)).toBeVisible();
  await expect(laneCard(page, broken, stays.woNo)).toBeVisible();
  await expect(laneCard(page, broken, first.woNo)).toHaveCount(0);
});

test.describe("on a tablet", () => {
  test.use({ viewport: { width: 1280, height: 480 }, hasTouch: true });

  test("a swipe over a card scrolls the page; a card held for a moment is picked up", async ({
    page,
    rpc,
  }) => {
    const machineCode = await createTestMachine(rpc, { description: "ZZ touch press" });
    const { woNo } = await plannedJob(rpc, machineCode);
    await page.goto("/planning");
    const target = laneCard(page, machineCode, woNo);
    await expect(target).toBeVisible();
    await planSettled(page);
    const middle = async () => {
      const box = await target.boundingBox();
      if (!box) throw new Error("the card is not on the screen");
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const picked = page.locator('[id^="DndLiveRegion-"]').filter({ hasText: /Picked up|is over/ });
    const cdp = await page.context().newCDPSession(page);

    // The card sits low on the page, so once scrolled to there is page above it to swipe back to.
    // Touch events, as a finger sends them: CDP's `synthesizeScrollGesture` scrolls nothing here.
    // The page's own scroll is read, for another test's job can shift the card on the screen.
    await target.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
    const scrolled = () => page.evaluate(() => window.scrollY);
    const start = await scrolled();
    expect(start).toBeGreaterThan(100);
    const from = await middle();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    for (let step = 1; step <= 10; step++) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: from.x, y: from.y + 12 * step }],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(async () => start - (await scrolled())).toBeGreaterThan(50);
    await expect(picked).toHaveCount(0);

    // Held still for a moment, then moved: now it drags.
    await target.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
    const at = await middle();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await expect(picked).toHaveCount(1);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  });
});
