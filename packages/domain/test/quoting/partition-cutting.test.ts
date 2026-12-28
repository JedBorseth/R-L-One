import { describe, expect, it } from "vitest";
import { partitionSheetsFor } from "../../src/PartitionPieces.ts";
import type { BoardSpec } from "../../src/Quote.ts";
import type { BoardPricer, BoardResolution } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS } from "../../src/quoting/common.ts";
import {
  type PartitionCutting,
  type PartitionInputs,
  partitionEngine,
  partitionPieceDie,
  partitionWithCutting,
} from "../../src/quoting/types/partition.ts";
import type { QuotingContext } from "../../src/quoting/types.ts";

/**
 * Trello card 121 (Mike, December 2026): every partition is one item with one price, its long
 * and short pieces tracked underneath, quoted slotted or die cut, the pieces together or
 * separately, with board priced on the sheets actually used.
 */

// A made-up ZZ book at $200/MSF, no set-up; rates are the engine's made-up defaults.
const label = (s: BoardSpec) => `${s.flute ?? s.wall} flute ${s.grade}`;
const zz: BoardResolution = {
  bookCode: "ZZBOOK",
  supplier: "ZZ Board",
  currency: "CAD",
  adders: [],
  surchargePct: 0,
  warnings: [],
  ok: true,
  tier: null,
  basePerMSF: 200,
  perMSF: 200,
  perMSFCAD: 200,
  setupCharge: 0,
  label: "ZZ Board: $200/MSF",
  nextTier: null,
};
const fakeBoard: BoardPricer = {
  books: [],
  resolve: () => zz,
  compare: () => [zz],
  label,
  grades: () => [],
  flutes: () => [],
  upgrades: () => [],
};
const ctx: QuotingContext = {
  settings: {
    ...DEFAULT_SETTINGS,
    benefits: { cpp: 0, ei: 0, wcb: 0, holidays: 0, stat: 0, misc: 0 },
    oversPct: 0,
  },
  savedRates: () => undefined,
  board: fakeBoard,
  today: "2026-12-28",
};

const base = partitionEngine.defaults(ctx);
const cutting = (patch: Partial<PartitionCutting>): PartitionCutting => ({
  ...(base.cutting as PartitionCutting),
  ...patch,
});
/** The card's example: 1,000 of a 12 × 10 × 10, 12 cell (2 long + 3 short pieces each). */
const example = (patch: Partial<PartitionInputs>): PartitionInputs =>
  partitionEngine.normalize(
    {
      ...base,
      L: 12,
      W: 10,
      H: 10,
      cellType: "12 cell - 3 x 4",
      columns: { mode: "qty", values: [1000] },
      ...patch,
    },
    ctx,
  );
const corrugated = (patch: Partial<PartitionInputs>) =>
  example({
    material: "board",
    sheet: { ...base.sheet, mode: "custom", stockW: 48, stockL: 80 },
    ...patch,
  });
const first = (I: PartitionInputs) => {
  const c = partitionEngine.calc(I, ctx).columns[0];
  if (!c) throw new Error("no column");
  return c;
};
const sheetsOf = (I: PartitionInputs) =>
  first(I).orderSheets.map((s) => [s.label, s.sheetW, s.sheetL, s.up, s.sheets]);

describe("partition cutting: the card's example (no spoilage)", () => {
  it("slotted together: strips on a 40 × 54 custom sheet, 250 sheets", () => {
    const I = corrugated({ cutting: cutting({ method: "slotted", together: true }) });
    expect(sheetsOf(I)).toEqual([["Whole partitions", 40, 54, 4, 250]]);
  });

  it("die cut separately: two dies, 6 out and 8 out, 334 and 375 sheets", () => {
    const I = corrugated({
      cutting: cutting({
        method: "diecut",
        together: false,
        dies: { long: { out: 6, w: 0, l: 0 }, short: { out: 8, w: 0, l: 0 } },
      }),
    });
    const sheets = first(I).orderSheets;
    expect(sheets.map((s) => [s.label, s.up, s.sheets])).toEqual([
      ["Long pieces", 6, 334],
      ["Short pieces", 8, 375],
    ]);
    // Each sheet is its die and 0.5" all round: long 24 × 30 (2 × 3 of 12 × 10), short 20 × 40.
    expect(sheets.map((s) => [s.sheetW, s.sheetL])).toEqual([
      [25, 31],
      [21, 41],
    ]);
  });

  it('chipboard off a 42" roll: 250 cuts at 54", 1,125 linear ft', () => {
    // Mike's layout, 4 partitions a cut (2 long + 3 short end to end, 4 strips across the roll).
    const I = example({
      material: "chip",
      sheet: { ...base.sheet, mode: "stock", rollW: 42, sets: 4 },
      cutting: cutting({ method: "slotted", together: true }),
    });
    expect(sheetsOf(I)).toEqual([["Whole partitions", 42, 54, 4, 250]]);
    const spec = partitionEngine.toSpec(I, first(I), ctx);
    expect(spec.rolls?.map((r) => [r.rollW, r.sheets, r.sheetL, r.linFt])).toEqual([
      [42, 250, 54, 1125],
    ]);
    // Left to itself the layout finds less waste on the roll: 6 a cut on 42 × 80, 167 cuts.
    const auto = example({
      material: "chip",
      sheet: { ...base.sheet, mode: "stock", rollW: 42 },
      cutting: cutting({ method: "slotted", together: true }),
    });
    expect(sheetsOf(auto)).toEqual([["Whole partitions", 42, 80, 6, 167]]);
  });
});

describe("partition cutting: the rules", () => {
  it('die cut sheets are the die plus 0.5" each side: a 20 × 25 die runs on 21 × 26', () => {
    const lay = partitionPieceDie(10, 12.5, { out: 4, w: 20, l: 25 }, 0.5, {
      mode: "custom",
      w: 48,
      l: 80,
    });
    expect([lay.up, lay.die, lay.sheetW, lay.sheetL]).toEqual([4, { w: 20, l: 25 }, 21, 26]);
    // The trim can be changed on the quote.
    const none = partitionPieceDie(10, 12.5, { out: 4, w: 20, l: 25 }, 0, {
      mode: "custom",
      w: 48,
      l: 80,
    });
    expect([none.sheetW, none.sheetL]).toEqual([20, 25]);
  });

  it("die cut together: one die of whole partitions, trim round it", () => {
    const I = corrugated({ cutting: cutting({ method: "diecut", together: true }) });
    const [s] = first(I).orderSheets;
    // The strips inside 47 × 79, then 0.5" round the die.
    const g = partitionEngine.toSpec(I, first(I), ctx).partition?.sheets[0];
    expect(g?.dieWidthIn).toBe((s?.sheetW ?? 0) - 1);
    expect(g?.dieLengthIn).toBe((s?.sheetL ?? 0) - 1);
    expect(s?.sheets).toBe(Math.ceil(1000 / (s?.up ?? 1)));
  });

  it("stock sheets take 5% extra; custom sheets take none", () => {
    const stock = corrugated({
      sheet: { ...base.sheet, mode: "stock", stockW: 48, stockL: 80 },
      cutting: cutting({ method: "slotted", together: true }),
    });
    const [s] = first(stock).orderSheets;
    expect(s?.oversPct).toBe(5);
    expect(s?.sheets).toBe(Math.ceil((s?.sheetsNet ?? 0) * 1.05));
    const custom = corrugated({ cutting: cutting({ method: "slotted", together: true }) });
    expect(first(custom).orderSheets[0]?.oversPct).toBe(0);
  });

  it("prices the board on the whole sheets used, with the quote's waste on top", () => {
    const I = corrugated({
      wastePct: 10,
      cutting: cutting({ method: "slotted", together: true }),
    });
    const c = first(I);
    // 250 sheets of 40 × 54 = 3,750 sq ft, + 10% = 4,125 sq ft at $200/MSF = $825.
    expect(c.values.matPart).toBeCloseTo(825 / 1000, 9);
  });

  it("charges two dies and sets the die cutter up twice when the pieces are die cut separately", () => {
    const I = corrugated({
      dieCost: 400,
      cutting: cutting({ method: "diecut", together: false, die2Cost: 300 }),
    });
    const res = partitionEngine.calc(I, ctx);
    expect(res.oneTime.map((o) => [o.key, o.amount])).toEqual([
      ["die", 400],
      ["die2", 300],
    ]);
    const together = corrugated({
      dieCost: 400,
      cutting: cutting({ method: "diecut", together: true, die2Cost: 300 }),
    });
    expect(partitionEngine.calc(together, ctx).oneTime.map((o) => o.key)).toEqual(["die"]);
    const route = partitionEngine.toSpec(I, first(I), ctx).route;
    expect(route.filter((r) => r.machineKey === "rotary").map((r) => r.label)).toEqual([
      "Rotary die cutter — long pieces 10 × 12, 2/partition, 24 out",
      "Rotary die cutter — short pieces 10 × 10, 3/partition, 28 out",
    ]);
  });

  it("follows the layout for the machines: slotted runs the slotter, die cut the die cutter", () => {
    const slotted = partitionEngine.toSpec(
      corrugated({ cutting: cutting({ method: "slotted", together: true }) }),
      first(corrugated({ cutting: cutting({ method: "slotted", together: true }) })),
      ctx,
    );
    expect(slotted.route.some((r) => r.machineKey === "slotter")).toBe(true);
    expect(slotted.route.some((r) => r.machineKey === "rotary")).toBe(false);
    expect(slotted.dieCut).toBe(false);
  });
});

describe("partition cutting: one item, the pieces underneath", () => {
  it("pieces cut separately are the item's two blanks, each on its own sheet", () => {
    const I = corrugated({
      cutting: cutting({
        method: "diecut",
        together: false,
        dies: { long: { out: 6, w: 0, l: 0 }, short: { out: 8, w: 0, l: 0 } },
      }),
    });
    const spec = partitionEngine.toSpec(I, first(I), ctx);
    expect(spec.kit).toBeUndefined();
    expect([spec.blankWidthIn, spec.blankLengthIn, spec.numberUp, spec.piecesPerUnit]).toEqual([
      10, 12, 6, 2,
    ]);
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
    const I = corrugated({ cutting: cutting({ method: "slotted", together: true }) });
    const spec = partitionEngine.toSpec(I, first(I), ctx);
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
    expect(partitionEngine.calc(read, ctx).columns[0]?.orderSheets[0]?.oversPct).toBe(0);
    const switched = partitionWithCutting(read, ctx);
    expect([switched.cutting?.method, switched.cutting?.together]).toEqual(["slotted", true]);
  });
});
