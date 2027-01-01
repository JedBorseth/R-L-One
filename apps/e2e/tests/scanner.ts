import type { Page } from "@playwright/test";

/** Milliseconds between two keys of a scanner. */
const GAP = 5;
/** When the last key of the last scan was sent, for the next to come after it. */
let sent = 0;

/**
 * Codes as a scanner sends them, wherever the cursor is: each a burst of keys and Enter, one code
 * right after another, waiting for nothing. Every key says when it was pressed, so a slow machine
 * doesn't turn a scan into typing, which the app tells apart by the time between two keys.
 */
export async function scan(page: Page, ...codes: ReadonlyArray<string | number>) {
  const session = await page.context().newCDPSession(page);
  const keys = codes.flatMap((code) => [...String(code), "Enter"]);
  const from = Math.max(Date.now(), sent + GAP);
  await Promise.all(
    keys.flatMap((key, i) => {
      const at = from + i * GAP;
      sent = at;
      const press = {
        key,
        windowsVirtualKeyCode: key === "Enter" ? 13 : key.toUpperCase().charCodeAt(0),
      };
      return [
        session.send("Input.dispatchKeyEvent", {
          ...press,
          type: "keyDown",
          text: key === "Enter" ? "\r" : key,
          timestamp: at / 1000,
        }),
        session.send("Input.dispatchKeyEvent", {
          ...press,
          type: "keyUp",
          timestamp: (at + 2) / 1000,
        }),
      ];
    }),
  );
  await session.detach();
}

/** Milliseconds between two things a hand does. */
const BY_HAND = 120;

/**
 * The time from a key pressed to the scanner's trigger. Put it between keys Playwright types and a
 * `scan`: sooner, and the key is read as the first of the code.
 */
export const handOver = (page: Page) => page.waitForTimeout(BY_HAND);

/** Keys as a person presses them, and then Enter. */
export async function typeByHand(page: Page, text: string | number) {
  await page.keyboard.type(String(text), { delay: BY_HAND });
  await page.waitForTimeout(BY_HAND);
  await page.keyboard.press("Enter");
}
