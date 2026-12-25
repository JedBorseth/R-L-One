import type { Page } from "@playwright/test";

/**
 * Lets go of a dragged card. dnd-kit swallows every click for 50 ms after a drop
 * (`PointerSensor.detach`), so a test that clicks at once has its click ignored; no one at a
 * screen is that quick.
 */
export async function drop(page: Page) {
  await page.mouse.up();
  await page.waitForTimeout(100);
}
