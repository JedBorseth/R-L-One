import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Lets go of a dragged card. dnd-kit swallows every click for 50 ms after a drop
 * (`PointerSensor.detach`), so a test that clicks at once has its click ignored; no one at a
 * screen is that quick.
 */
export async function drop(page: Page) {
  await page.mouse.up();
  await page.waitForTimeout(100);
}

/** Picks a card up with the mouse: boards need 5px of movement to start a drag. */
async function pickUp(source: Locator, target: Locator) {
  const { mouse } = source.page();
  if ((await target.count()) > 0) await target.scrollIntoViewIfNeeded();
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  if (!from) throw new Error("drag source is not visible");
  const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
  await mouse.move(x, y);
  await mouse.down();
  await mouse.move(x + 12, y + 12, { steps: 4 });
}

/** Moves over the target, `below` px under its top edge or at its middle, whichever is nearer. */
async function moveOver(target: Locator, below: number, steps: number) {
  const to = await target.boundingBox();
  if (!to) throw new Error("drop target is not visible");
  const y = to.y + Math.min(to.height / 2, below);
  await target.page().mouse.move(to.x + to.width / 2, y, { steps });
}

/**
 * Drags a card onto `target` in small steps, letting go only once the board announces it is over
 * `over` (what a screen reader hears): a board catches up with the pointer a render later, and a
 * release before then drops the card on whatever it was over last. The target is measured again on
 * each try, in case the lanes have moved since.
 */
export async function dragOver(source: Locator, target: Locator, over: string, below = 16) {
  const page = source.page();
  await pickUp(source, target);
  const announced = page.locator('[id^="DndLiveRegion-"]').filter({ hasText: `is over ${over}.` });
  await expect(async () => {
    await moveOver(target, below, 8);
    await expect(announced).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await drop(page);
}

/**
 * Waits for the planning board to settle: after a drop it is busy until the server's fresh plan
 * has replaced the move, and the cards it renders again then would go stale under locators.
 */
export const planSettled = (page: Page) =>
  expect(page.getByRole("region", { name: "Planning board" })).toHaveAttribute(
    "aria-busy",
    "false",
  );

/** Drags a card of the settled planning board onto `target`, which may show only while dragging. */
export async function dragOnPlan(source: Locator, target: Locator) {
  await planSettled(source.page());
  await pickUp(source, target);
  await moveOver(target, 28, 12);
  await drop(source.page());
}
