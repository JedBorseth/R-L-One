import { expect, it } from "vitest";
import { plannedPallets } from "../src/index.ts";

const takes = (...quantities: ReadonlyArray<number>) =>
  quantities.map((quantity) => ({ quantity }));

it("counts a line's pallets by the item only for what comes off a lump", () => {
  expect(plannedPallets(200, takes(1000))).toBe(5);
  expect(plannedPallets(200, takes(1001))).toBe(6);
  // A part pallet used up first is one more, whatever the quantity comes to.
  expect(plannedPallets(200, takes(40, 960))).toBe(6);
  // Booked in pallet by pallet, the stock says it, a part pallet included.
  expect(plannedPallets(250, takes(120, ...Array(9).fill(250), 130))).toBeUndefined();
  expect(plannedPallets(200, [])).toBeUndefined();
  expect(plannedPallets(null, takes(1000))).toBeUndefined();
});
