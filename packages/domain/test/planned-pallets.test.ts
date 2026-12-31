import { expect, it } from "vitest";
import { plannedPallets } from "../src/index.ts";

it("counts a line's pallets by the item only when its stock is booked in as one lump", () => {
  const lump = { piecesPerPallet: 200, largestPallet: 1000 };
  expect(plannedPallets(lump, 1000)).toBe(5);
  expect(plannedPallets(lump, 1001)).toBe(6);
  expect(plannedPallets(lump, undefined)).toBeUndefined();
  // Booked in pallet by pallet, the stock says it, a part pallet included.
  expect(plannedPallets({ piecesPerPallet: 200, largestPallet: 200 }, 1000)).toBeUndefined();
  expect(plannedPallets({ piecesPerPallet: null, largestPallet: 1000 }, 1000)).toBeUndefined();
  expect(plannedPallets({ piecesPerPallet: 200 }, 1000)).toBeUndefined();
});
