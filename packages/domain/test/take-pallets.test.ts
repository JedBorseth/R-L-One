import { describe, expect, it } from "vitest";
import { takePallets } from "../src/index.ts";

const pallets = [
  { palletId: 1, quantity: 60 },
  { palletId: 2, quantity: 60 },
  { palletId: 3, quantity: 60 },
];
const taken = (...args: Parameters<typeof takePallets>) =>
  takePallets(...args).map((t) => [t.palletId, t.quantity]);

describe("the pallets a shipment comes off", () => {
  it("fills the quantity in the order given when nobody says which were loaded", () => {
    expect(taken(pallets, 100)).toEqual([
      [1, 60],
      [2, 40],
    ]);
    // Never more than there is.
    expect(taken(pallets, 500)).toEqual([
      [1, 60],
      [2, 60],
      [3, 60],
    ]);
  });

  it("takes the ones loaded first, cut or topped up when the quantity differs", () => {
    const chosen = [{ palletId: 3, quantity: 50 }];
    expect(taken(pallets, 50, { chosen })).toEqual([[3, 50]]);
    expect(taken(pallets, 30, { chosen })).toEqual([[3, 30]]);
    // The rest of a chosen pallet is not assumed: the next in order makes it up.
    expect(taken(pallets, 70, { chosen })).toEqual([
      [3, 50],
      [1, 20],
    ]);
  });

  it("leaves what other lines take, and adds up in hundredths", () => {
    expect(taken(pallets, 60, { taken: new Map([[1, 59.9]]) })).toEqual([
      [1, 0.1],
      [2, 59.9],
    ]);
    // A pallet used up since the pick list was printed is made up from the rest.
    expect(taken(pallets, 20, { chosen: [{ palletId: 9, quantity: 20 }] })).toEqual([[1, 20]]);
  });
});
