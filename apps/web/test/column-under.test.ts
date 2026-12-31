import { expect, test } from "vitest";
import { columnUnder } from "../src/components/trips/column-under";

const column = (id: string, left: number, bottom: number, inset = 0) => ({
  id,
  box: { left: left + inset, right: left + 256 - inset, top: 200 + inset, bottom },
});
// A long day with a trip in it, and an empty day beside it whose lane ends near the top.
const columns = [column("mon", 0, 900), column("mon trip", 0, 700, 8), column("tue", 268, 390)];
const at = (x: number, y: number) => columnUnder({ x, y }, columns)?.id;

test("a card held below a short day is on that day, at the screen's edge and between days too", () => {
  expect(at(400, 850)).toBe("tue");
  expect(at(540, 600)).toBe("tue");
  expect(at(265, 600)).toBe("tue");
  expect(at(100, 950)).toBe("mon");
});

test("a card held above the days, or well away from them, is on none", () => {
  expect(at(400, 100)).toBeUndefined();
  expect(at(700, 600)).toBeUndefined();
});
