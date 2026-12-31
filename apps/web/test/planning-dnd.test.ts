import { expect, test } from "vitest";
import { laneUnder } from "../src/components/planning/dnd";

const strip = { left: 256, right: 1037, top: 400, bottom: 2000 };
const lane = (id: string, left: number, bottom: number) => ({
  id,
  box: { left, right: left + 288, top: 400, bottom },
});
// A long lane, a short one beside it, and a long one running under the drawer.
const lanes = [lane("long", 276, 1990), lane("short", 576, 520), lane("edge", 876, 1990)];
const at = (x: number, y: number) => laneUnder({ x, y }, strip, lanes)?.id;

test("a card held below a short lane is over that lane, so the board keeps sliding", () => {
  expect(at(700, 1500)).toBe("short");
  expect(at(870, 1500)).toBe("edge");
});

test("a card beside the board, over the drawer, or under it is over no lane", () => {
  expect(at(1045, 1500)).toBeUndefined();
  expect(at(700, 2010)).toBeUndefined();
  expect(at(700, 300)).toBeUndefined();
});
