import { expect, test } from "vitest";
import { slideFor } from "../src/components/trips/vertical-slide";

// A screen 800 high with a 56 header, over a page that scrolls, and a lane whose list runs on below it.
const screen = { top: 56, bottom: 800, scrollTop: 100, end: 900 };
const list = { top: 300, bottom: 1400, scrollTop: 50, end: 2000 };
const down = { up: false, down: true };
const up = { up: true, down: false };

test("a card held at the very bottom of the screen slides the lane under it, not the page", () => {
  for (const y of [799, 800, 860]) {
    const by = slideFor(y, down, screen, list);
    expect(by.list).toBeGreaterThan(0);
    expect(by.page).toBe(0);
  }
  // Faster the nearer the edge, and not at all from the middle.
  expect(slideFor(790, down, screen, list).list).toBeGreaterThan(
    slideFor(730, down, screen, list).list,
  );
  expect(slideFor(600, down, screen, list)).toEqual({ list: 0, page: 0 });
});

test("the page goes on once the lane is at its end, or has too little of it on screen", () => {
  expect(slideFor(799, down, screen, { ...list, scrollTop: 2000 }).page).toBeGreaterThan(0);
  expect(slideFor(799, down, screen, { ...list, top: 720 }).page).toBeGreaterThan(0);
  expect(slideFor(799, down, screen, null).page).toBeGreaterThan(0);
});

test("it slides back up, and only the way the card was carried", () => {
  expect(slideFor(310, up, screen, list).list).toBeLessThan(0);
  expect(slideFor(310, down, screen, list)).toEqual({ list: 0, page: 0 });
  expect(slideFor(60, up, screen, { ...list, scrollTop: 0 }).page).toBeLessThan(0);
});
