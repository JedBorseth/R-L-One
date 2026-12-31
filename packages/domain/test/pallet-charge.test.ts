import { describe, expect, it } from "vitest";
import {
  defaultPalletPrice,
  palletEstimate,
  palletFill,
  palletsFor,
  palletsOnLines,
  palletsToBill,
  receiptPallets,
} from "../src/PalletCharge.ts";

describe("pallets for a quantity", () => {
  it("rounds up to whole pallets, and says nothing without a quantity per pallet", () => {
    expect(palletsFor(1000, 360)).toBe(3);
    expect(palletsFor(720, 360)).toBe(2);
    expect(palletsFor(1, 360)).toBe(1);
    expect(palletsFor(1000, null)).toBeNull();
    expect(palletsFor(1000, 0)).toBeNull();
  });
});

describe("the pallets a quantity fills", () => {
  it("is full pallets and one for the rest", () => {
    expect(palletFill(1000, 300)).toEqual([300, 300, 300, 100]);
    expect(palletFill(600, 300)).toEqual([300, 300]);
    expect(palletFill(100.5, 50)).toEqual([50, 50, 0.5]);
    expect(palletFill(1000, 0)).toEqual([1000]);
    expect(palletFill(0, 300)).toEqual([]);
  });
  it("puts goods received on one pallet rather than more than a receipt takes", () => {
    expect(receiptPallets(200, 1)).toHaveLength(200);
    expect(receiptPallets(201, 1)).toEqual([201]);
  });
});

describe("the estimate on an order line", () => {
  const line = { quantity: 1000, palletPrice: 10, palletQty: 360 };
  it("is whole pallets times the price", () => {
    expect(palletEstimate(line)).toEqual({ price: 10, pallets: 3, total: 30 });
    expect(palletEstimate({ ...line, quantity: 1081 })?.total).toBe(40);
  });
  it("is only the price with no quantity per pallet", () => {
    expect(palletEstimate({ ...line, palletQty: null })).toEqual({
      price: 10,
      pallets: null,
      total: null,
    });
  });
  it("is nothing with no charge, free pallets or a line that is not invoiced", () => {
    expect(palletEstimate({ ...line, palletPrice: null })).toBeNull();
    expect(palletEstimate({ ...line, palletPrice: 0 })).toBeNull();
    expect(palletEstimate({ ...line, orderType: "works_only" })).toBeNull();
  });
});

describe("the pallets a despatch bills", () => {
  const line = (
    palletCount: number | null,
    stockPallets: ReadonlyArray<number>,
    price: number | null = 10,
  ) => ({ palletCount, stockPallets, price });

  it("takes the typed count, else the stock pallets", () => {
    expect(palletsToBill([line(3, [1]), line(null, [2, 3])], null)).toEqual([3, 2]);
  });
  it("bills a stock pallet two lines share once", () => {
    expect(palletsToBill([line(null, [1, 2]), line(null, [2])], null)).toEqual([2, 0]);
  });
  it("never bills more than the consignment went on, dearest first", () => {
    expect(palletsToBill([line(2, [], 10), line(2, [], 20)], 3)).toEqual([1, 2]);
    expect(palletsToBill([line(1, [], 10), line(1, [], 10), line(1, [], 10)], 1)).toEqual([
      1, 0, 0,
    ]);
  });
  it("lets a free line carry the shared pallet, so a charged one still bills", () => {
    expect(palletsToBill([line(1, [], 0), line(1, [], 10)], 1)).toEqual([0, 1]);
    expect(palletsToBill([line(1, [], null), line(2, [], 10)], 3)).toEqual([0, 2]);
  });
  it("gives a lone line with no count the consignment's, less what the others say", () => {
    expect(palletsToBill([line(null, [1])], 3)).toEqual([3]);
    expect(palletsToBill([line(2, [1]), line(null, [2])], 5)).toEqual([2, 3]);
  });
});

describe("the pallets the BOL prints beside each line", () => {
  const line = (palletCount: number | null, ...stockPallets: ReadonlyArray<number>) => ({
    palletCount,
    stockPallets,
  });
  const counts = (...args: Parameters<typeof palletsOnLines>) =>
    palletsOnLines(...args).map((l) => (l.shared === 0 ? l.count : `${l.count}+${l.shared}`));

  it("add up to the BOL's own total when lines share a stock pallet", () => {
    const lines = [line(null, 1, 2), line(null, 3, 4), line(null, 2), line(null, 4, 5)];
    expect(counts(lines, null)).toEqual([2, 2, "0+1", "1+1"]);
    expect(counts(lines, 5)).toEqual([2, 2, "0+1", "1+1"]);
    // Loaded on fewer than the stock came from: the last lines share.
    expect(counts(lines, 4)).toEqual([2, 2, "0+1", "0+2"]);
  });

  it("give a lone line the count typed for the whole BOL", () => {
    expect(counts([line(null, 1)], 4)).toEqual([4]);
    expect(counts([line(2), line(null, 1)], 5)).toEqual([2, 3]);
  });

  it("say nothing for lines nobody counted when the BOL has more pallets than they do", () => {
    expect(counts([line(null, 1), line(null, 2)], 6)).toEqual([null, null]);
  });
});

describe("the price a new quote starts at", () => {
  it("is the default's, once it has one", () => {
    const standard = { name: "Standard", price: 10, isDefault: true };
    expect(defaultPalletPrice([{ name: "Oversize", price: 20, isDefault: false }, standard])).toBe(
      10,
    );
    expect(defaultPalletPrice([{ ...standard, price: null }])).toBeNull();
    expect(defaultPalletPrice([])).toBeNull();
  });
});
