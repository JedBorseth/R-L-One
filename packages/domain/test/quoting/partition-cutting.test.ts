import { describe, expect, it } from "vitest";
import { partitionSheetsFor } from "../../src/PartitionPieces.ts";
import {
  type PartitionCutting,
  type PartitionInputs,
  partitionEngine,
  partitionPieceDie,
  partitionWithCutting,
} from "../../src/quoting/types/partition.ts";
import { boardAnswer, contextOn, NO_BENEFITS, pricerOf, qty, quoting } from "./support.ts";

/**
 * Trello card 121 (Mike, December 2026): every partition is one item with one price, its long
 * and short pieces tracked underneath, quoted slotted or die cut, the pieces together or
 * separately, with board priced on the sheets actually used.
 */

// A made-up ZZ book at $200/MSF, no set-up; rates are the engine's made-up defaults.
const zzBoard = pricerOf(
  () => boardAnswer(200),
  (s) => `${s.flute ?? s.wall} flute ${s.grade}`,
);
const ctx = contextOn(zzBoard, {}, { benefits: NO_BENEFITS, oversPct: 0 });

const base = partitionEngine.defaults(ctx);
const cutting = (patch: Partial<PartitionCutting>): PartitionCutting => ({
  ...(base.cutting as PartitionCutting),
  ...patch,
});
/** The card's example: 1,000 of a 12 × 10 × 10, 12 cell (2 long + 3 short pieces each). */
const {
  inputs: example,
  column: first,
  calc,
  spec: specOf,
} = quoting(partitionEngine, ctx, {
  L: 12,
  W: 10,
  H: 10,
  cellType: "12 cell - 3 x 4",
  columns: qty(1000),
});
const corrugated = (patch: Partial<PartitionInputs>) =>
  example({
    material: "board",
    sheet: { ...base.sheet, mode: "custom", stockW: 48, stockL: 80 },
    ...patch,
  });
const SLOTTED = cutting({ method: "slotted", together: true });
/** Die cut separately, 6 long pieces and 8 short ones out. */
const SIX_AND_EIGHT = cutting({
  method: "diecut",
  together: false,
  dies: { long: { out: 6, w: 0, l: 0 }, short: { out: 8, w: 0, l: 0 } },
});

describe("partition cutting: the card's example (no spoilage)", () => {
  it("die cut separately: two dies, 6 out and 8 out, 334 and 375 sheets", () => {
    const { orderSheets } = first(corrugated({ cutting: SIX_AND_EIGHT }));
    expect(orderSheets.map((s) => [s.label, s.up, s.sheets])).toEqual([
      ["Long pieces", 6, 334],
      ["Short pieces", 8, 375],
    ]);
  });

  it('chipboard off a 42" roll: 250 cuts at 54", 1,125 linear ft', () => {
    // Mike's layout, 4 partitions a cut (2 long + 3 short end to end, 4 strips across the roll).
    const I = example({
      material: "chip",
      sheet: { ...base.sheet, mode: "stock", rollW: 42, sets: 4 },
      cutting: SLOTTED,
    });
    expect(first(I).orderSheets.map((s) => [s.label, s.sheetW, s.sheetL, s.up, s.sheets])).toEqual([
      ["Whole partitions", 42, 54, 4, 250],
    ]);
    expect(specOf(I).rolls?.map((r) => [r.rollW, r.sheets, r.sheetL, r.linFt])).toEqual([
      [42, 250, 54, 1125],
    ]);
  });
});

describe("partition cutting: the rules", () => {
  it('die cut sheets are the die plus 0.5" each side: a 20 × 25 die runs on 21 × 26', () => {
    const on = (trim: number) =>
      partitionPieceDie(10, 12.5, { out: 4, w: 20, l: 25 }, trim, {
        mode: "custom",
        w: 48,
        l: 80,
      });
    expect(on(0.5)).toMatchObject({ up: 4, die: { w: 20, l: 25 }, sheetW: 21, sheetL: 26 });
    // The trim can be changed on the quote.
    expect(on(0)).toMatchObject({ sheetW: 20, sheetL: 25 });
  });

  it("die cut together: one die of whole partitions, trim round it", () => {
    const I = corrugated({ cutting: cutting({ method: "diecut", together: true }) });
    const [s] = first(I).orderSheets;
    // The strips inside 47 × 79, then 0.5" round the die.
    expect(specOf(I).partition?.sheets[0]).toMatchObject({
      dieWidthIn: (s?.sheetW ?? 0) - 1,
      dieLengthIn: (s?.sheetL ?? 0) - 1,
    });
    expect(s?.sheets).toBe(Math.ceil(1000 / (s?.up ?? 1)));
  });

  it("stock sheets take 5% extra; custom sheets take none", () => {
    const stock = corrugated({
      sheet: { ...base.sheet, mode: "stock", stockW: 48, stockL: 80 },
      cutting: SLOTTED,
    });
    const [s] = first(stock).orderSheets;
    expect(s?.oversPct).toBe(5);
    expect(s?.sheets).toBe(Math.ceil((s?.sheetsNet ?? 0) * 1.05));
    expect(first(corrugated({ cutting: SLOTTED })).orderSheets[0]?.oversPct).toBe(0);
  });

  it("prices the board on the whole sheets used, with the quote's waste on top", () => {
    const c = first(corrugated({ wastePct: 10, cutting: SLOTTED }));
    // 250 sheets of 40 × 54 = 3,750 sq ft, + 10% = 4,125 sq ft at $200/MSF = $825.
    expect(c.values.matPart).toBeCloseTo(825 / 1000, 9);
  });

  it("charges two dies and sets the die cutter up twice when the pieces are die cut separately", () => {
    const I = corrugated({
      dieCost: 400,
      cutting: cutting({ method: "diecut", together: false, die2Cost: 300 }),
    });
    expect(calc(I).oneTime.map((o) => [o.key, o.amount])).toEqual([
      ["die", 400],
      ["die2", 300],
    ]);
    const together = corrugated({
      dieCost: 400,
      cutting: cutting({ method: "diecut", together: true, die2Cost: 300 }),
    });
    expect(calc(together).oneTime.map((o) => o.key)).toEqual(["die"]);
    const route = specOf(I).route;
    expect(route.filter((r) => r.machineKey === "rotary").map((r) => r.label)).toEqual([
      "Rotary die cutter — long pieces 10 × 12, 2/partition, 24 out",
      "Rotary die cutter — short pieces 10 × 10, 3/partition, 28 out",
    ]);
  });

  it("follows the layout for the machines: slotted runs the slotter, die cut the die cutter", () => {
    const slotted = specOf(corrugated({ cutting: SLOTTED }));
    expect(slotted.route.some((r) => r.machineKey === "slotter")).toBe(true);
    expect(slotted.route.some((r) => r.machineKey === "rotary")).toBe(false);
    expect(slotted.dieCut).toBe(false);
  });
});

describe("partition cutting: one item, the pieces underneath", () => {
  it("pieces cut separately are the item's two blanks, each on its own sheet", () => {
    const spec = specOf(corrugated({ cutting: SIX_AND_EIGHT }));
    expect(spec.kit).toBeUndefined();
    expect(spec).toMatchObject({
      blankWidthIn: 10,
      blankLengthIn: 12,
      numberUp: 6,
      piecesPerUnit: 2,
    });
    expect(spec.orderedSheet).toEqual({ widthIn: 25, lengthIn: 31, custom: true });
    expect(spec.second).toEqual({
      blankWidthIn: 10,
      blankLengthIn: 10,
      numberUp: 8,
      orderedSheet: { widthIn: 21, lengthIn: 41, custom: true },
      piecesPerUnit: 3,
    });
    const p = spec.partition;
    expect(p?.pieces.map((x) => [x.key, x.perUnit, x.heightIn, x.lengthIn, x.slots])).toEqual([
      ["long", 2, 10, 12, 3],
      ["short", 3, 10, 10, 2],
    ]);
    // The item works out each piece's sheets from the number of partitions.
    expect(partitionSheetsFor(p!, 1000).map((s) => s.sheets)).toEqual([334, 375]);
  });

  it("pieces together are one sheet of whole partitions", () => {
    const spec = specOf(corrugated({ cutting: SLOTTED }));
    expect(spec.kit).toBeUndefined();
    expect(spec.second).toBeUndefined();
    expect(spec.piecesPerUnit).toBeUndefined();
    expect([spec.numberUp, spec.orderedSheet]).toEqual([
      4,
      { widthIn: 40, lengthIn: 54, custom: true },
    ]);
    expect(partitionSheetsFor(spec.partition!, 1000).map((s) => s.sheets)).toEqual([250]);
  });
});

describe("partition cutting: saved quotes", () => {
  it("a quote saved before card 121 keeps its prices until someone switches it", () => {
    const { cutting: _, ...saved } = corrugated({ slotter: true });
    const read = partitionEngine.normalize(saved, ctx);
    expect(read.cutting).toBeUndefined();
    expect(first(read).orderSheets[0]?.oversPct).toBe(0);
    const switched = partitionWithCutting(read, ctx);
    expect(switched.cutting).toMatchObject({ method: "slotted", together: true });
  });
});
