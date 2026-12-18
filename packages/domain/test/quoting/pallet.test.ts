import { describe, expect, it } from "vitest";
import {
  bundlesIn,
  layerPattern,
  palletLoad,
  truckLoad,
  wholeBundles,
} from "../../src/quoting/pallet.ts";

/**
 * Pallet patterns, pallet quantities and trucks (docs/quoting.md, "Pallets and trucks"). Every
 * expectation is worked by hand on a 40 × 48 pallet (40 across, 48 along).
 */

describe("layer pattern", () => {
  it("the owner's example: a 22 × 44 glued blank folds to 22 × 22, 4 a layer with 2 in overhang", () => {
    // Knocked down it is 22 × 44 ÷ 2. Room is 40 + 2 + 2 = 44 across and 48 + 4 = 52 along:
    // ⌊44 ÷ 22⌋ × ⌊52 ÷ 22⌋ = 2 × 2. The load is 44 × 44: 2 in past each side of the 40.
    const p = layerPattern({ w: 22, l: 44 / 2 }, { overhang: 2 });
    expect(p.perLayer).toBe(4);
    expect(p.text).toBe("2 × 2");
    expect(p.grid).toBe(true);
    expect(p.oversize).toBe(false);
    expect(p.load).toEqual({ w: 44, l: 44 });
    expect(p.overhang).toEqual({ w: 2, l: 0 });
    expect(p.footprint).toEqual({ w: 44, l: 48 });
    // Centred: 2 in over the left edge, 2 in in from each end.
    expect(p.rects.map((r) => [r.x, r.y])).toEqual([
      [-2, 2],
      [20, 2],
      [-2, 24],
      [20, 24],
    ]);
  });

  it("with no overhang the same piece fits only 2 (1 across × 2 along)", () => {
    const p = layerPattern({ w: 22, l: 22 }, { overhang: 0 });
    expect(p.perLayer).toBe(2);
    expect(p.text).toBe("1 × 2");
    expect(p.overhang).toEqual({ w: 0, l: 0 });
    expect(p.footprint).toEqual({ w: 40, l: 48 });
  });

  it("a piece that only fits turned", () => {
    // 46 across is more than 44; turned, 20 across fits twice and 46 along fits in 52.
    const p = layerPattern({ w: 46, l: 20 }, { overhang: 2 });
    expect(p.perLayer).toBe(2);
    expect(p.text).toBe("2 × 1 turned");
    expect(p.rects.every((r) => r.turned && r.w === 20 && r.l === 46)).toBe(true);
    expect(p.load).toEqual({ w: 40, l: 46 });
    expect(p.overhang).toEqual({ w: 0, l: 0 });
  });

  it("a mixed pattern beats both plain grids", () => {
    // 20 × 25, no overhang. Grids: ⌊40 ÷ 20⌋ × ⌊48 ÷ 25⌋ = 2, ⌊40 ÷ 25⌋ × ⌊48 ÷ 20⌋ = 2.
    // Two straight (40 × 25), then one turned (25 × 20) in the 23 in left: 3, 40 × 45.
    const p = layerPattern({ w: 20, l: 25 }, { overhang: 0 });
    expect(p.perLayer).toBe(3);
    expect(p.text).toBe("2 × 1 + 1 turned");
    expect(p.grid).toBe(false);
    expect(p.load).toEqual({ w: 40, l: 45 });
    expect(p.rects).toEqual([
      { x: 0, y: 1.5, w: 20, l: 25, turned: false },
      { x: 20, y: 1.5, w: 20, l: 25, turned: false },
      { x: 0, y: 26.5, w: 25, l: 20, turned: true },
    ]);
  });

  it("prefers the way round with the least overhang among equal counts", () => {
    // 22 × 21: straight 2 × 2 is 44 × 42 (2 in over each side), turned 2 × 2 is 42 × 44 (1 in).
    const p = layerPattern({ w: 22, l: 21 }, { overhang: 2 });
    expect(p.perLayer).toBe(4);
    expect(p.text).toBe("2 × 2 turned");
    expect(p.overhang).toEqual({ w: 1, l: 0 });
  });

  it("an oversize sheet still ships, one a layer, the way round that hangs over least", () => {
    // 50 × 60: straight hangs 5 and 6 over; turned (60 across) 10. Neither fits 44 × 52.
    const p = layerPattern({ w: 50, l: 60 }, { overhang: 2 });
    expect(p.perLayer).toBe(1);
    expect(p.oversize).toBe(true);
    expect(p.text).toBe("1");
    expect(p.load).toEqual({ w: 50, l: 60 });
    expect(p.overhang).toEqual({ w: 5, l: 6 });
    expect(p.footprint).toEqual({ w: 50, l: 60 });
    expect(p.rects).toEqual([{ x: -5, y: -6, w: 50, l: 60, turned: false }]);
  });

  it("another pallet size, and nothing to lay out", () => {
    expect(layerPattern({ w: 24, l: 20 }, { pallet: { w: 48, l: 40 } }).text).toBe("2 × 2");
    expect(layerPattern({ w: 0, l: 20 }).perLayer).toBe(0);
  });
});

describe("pallet quantity", () => {
  it("layers = ⌊max height ÷ thickness⌋, quantity = per layer × layers", () => {
    // A knocked-down C-flute box is two calipers: 2 × 5/32 = 5/16 in. 30 ÷ 5/16 = 96 layers.
    const p = palletLoad({ w: 22, l: 22 }, { thickness: 0.3125, maxHeight: 30, overhang: 2 });
    expect([p.perLayer, p.layers, p.perPallet, p.loadHeight]).toEqual([4, 96, 384, 30]);
    // 48 in: ⌊153.6⌋ = 153 layers, 47 13/16 in high.
    const q = palletLoad({ w: 22, l: 22 }, { thickness: 0.3125, maxHeight: 48, overhang: 2 });
    expect([q.layers, q.perPallet, q.loadHeight]).toEqual([153, 612, 47.8125]);
  });

  it("at least one layer; none without a thickness", () => {
    expect(palletLoad({ w: 10, l: 10 }, { thickness: 5, maxHeight: 4 }).layers).toBe(1);
    expect(palletLoad({ w: 10, l: 10 }, { thickness: 0, maxHeight: 48 }).perPallet).toBe(0);
  });
});

describe("truck", () => {
  it("pallets per truck, whichever way round fits more", () => {
    // 44 × 48 on a 98 × 636 floor: straight 2 × ⌊636 ÷ 48⌋ = 26, turned 2 × ⌊636 ÷ 44⌋ = 28.
    expect(truckLoad({ w: 44, l: 48 })).toEqual({
      across: 2,
      along: 14,
      high: 1,
      turned: true,
      pallets: 28,
    });
    // 48 × 40: straight 2 × ⌊636 ÷ 40⌋ = 30, turned 2 × ⌊636 ÷ 48⌋ = 26.
    expect(truckLoad({ w: 48, l: 40 })).toMatchObject({ across: 2, along: 15, turned: false });
  });

  it("times pallets stacked high, and another trailer", () => {
    expect(truckLoad({ w: 48, l: 40 }, { high: 2 }).pallets).toBe(60);
    // A 96 × 288 straight truck: straight ⌊96 ÷ 40⌋ × ⌊288 ÷ 48⌋ = 12, turned 2 × 7 = 14.
    expect(truckLoad({ w: 40, l: 48 }, { trailer: { w: 96, l: 288 } }).pallets).toBe(14);
  });
});

describe("bundles", () => {
  it("rounds the quantity per pallet down to whole bundles", () => {
    // 487 in 25s: 19 bundles, 475. In 15s: 32 bundles, 480.
    expect(wholeBundles(487, 25)).toBe(475);
    expect(wholeBundles(487, 15)).toBe(480);
    expect(wholeBundles(500, 25)).toBe(500);
    expect(bundlesIn(475, 25)).toBe(19);
    expect(bundlesIn(480, 15)).toBe(32);
  });

  it("leaves it alone when not bundled or under one bundle", () => {
    expect(wholeBundles(487, 0)).toBe(487);
    expect(wholeBundles(10, 25)).toBe(10);
    expect(bundlesIn(487, 0)).toBeNull();
    expect(bundlesIn(487, 25)).toBeNull();
  });
});
