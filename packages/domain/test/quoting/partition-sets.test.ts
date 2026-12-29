import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import type { BoardSpec } from "../../src/Quote.ts";
import type { BoardPricer, BoardResolution } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS } from "../../src/quoting/common.ts";
import {
  collapsedPartition,
  type PartitionInputs,
  partitionBundleQty,
  partitionEngine,
  partitionPallet,
  partitionPalletText,
  partitionRates,
  partitionSetsCustom,
  partitionSetsOnRoll,
  partitionSetsOnSheet,
  partitionStripsText,
  TRIM_TIE_PCT,
} from "../../src/quoting/types/partition.ts";
import type { QuotingContext } from "../../src/quoting/types.ts";

/**
 * Whole partitions on one sheet (Trello card 54) and partitions on a pallet (card 56), on the
 * cards' example: a 12 × 10 × 10, 12 cell partition (3 × 4 cells: 2 long pieces 10 × 12 and 3
 * short pieces 10 × 10). Every number is worked by hand.
 */

const CARD = { h: 10, longL: 12, longN: 2, shortL: 10, shortN: 3 };

describe("whole partitions on one sheet", () => {
  it("the card's 4 up: rows of 2 long + 3 short pieces on a custom sheet", () => {
    // A row is 2 × 12 + 3 × 10 = 54 long and 10 wide; four rows fit the 48 wide stock sheet.
    const lay = partitionSetsCustom(CARD, 48, 80);
    expect(lay).toMatchObject({ sets: 4, sheetW: 40, sheetL: 54, run: "length", strips: 4 });
    expect(lay.trimPct).toBe(0);
    expect(partitionStripsText(lay)).toBe("4 rows of 2 long + 3 short");
    // Staff's 48 × 54 is the same four rows of pieces 12 high.
    expect(partitionSetsCustom({ ...CARD, h: 12 }, 48, 80)).toMatchObject({
      sets: 4,
      sheetW: 48,
      sheetL: 54,
    });
  });

  it("on a 48 × 54 stock sheet: 4 up, the 8 in left over is trim", () => {
    const lay = partitionSetsOnSheet(CARD, 48, 54);
    expect([lay.sets, lay.sheetW, lay.sheetL]).toEqual([4, 48, 54]);
    // 4 × 540 sq in of pieces on 2,592.
    expect(lay.trimPct).toBeCloseTo((1 - 2160 / 2592) * 100, 9);
  });

  it("the most sets on a stock sheet, whichever way the strips run", () => {
    // 48 × 80: strips across the 48 width (8 of them, 48 long): 3 of 4 long, 5 of 4 short = 6
    // partitions (12 long, 20 short ≥ 18). Along the length only 4 strips fit: 5.
    const lay = partitionSetsOnSheet(CARD, 48, 80);
    expect([lay.sets, lay.run, lay.strips]).toEqual([6, "width", 8]);
  });

  it("takes the partitions a sheet typed by hand, and none when they don't fit", () => {
    expect(partitionSetsCustom(CARD, 48, 80, 2)).toMatchObject({
      sets: 2,
      sheetW: 20,
      sheetL: 54,
    });
    expect(partitionSetsOnSheet(CARD, 48, 54, 5).sets).toBe(0);
    expect(partitionSetsOnSheet(CARD, 8, 80).sets).toBe(0);
  });

  it("a size in millimetres lays out like the same size in inches", () => {
    // 710 × 385 × 508 mm, 12 cell: two long pieces end to end are 55.9054 in, on 55.906.
    const mm = 0.03937;
    const pieces = { h: 508 * mm, longL: 710 * mm, longN: 2, shortL: 385 * mm, shortN: 3 };
    expect(partitionSetsOnRoll(pieces, [36, 42, 48], 80)).toMatchObject({
      sets: 1,
      sheetW: 42,
      sheetL: 55.906,
    });
  });

  it("holds its pieces, and wastes no more than the size rounded up would", async () => {
    const size = (minimum: number, maximum: number) =>
      Schema.Int.check(Schema.isBetween({ minimum, maximum }));
    const sizes = Arbitrary.schema(
      Schema.Struct({
        L: size(150, 700),
        W: size(150, 700),
        H: size(100, 500),
        longN: size(1, 4),
        shortN: size(1, 4),
      }),
    );
    const up = (v: number) => Math.ceil(v * 1000 - 1e-6) / 1000;
    const result = await Effect.runPromise(
      Arbitrary.checkEffect(
        sizes,
        ({ L, W, H, longN, shortN }) => {
          const p = { h: H * 0.03937, longL: L * 0.03937, longN, shortL: W * 0.03937, shortN };
          const lay = partitionSetsOnRoll(p, [36, 42, 48], 80);
          const rounded = partitionSetsOnRoll(
            { ...p, h: up(p.h), longL: up(p.longL), shortL: up(p.shortL) },
            [36, 42, 48],
            80,
          );
          const [along, across] =
            lay.run === "length" ? [lay.sheetL, lay.sheetW] : [lay.sheetW, lay.sheetL];
          return (
            lay.strips * p.h <= across + 1e-9 &&
            lay.patterns.every((s) => s.long * p.longL + s.short * p.shortL <= along + 1e-9) &&
            // Layouts within a point of the least trim are equal; 0.1 is the rounding itself.
            (rounded.sets === 0 || lay.trimPct <= rounded.trimPct + TRIM_TIE_PCT + 0.1)
          );
        },
        { runs: 300, seed: "partition-sizes" },
      ),
    );
    expect(Arbitrary.formatCheckFailure(result)).toBeUndefined();
  });

  it("chipboard off the roll: the least trim across the roll widths, then the most up", () => {
    // 42 wide, strips across it: 6 rows of 1 long + 3 short (42) and 2 rows of 3 long (36)
    // carry 12 long and 18 short pieces, 6 partitions, on 42 × 80: trim 1 − 3,240 ÷ 3,360.
    const lay = partitionSetsOnRoll(CARD, [36, 42, 48], 80);
    expect(lay).toMatchObject({ sets: 6, sheetW: 42, sheetL: 80, rollW: 42, roll: true });
    expect(lay.trimPct).toBeCloseTo((1 - 3240 / 3360) * 100, 9);
  });
});

describe("partitions on a pallet", () => {
  it("an assembled partition collapses to H × the pieces' run, a board a piece thick", () => {
    // Long pieces start 10 ÷ 3 and 20 ÷ 3 along, short ones 3, 6 and 9: from 3 to
    // max(12 + 20/3, 10 + 9) = 19, 16 long. Five pieces of 1/16" chipboard.
    expect(
      collapsedPartition({
        L: 12,
        W: 10,
        H: 10,
        long: 2,
        short: 3,
        caliper: 0.0625,
        boardsPerPiece: 1,
      }),
    ).toEqual({ w: 10, l: 16, thickness: 0.3125 });
    // A 4 cell cross folds onto itself.
    expect(
      collapsedPartition({
        L: 10,
        W: 10,
        H: 5,
        long: 1,
        short: 1,
        caliper: 0.25,
        boardsPerPiece: 2,
      }),
    ).toEqual({ w: 5, l: 10, thickness: 1 });
  });

  it("bundles of 25 on a 40 × 48 pallet: bundles a layer, layers high, partitions a pallet", () => {
    const shipped = { w: 10, l: 16, thickness: 0.3125 };
    const rates = {
      pallet: { w: 40, l: 48 },
      overhang: 2,
      maxHeight: 48,
      trailer: { w: 98, l: 636 },
      palletsHigh: 1,
    };
    const p = partitionPallet(shipped, 25, rates);
    // A bundle is 25 × 5/16 = 7.8125 in: ⌊48 ÷ 7.8125⌋ = 6 layers. 10 × 16 bundles on 44 × 52
    // (2 in over each edge): 1 × 3 straight + 2 × 5 turned = 13 a layer.
    expect(p.bundleThickness).toBe(7.8125);
    expect(p.bundlesPerLayer).toBe(13);
    expect(p.facts.load.layers).toBe(6);
    expect(p.facts.perPallet).toBe(13 * 6 * 25);
    expect(p.facts.bundles).toBe(78);
    expect(partitionPalletText(p, 5000)).toBe(
      "40 × 48 pallet · 13 bundles of 25 a layer · 6 layers · 1,950 per pallet · 3 pallets",
    );
    // A typed quantity per pallet wins.
    const typed = partitionPallet(shipped, 25, rates, 1000);
    expect(typed.facts.perPallet).toBe(1000);
  });

  it("bundles are multiples of 5", () => {
    expect([12, 13, 2, 25, 0].map((n) => partitionBundleQty(n))).toEqual([10, 15, 5, 25, 5]);
  });
});

// ---------------------------------------------------------------------------------------
// The engine

const label = (s: BoardSpec) => `${s.flute ?? s.wall} flute ${s.grade}`;
const noBoard: BoardResolution = {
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
  resolve: () => noBoard,
  compare: () => [noBoard],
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
  today: "2026-12-18",
};
// Quoted before slotted or die cut layouts (Trello card 121): no `cutting`, priced as saved
// (partition-cutting.test.ts has card 121's rules).
const { cutting: _cutting, ...base } = partitionEngine.defaults(ctx);
const card = (patch: Partial<PartitionInputs> = {}): PartitionInputs =>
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

describe("partition engine: whole partitions and pallets", () => {
  it("new quotes lay whole partitions on one sheet; saved ones keep a sheet a piece", () => {
    expect(base.sheet).toMatchObject({ layout: "sets", sets: 0 });
    const saved = partitionEngine.normalize({ ...base, sheet: { mode: "stock" } }, ctx);
    expect(saved.sheet.layout).toBe("pieces");
    // So a saved quote prices as it did.
    const pieces = card({ sheet: { ...base.sheet, layout: "pieces" } });
    const res = partitionEngine.calc(pieces, ctx);
    expect(res.columns[0]?.orderSheets.map((o) => o.key)).toEqual(["long", "short"]);
  });

  it("orders one sheet: partitions ÷ partitions a sheet, and costs its area", () => {
    const res = partitionEngine.calc(card(), ctx);
    const col = res.columns[0];
    // Chipboard off the 42" roll, 6 up on 42 × 80 (see above): 1,000 ÷ 6 → 167 sheets.
    expect(col?.orderSheets).toEqual([
      expect.objectContaining({ key: "set", sheetW: 42, sheetL: 80, up: 6, sheetsNet: 167 }),
    ]);
    expect(col?.sqft).toBeCloseTo((1000 * ((42 * 80) / 6) * 1.1) / 144, 9);
    expect(res.summary.find((s) => s.label === "Layout — whole partitions")?.value).toBe(
      '6 up on 42 × 80 from a 42" roll · 6 rows of 1 long + 3 short, 2 rows of 3 long, rows across the Width · trim 3.6%',
    );
    expect(res.rows.find((r) => r.key === "os_set")?.label).toBe(
      "Sheets to order — Whole partitions 42 × 80 · 6 up",
    );
  });

  it("works out the pallet, its rows and what converting keeps", () => {
    const I = card();
    const res = partitionEngine.calc(I, ctx);
    // Chipboard 1/16": the pallet above in Quoting rates' bundles of 15 (4.6875 in: 10 layers),
    // still 1,950 a pallet.
    expect(res.pallet).toMatchObject({ perPallet: 1950, bundleQty: 15, bundles: 130 });
    expect(res.columns[0]?.values.pallets).toBe(1);
    expect(res.summary.find((s) => s.label === "Pallet")?.value).toBe(
      "40 × 48 pallet · 13 bundles of 15 a layer · 10 layers · 1,950 per pallet",
    );
    const spec = partitionEngine.toSpec(I, res.columns[0]!, ctx);
    // One item cut from the one sheet, not a kit of pieces.
    expect(spec.kit).toBeUndefined();
    expect(spec.numberUp).toBe(6);
    expect([spec.palletQty, spec.bundleQty]).toEqual([1950, 15]);
    // A step counted in pieces runs at partitions an hour: the guillotine's pieces ÷ 5.
    const R = partitionRates(ctx);
    const guillotine = spec.route.find((r) => r.machineKey === "guillotine");
    expect(guillotine?.runPerHour).toBe(Math.round(R.machines.guillotine.pcsHr / 5));
  });

  it("bundles of 10 typed on the quote, and none worked out for a knocked-down partition", () => {
    const ten = partitionEngine.calc(card({ pallet: { ...base.pallet, bundleQty: 12 } }), ctx);
    expect(ten.pallet?.bundleQty).toBe(10);
    const kd = partitionEngine.calc(card({ assembly: false }), ctx);
    expect(kd.pallet).toBeUndefined();
    const typed = partitionEngine.calc(
      card({ assembly: false, pallet: { ...base.pallet, perPallet: 2000 } }),
      ctx,
    );
    expect(typed.pallet?.perPallet).toBe(2000);
  });

  it("warns when typed partitions a sheet don't fit", () => {
    const res = partitionEngine.calc(
      card({
        material: "board",
        sheet: { ...base.sheet, mode: "stock", stockW: 48, stockL: 54, sets: 5 },
      }),
      ctx,
    );
    expect(res.warnings.some((w) => w.startsWith("5 whole partitions don’t fit"))).toBe(true);
  });
});

describe("partition engine: buying the board", () => {
  // A made-up book: $100/MSF, $115 for a sheet under 24" wide.
  const resolve = (s: BoardSpec): BoardResolution => {
    const perMSF = (s.sheetW ?? 99) < 24 ? 115 : 100;
    return { ...noBoard, basePerMSF: 100, perMSF, perMSFCAD: perMSF };
  };
  const sized: QuotingContext = { ...ctx, board: { ...fakeBoard, resolve } };
  const perMsf = (patch: Partial<PartitionInputs>) =>
    partitionEngine.calc(
      card({ material: "board", cellType: "4 cell", wastePct: 0, L: 24, W: 20, H: 20, ...patch }),
      sized,
    ).columns[0]!;

  it("prices the sheet laid out, so a small one pays the supplier's small-sheet price", () => {
    const sheet = { ...base.sheet, mode: "custom" as const, layout: "sets" as const };
    // One a sheet: 20 × (24 + 20), the same price as costed from the ordered sheets.
    const one = perMsf({ sheet: { ...sheet, sets: 1 } });
    expect(one.orderSheets[0]).toMatchObject({ sheetW: 20, sheetL: 44, sheets: 1000 });
    expect(one.values.msfPrice).toBe(115);
    const ordered = perMsf({ sheet: { ...sheet, sets: 1 }, costFromSheets: true });
    expect(one.costPerPc).toBeCloseTo(ordered.costPerPc, 9);
    // Two a sheet is 40 × 44.
    expect(perMsf({ sheet: { ...sheet, sets: 2 } }).values.msfPrice).toBe(100);
  });

  it("prices each piece's own sheet, averaged over the board they take", () => {
    // Long pieces 2 up on 24 × 40 (480 sq in each) at $100, short ones 4 up on 20 × 40 (200) at $115.
    const c = perMsf({
      W: 10,
      sheet: { ...base.sheet, mode: "custom", layout: "pieces", stockW: 24, stockL: 40 },
    });
    expect(c.orderSheets.map((s) => [s.sheetW, s.sheetL, s.up])).toEqual([
      [24, 40, 2],
      [20, 40, 4],
    ]);
    expect(c.values.msfPrice).toBeCloseTo((480 * 100 + 200 * 115) / 680, 9);
    expect(c.values.matPart).toBeCloseTo((480 * 100 + 200 * 115) / 144000, 9);
  });

  it("buys chipboard by the roll's full width, whatever the sheet is trimmed to", () => {
    const roll = (sheetW: number) => {
      const I = card({
        orderSheets: [{ key: "set", auto: false, sheetW, sheetL: 60, up: 4, oversPct: null }],
      });
      const [r] = partitionEngine.toSpec(I, partitionEngine.calc(I, ctx).columns[0]!, ctx).rolls!;
      return [r!.rollW, r!.sheets, r!.linFt, r!.msf];
    };
    // 250 sheets × 60 in are 1,250 ft of the 42" roll: 4.375 MSF.
    expect(roll(42)).toEqual([42, 250, 1250, 4.375]);
    expect(roll(39)).toEqual([42, 250, 1250, 4.375]);
    // Wider than the roll laid out: the narrowest roll that takes it.
    expect(roll(45)).toEqual([48, 250, 1250, 5]);
  });

  it("converts a partition to one item, its pieces counted underneath, never a kit (card 121)", () => {
    const item = (long: number, layout: "sets" | "pieces") => {
      const I = card({
        cellType: "custom",
        custom: { long, short: 0, manual: 0 },
        sheet: { ...base.sheet, layout },
      });
      const spec = partitionEngine.toSpec(I, partitionEngine.calc(I, ctx).columns[0]!, ctx);
      return [spec.kit, spec.piecesPerUnit, spec.partition?.pieces.map((p) => [p.key, p.perUnit])];
    };
    expect(item(3, "pieces")).toEqual([undefined, 3, [["long", 3]]]);
    expect(item(1, "pieces")).toEqual([undefined, 1, [["long", 1]]]);
    expect(item(3, "sets")).toEqual([undefined, undefined, [["long", 3]]]);
  });
});
