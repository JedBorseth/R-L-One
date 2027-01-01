import { describe, expect, it } from "vitest";
import type { BoardSpec } from "../../src/Quote.ts";
import type { BoardPricer, BoardResolution, BoardTier } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS } from "../../src/quoting/common.ts";
import {
  defaultCutting,
  defaultPartitionRates,
  type PartitionInputs,
  partitionEngine,
  partitionSheetLayout,
  partitionWithMetric,
} from "../../src/quoting/types/partition.ts";
import type { QuotingContext } from "../../src/quoting/types.ts";

// A made-up ZZ price book: 32 ECT single wall, $200 / $180 / $160 per MSF at 0 / 5 / 20 MSF,
// with a $25 set-up under 5 MSF. Nothing else can be priced.
const TIERS: ReadonlyArray<BoardTier> = [
  { key: "t1", label: "0–5 MSF", minMsf: 0 },
  { key: "t2", label: "5–20 MSF", minMsf: 5 },
  { key: "t3", label: "20+ MSF", minMsf: 20 },
];
const ZZ_PRICES = [200, 180, 160];
const label = (s: BoardSpec) => `${s.flute ?? s.wall} flute ${s.grade}`;
const resolve = (spec: BoardSpec, msf: number): BoardResolution => {
  const base = {
    bookCode: "ZZBOOK",
    supplier: "ZZ Board",
    currency: "CAD" as const,
    adders: [],
    surchargePct: 0,
    warnings: [],
  };
  if (spec.grade !== "ECT32") {
    return {
      ...base,
      ok: false,
      tier: null,
      basePerMSF: 0,
      perMSF: 0,
      perMSFCAD: 0,
      setupCharge: 0,
      label: label(spec),
      reason: "ZZ Board does not make it",
      nextTier: null,
    };
  }
  const i = TIERS.reduce((a, t, j) => (msf >= t.minMsf ? j : a), 0);
  const price = ZZ_PRICES[i] ?? 0;
  const next = TIERS[i + 1];
  return {
    ...base,
    ok: true,
    tier: TIERS[i] ?? null,
    basePerMSF: price,
    perMSF: price,
    perMSFCAD: price,
    setupCharge: msf < 5 ? 25 : 0,
    label: `ZZ Board: $${price}/MSF`,
    nextTier: next ? { ...next, perMSFCAD: ZZ_PRICES[i + 1] ?? 0 } : null,
  };
};
const fakeBoard: BoardPricer = {
  books: [],
  resolve,
  compare: (spec, msf) => [resolve(spec, msf)],
  label,
  grades: () => [],
  flutes: () => [],
  upgrades: () => [],
};

// Made-up rates with no benefits on wages, so every number below can be worked by hand.
const RATES = {
  machines: {
    sheeter: { wages: 60, machine: 0, setupHrs: 0.25, setupRate: null, pcsHr: 600 },
    guillotine: { wages: 40, machine: 0, setupHrs: 0.5, setupRate: 60, pcsHr: 4000 },
    slotter: {
      wages: 40,
      machine: 0,
      setupHrs: 0.5,
      setupRate: null,
      pcsHr: 2000,
      machineCode: "ZZSLOT",
    },
    rotary: { wages: 120, setupHrs: 0.5, pcsHr: 1200, pcsHrDW: 1200 },
    flatbed: { wages: 60, setupHrs: 0.5, pcsHr: 600, pcsHrDW: 300 },
  },
  productionCharge: 40,
  stripPerPc: 0.05,
  gpPct: 40,
  chip: { label: "ZZ 40pt chip", prices: [100, 90, 80, 75, 70] },
  chipRoll: { lbPerMSF: 120, perTon: 900 },
};
const ctxWith = (rates: unknown = RATES, boxes?: unknown): QuotingContext => ({
  settings: {
    ...DEFAULT_SETTINGS,
    benefits: { cpp: 0, ei: 0, wcb: 0, holidays: 0, stat: 0, misc: 0 },
    oversPct: 3,
    nearBreakPct: 15,
    usdSell: 1.25,
  },
  savedRates: (key) => (key === "partition" ? rates : key === "boxes" ? boxes : undefined),
  board: fakeBoard,
  today: "2026-12-12",
});
const ctx = ctxWith();
// These tests are rl-erp's layouts, each piece on its own sheet: what a quote saved before
// whole partitions on one sheet keeps (partition-sets.test.ts has the new layout).
const defaults = partitionEngine.defaults(ctx);
// Quoted before slotted or die cut layouts (Trello card 121): no `cutting`, priced as saved.
const { cutting: _cutting, ...saved } = defaults;
const base: PartitionInputs = { ...saved, sheet: { ...saved.sheet, layout: "pieces" } };
const inputs = (patch: Partial<PartitionInputs> = {}): PartitionInputs =>
  partitionEngine.normalize({ ...base, ...patch }, ctx);
const corrugated = (patch: Partial<PartitionInputs> = {}) =>
  inputs({ material: "board", slotter: true, sheeter: false, ...patch });
const col = (I: PartitionInputs, i = 0) => {
  const c = partitionEngine.calc(I, ctx).columns[i];
  if (!c) throw new Error("no column");
  return c;
};

// 12 cell (2 long + 3 short pieces) in a 12 1/8 × 8 7/8 box, 13 1/8 high.
// Long piece 13.125 × 12.125: 3 across a 42" roll, 6 down (72.75") = 18 up.
// Short piece 13.125 × 8.875: 4 across a 36" roll, 6 down (78.75") = 24 up.
const SQFT = (((2 * 42 * 72.75) / 18 + (3 * 36 * 78.75) / 24) * 1.1) / 144;
const SHEETS_PER = 2 / 18 + 3 / 24;

describe("partition layouts", () => {
  it("lays corrugated on a stock sheet in the better orientation, or a no-trim custom sheet", () => {
    const stock = partitionSheetLayout(13.125, 8.875, 48, 80, "stock");
    // 3 × 9 = 27 one way, 5 × 6 = 30 the other.
    expect([stock.up, stock.cols, stock.rows]).toEqual([30, 5, 6]);
    expect(stock.custom).toEqual({ sheetW: 44.375, sheetL: 78.75 });
    const custom = partitionSheetLayout(13.125, 8.875, 48, 80, "custom");
    expect([custom.sheetW, custom.sheetL, custom.trimPct]).toEqual([44.375, 78.75, 0]);
  });
});

describe("partition engine", () => {
  it("prices a chipboard column by hand", () => {
    const c = col(inputs());
    // 1,000 × 5.3 sq ft = 5,300 sq ft → the 5,000 bracket, $90/MSF.
    const material = (90 * SQFT) / 1000;
    const production = 40 / 1000;
    const sheeter = (60 / 600) * SHEETS_PER;
    const guillotine = (40 / 4000) * 5;
    const rotary = (120 / 1200) * SHEETS_PER; // chipboard is always die cut
    const assembly = 0.1; // 12 cell placeholder
    const setup = (0.5 * 60 + 0.25 * 60 + 0.5 * 120) / 1000;
    const cost = material + production + sheeter + guillotine + rotary + assembly + setup;
    expect(c.values.msfPrice).toBe(90);
    expect(c.values.matPart).toBeCloseTo(material, 12);
    expect(c.values.diecutPc).toBeCloseTo(rotary, 12);
    expect(c.values.setupPart).toBeCloseTo(0.105, 12);
    expect(c.costPerPc).toBeCloseTo(cost, 12);
    expect(c.pricePerPc).toBeCloseTo(cost / 0.6, 12);
    expect(c.total).toBeCloseTo((cost / 0.6) * 1000, 9);
    expect(c.values.usdSell).toBeCloseTo(cost / 0.6 / 1.25, 12);
    expect(c.values.labourOnly).toBeCloseTo(cost / 0.6 - material, 12);
    expect(c.marginPct).toBeCloseTo(40, 9);
    expect(c.sqft).toBeCloseTo(1000 * SQFT, 9);
    // Labour: set-ups + 236.1 sheets ÷ 600 + 5,000 pieces ÷ 4,000 + 236.1 sheets ÷ 1,200 + assembly $100 ÷ $30/hr.
    expect(c.labourHrs).toBeCloseTo(
      0.25 +
        0.5 +
        0.5 +
        (1000 * SHEETS_PER) / 600 +
        5000 / 4000 +
        (1000 * SHEETS_PER) / 1200 +
        100 / 30,
      9,
    );
  });

  it("orders sheets from the layout, with overs", () => {
    const c = col(inputs());
    const [long, short] = c.orderSheets;
    // Long: 1,000 × 2 ÷ 18 = 111.1 → 112 + 3% = 116. Short: 1,000 × 3 ÷ 24 = 125 + 3% = 129.
    expect(long).toMatchObject({ sheetW: 42, sheetL: 72.75, up: 18, sheetsNet: 112, sheets: 116 });
    expect(short).toMatchObject({ sheetW: 36, sheetL: 78.75, up: 24, sheetsNet: 125, sheets: 129 });
    expect(c.values.os_long).toBe(116);
    const res = partitionEngine.calc(inputs(), ctx);
    expect(res.rows.find((r) => r.key === "os_long")?.label).toBe(
      "Sheets to order — Long pieces 42 × 72.75 · 18 up",
    );
    expect(res.summary.find((s) => s.label === "Sq ft per partition")?.value).toBe(SQFT.toFixed(4));
  });

  it("prints no overs when they are 0 (RL's default), and a per-line overs when one is set", () => {
    const ctx0: QuotingContext = { ...ctx, settings: { ...ctx.settings, oversPct: 0 } };
    const res = partitionEngine.calc(partitionEngine.normalize({ ...base }, ctx0), ctx0);
    const [long] = res.columns[0]!.orderSheets;
    expect(long).toMatchObject({ sheetsNet: 112, sheets: 112, oversPct: 0 });
    expect(res.summary.find((s) => s.label === "Order — Long pieces")?.value).toBe(
      "42 × 72.75 · 18 up · 2 per partition",
    );
    expect(JSON.stringify(res)).not.toContain("overs)");
    // Someone types 5% on the long pieces: it shows again.
    const typed = partitionEngine.normalize(
      {
        ...base,
        orderSheets: [{ key: "long", auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: 5 }],
      },
      ctx0,
    );
    const res5 = partitionEngine.calc(typed, ctx0);
    expect(res5.columns[0]!.orderSheets[0]).toMatchObject({ sheetsNet: 112, sheets: 118 });
    expect(res5.summary.find((s) => s.label === "Order — Long pieces")?.value).toContain(
      "· +5% overs",
    );
    // With the cutting asked, the box is called Spoilage, and so is what it gives.
    const cut = partitionEngine.calc(
      {
        ...typed,
        cutting: { ...defaultCutting("diecut", defaultPartitionRates()), together: false },
      },
      ctx0,
    );
    expect(cut.summary.find((s) => s.label === "Order — Long pieces")?.value).toContain(
      "· +5% spoilage",
    );
  });

  it("shows the cell size: 40pt = 1/16, corrugated from the flute calipers", () => {
    const cell = (I: PartitionInputs, c = ctx) =>
      partitionEngine.calc(I, c).summary.find((s) => s.label === "Cell size (about)")?.value;
    // (12.125 − 3 × 1/16) ÷ 4 and (8.875 − 2 × 1/16) ÷ 3.
    expect(cell(inputs())).toBe("2.9844 × 2.9167 in");
    // C flute 0.15625.
    expect(cell(corrugated())).toBe("2.9141 × 2.8542 in");
    // The boxes' allowance table wins when it has been saved.
    const boxes = { allow: { C: { cal: 0.2 } } };
    expect(cell(corrugated(), ctxWith(RATES, boxes))).toBe("2.8813 × 2.825 in");
  });

  it("sets the slotter up twice unless the partition is square with the same slots", () => {
    const slot = (I: PartitionInputs) =>
      Number(col(I).values.setupPart) - Number(col({ ...I, slotter: false }).values.setupPart);
    // Slotter set-up: 0.5 hr × $40 = $20, ÷ 1,000.
    expect(slot(corrugated())).toBeCloseTo((2 * 20) / 1000, 12);
    expect(slot(corrugated({ cellType: "16 cell", L: 10, W: 10 }))).toBeCloseTo(20 / 1000, 12);
    expect(slot(corrugated({ cellType: "16 cell", L: 10, W: 9 }))).toBeCloseTo(40 / 1000, 12);
    const sq = partitionEngine.calc(corrugated(), ctx).summary;
    expect(sq.find((s) => s.label === "Slotter set-ups")?.value).toMatch(/^2 /);
  });

  it("prices corrugated from the price book at the column's MSF, with the supplier set-up", () => {
    const I = corrugated({ columns: { mode: "qty", values: [500, 5000] } });
    const res = partitionEngine.calc(I, ctx);
    const [small, big] = res.columns;
    // 500 partitions ≈ 2.9 MSF → $200 and the $25 set-up; 5,000 ≈ 29 MSF → $160.
    expect(small?.values.msfPrice).toBe(200);
    expect(small?.values.boardSetupPart).toBeCloseTo(25 / 500, 12);
    expect(big?.values.msfPrice).toBe(160);
    expect(res.rows.some((r) => r.key === "boardSetupPart")).toBe(true);
    expect(res.warnings).toEqual([]);
  });

  it("warns when the board cannot be priced and uses the manual $/MSF", () => {
    const bad = corrugated({ board: { ...base.board, grade: "ECT99" } });
    const res = partitionEngine.calc(bad, ctx);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain("ZZ Board does not make it");
    expect(res.columns[0]?.values.msfPrice).toBe(0);
    expect(res.columns.every((c) => c.unpriced === "ZZ Board does not make it")).toBe(true);
    const manual = partitionEngine.calc({ ...bad, msfOverride: 150 }, ctx);
    expect(manual.warnings).toEqual([]);
    expect(manual.columns.every((c) => c.unpriced === undefined)).toBe(true);
    expect(manual.columns[0]?.values.msfPrice).toBe(150);
  });

  it("offers custom sheets for corrugated where they are cheaper", () => {
    const res = partitionEngine.calc(corrugated(), ctx);
    expect(res.alternatives).toHaveLength(1);
    const alt = res.alternatives[0];
    expect(alt?.label).toBe("Custom sheets (39.375 × 72.75, 44.375 × 78.75)");
    expect(alt?.patch).toEqual({ sheet: { ...base.sheet, mode: "custom" } });
    const custom = partitionEngine.calc(
      corrugated({ sheet: { ...base.sheet, mode: "custom" } }),
      ctx,
    );
    expect(alt?.pricePerPc.q1000).toBeCloseTo(custom.columns[0]?.pricePerPc ?? 0, 12);
    expect(custom.columns[0]?.pricePerPc).toBeLessThan(res.columns[0]?.pricePerPc ?? 0);
    // Chipboard has no stock / custom choice.
    expect(partitionEngine.calc(inputs(), ctx).alternatives).toEqual([]);
  });

  it("offers the quantity that reaches the next material break", () => {
    // 1,800 × 5.3 = 9,541 sq ft, within 15% of the 10,000 sq ft chipboard break.
    const res = partitionEngine.calc(inputs({ columns: { mode: "qty", values: [1800] } }), ctx);
    expect(res.nearBreaks).toHaveLength(1);
    const nb = res.nearBreaks[0];
    expect(nb?.qty).toBe(Math.ceil(10000 / SQFT - 1e-9));
    expect(nb?.qty).toBe(1887);
    expect(nb?.pricePerPc).toBeLessThan(res.columns[0]?.pricePerPc ?? 0);
    // Corrugated uses the book's next tier (5 MSF here).
    const board = partitionEngine.calc(
      corrugated({ columns: { mode: "qty", values: [800] } }),
      ctx,
    );
    expect(board.nearBreaks).toHaveLength(1);
    expect(board.nearBreaks[0]?.note).toContain("ZZ Board 5–20 MSF break");
  });

  it("charges the die cutter, stripping and a one-time die", () => {
    const I = inputs({ dcMachine: "flatbed", strip: true, stripDiff: 2, dieCost: 400 });
    const res = partitionEngine.calc(I, ctx);
    const c = res.columns[0];
    expect(c?.values.diecutPc).toBeCloseTo((60 / 600) * SHEETS_PER, 12);
    expect(c?.values.stripPc).toBeCloseTo(0.05 * 2 * 5, 12);
    expect(res.oneTime).toEqual([{ key: "die", label: "Cutting die", amount: 400, kind: "die" }]);
    // Double wall runs the flatbed at its DW speed.
    const dw = corrugated({
      diecut: true,
      dcMachine: "flatbed",
      board: { ...base.board, wall: "DW", flute: "BC" },
    });
    const dwRes = partitionEngine.calc(dw, ctx);
    const per =
      (dwRes.columns[0]?.orderSheets ?? []).reduce((a, s) => a + s.piecesPerUnit / s.up, 0) || 0;
    expect(dwRes.columns[0]?.values.diecutPc).toBeCloseTo((60 / 300) * per, 12);
  });

  it("ships knocked down when assembly is unticked", () => {
    const I = inputs({ assembly: false });
    expect(partitionEngine.describe(I, ctx).lines).toContain("Shipped knocked down (unassembled)");
    const res = partitionEngine.calc(I, ctx);
    expect(res.summary.find((s) => s.label === "Assembly")?.value).toBe(
      "shipped knocked down (unassembled)",
    );
    expect(res.rows.some((r) => r.key === "assemblyPc")).toBe(false);
  });

  it("prices sq ft brackets with a small-run column", () => {
    const I = inputs({
      columns: { mode: "sqft", values: [5000, 25000], small: { show: true, qty: 3000 } },
    });
    const res = partitionEngine.calc(I, ctx);
    expect(res.columns.map((c) => c.qty)).toEqual([
      3000,
      Math.ceil(5000 / SQFT - 1e-9),
      Math.ceil(25000 / SQFT - 1e-9),
    ]);
    // The small column is the "<5,000" bracket, $100/MSF; 25,000 sq ft is $75.
    expect(res.columns.map((c) => c.values.msfPrice)).toEqual([100, 90, 75]);
  });

  it("carries the sizes over when Metric is ticked or unticked", () => {
    const R = defaultPartitionRates();
    const inch = inputs({ L: 14.1875, W: 10.625, H: 13.125 });
    const mm = partitionWithMetric(inch, true, R);
    expect([mm.mmL, mm.mmW, mm.mmH]).toEqual([360.4, 269.9, 333.4]);
    expect(partitionWithMetric(mm, false, R)).toMatchObject({ L: 14.1875, W: 10.625, H: 13.125 });
    // Typed in millimetres, between sixteenths: there and back is still what was typed.
    const typed = partitionWithMetric({ ...mm, mmL: 361, mmW: 270, mmH: 333 }, false, R);
    expect(typed.L).toBe(14.2126);
    expect(partitionWithMetric(typed, true, R)).toMatchObject({ mmL: 361, mmW: 270, mmH: 333 });
  });

  it("converts mm and reads a pad as one piece", () => {
    const metric = partitionEngine.calc(inputs({ metric: true }), ctx);
    expect(metric.summary.find((s) => s.label === "Size (L × W × H)")?.value).toMatch(
      /^27\.9527 × 15\.1575 × 20 in/,
    );
    const pad = partitionEngine.calc(inputs({ cellType: "PAD" }), ctx);
    expect(pad.columns[0]?.orderSheets.map((s) => s.key)).toEqual(["pad"]);
    expect(pad.rows.find((r) => r.key === "os_pad")).toBeDefined();
  });

  it("turns a won quote into a route with one slotter operation per piece size", () => {
    const I = corrugated();
    const c = col(I);
    const spec = partitionEngine.toSpec(I, c, ctx);
    expect(spec.route.map((r) => r.label)).toEqual([
      "Guillotine — 5 pieces/partition",
      "Slotter — long pieces 13.125 × 12.125, 2/partition",
      "Slotter — short pieces 13.125 × 8.875, 3/partition",
      "Manual assembly (12 cell - 3 x 4)",
    ]);
    // One item, so every step runs at partitions an hour: 2,000 long pieces ÷ 2 a partition.
    expect(spec.route[1]).toMatchObject({
      machineKey: "slotter",
      setupMinutes: 30,
      runPerHour: 1000,
      basis: "pieces",
      machineCode: "ZZSLOT",
    });
    expect(spec.sheets).toBe(c.orderSheets);
    expect(spec.board?.grade).toBe("ECT32");
    expect(spec.style).toBe("Partition 4 × 3");
    expect(spec.jobNotes).toContain(
      "Cut long pieces 13.125 × 12.125: 18 up (3 × 6) from 48 × 80 stock sheet, trim 25.4%",
    );
    const chip = partitionEngine.toSpec(inputs(), col(inputs()), ctx);
    expect(chip.dieCut).toBe(true);
    expect(chip.jobNotes).toContain(
      'Cut long pieces 13.125 × 12.125: 18 up (3 × 6) from 42 × 72.75 sheeted from a 42" roll, trim 6.3%',
    );
  });

  it("orders a won chipboard partition's sheets as rolls by weight (round 22)", () => {
    const I = inputs();
    const spec = partitionEngine.toSpec(I, col(I), ctx);
    // 1,000 partitions. Long: 2,000 ÷ 18 up = 112 sheets + 3% = 116, 42 × 72.75 off a 42" roll:
    // 703.25 lin ft, 2.461375 MSF, × 120 lb = 295.365 lb, ÷ 2,000 = 0.148 tons.
    // Short: 3,000 ÷ 24 up = 125 + 3% = 129, 36 × 78.75: 846.56 lin ft, 2.53969 MSF,
    // 304.76 lb, 0.152 tons. $/ton from the rates (tonLbs keeps its 2,000 default).
    expect(spec.rolls).toEqual([
      {
        key: "long",
        label: "Long pieces",
        grade: "ZZ 40pt chip",
        rollW: 42,
        sheetL: 72.75,
        sheets: 116,
        linFt: 703,
        msf: 2.461,
        lbPerMsf: 120,
        lbs: 295,
        tons: 0.148,
        perTon: 900,
      },
      {
        key: "short",
        label: "Short pieces",
        grade: "ZZ 40pt chip",
        rollW: 36,
        sheetL: 78.75,
        sheets: 129,
        linFt: 847,
        msf: 2.54,
        lbPerMsf: 120,
        lbs: 305,
        tons: 0.152,
        perTon: 900,
      },
    ]);
    expect(spec.jobNotes).toContain(
      'Sheet long pieces off a ZZ 40pt chip roll 42" wide: 116 sheets × 72.75 in (703 lin ft, 2.461 MSF, about 295 lb). Order by weight: 0.148 tons at $900.00/ton',
    );
    // the roll lines replace the sheet orders; corrugated keeps its sheets and has no rolls
    expect(spec.jobNotes.some((n) => n.startsWith("Order "))).toBe(false);
    const board = corrugated();
    const boardSpec = partitionEngine.toSpec(board, col(board), ctx);
    expect(boardSpec.rolls).toBeUndefined();
    expect(boardSpec.jobNotes.some((n) => n.startsWith("Order Long pieces: Sheet 48 × 80"))).toBe(
      true,
    );
  });

  it("reads anything as inputs", () => {
    expect(partitionEngine.normalize(null, ctx)).toEqual(defaults);
    const odd = partitionEngine.normalize({ L: "14", material: "wood", orderSheets: [{}] }, ctx);
    expect(odd.L).toBe(14);
    expect(odd.material).toBe("chip");
    expect(odd.orderSheets).toEqual([
      { key: "", auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: null },
    ]);
  });
});

describe("a partition quoted in millimetres", () => {
  const I = inputs({ metric: true, mmL: 400, mmW: 300.5, mmH: 250, assembly: false });

  it("goes to the customer in the millimetres they gave, with the inches beside", () => {
    const d = partitionEngine.describe(I, ctx);
    expect(d.title).toContain("400 × 300.5 × 250 mm");
    expect(d.lines[0]).toContain("400 × 300.5 × 250 mm (15.75 × 11.83 × 9.84 in)");
    // In inches it reads as it was typed.
    expect(partitionEngine.describe(inputs({ L: 12.125, W: 9, H: 8 }), ctx).lines[0]).toContain(
      "12.125 × 9 × 8 in",
    );
  });

  it("tells the floor them too, and that it ships flat", () => {
    const col = partitionEngine.calc(I, ctx).columns[0]!;
    expect(partitionEngine.toSpec(I, col, ctx).floorNotes).toEqual([
      "Size as the customer gave it: 400 × 300.5 × 250 mm",
      "Ship knocked down (not assembled)",
    ]);
  });
});
