import { describe, expect, it } from "vitest";
import type { BoardSpec } from "../../src/Quote.ts";
import type { BoardTier } from "../../src/quoting/board.ts";
import {
  defaultCutting,
  defaultPartitionRates,
  type PartitionInputs,
  partitionEngine,
  partitionSheetLayout,
  partitionWithMetric,
} from "../../src/quoting/types/partition.ts";
import {
  boardAnswer,
  contextOn,
  NO_BENEFITS,
  near,
  pricerOf,
  qty,
  quoting,
  summaryLine,
} from "./support.ts";

// A made-up ZZ price book: 32 ECT single wall, $200 / $180 / $160 per MSF at 0 / 5 / 20 MSF,
// with a $25 set-up under 5 MSF. Nothing else can be priced.
const TIERS: ReadonlyArray<BoardTier> = [
  { key: "t1", label: "0–5 MSF", minMsf: 0 },
  { key: "t2", label: "5–20 MSF", minMsf: 5 },
  { key: "t3", label: "20+ MSF", minMsf: 20 },
];
const ZZ_PRICES = [200, 180, 160];
const label = (s: BoardSpec) => `${s.flute ?? s.wall} flute ${s.grade}`;
const zzBoard = pricerOf((spec, msf) => {
  if (spec.grade !== "ECT32")
    return boardAnswer(0, { ok: false, label: label(spec), reason: "ZZ Board does not make it" });
  const i = TIERS.reduce((a, t, j) => (msf >= t.minMsf ? j : a), 0);
  const next = TIERS[i + 1];
  return boardAnswer(ZZ_PRICES[i] ?? 0, {
    tier: TIERS[i] ?? null,
    setupCharge: msf < 5 ? 25 : 0,
    nextTier: next ? { ...next, perMSFCAD: ZZ_PRICES[i + 1] ?? 0 } : null,
  });
}, label);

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
const ctxWith = (boxes?: unknown, oversPct = 3) =>
  contextOn(
    zzBoard,
    { partition: RATES, boxes },
    { benefits: NO_BENEFITS, oversPct, nearBreakPct: 15, usdSell: 1.25 },
  );
const ctx = ctxWith();
// These tests are rl-erp's layouts, each piece on its own sheet: what a quote saved before
// whole partitions on one sheet keeps (partition-sets.test.ts has the new layout).
const defaults = partitionEngine.defaults(ctx);
// Quoted before slotted or die cut layouts (Trello card 121): no `cutting`, priced as saved.
const base = {
  ...defaults,
  cutting: undefined,
  sheet: { ...defaults.sheet, layout: "pieces" as const },
};
const {
  inputs,
  calc,
  column: col,
  price,
  spec,
  describe: described,
} = quoting(partitionEngine, ctx, base);
const inBoard = { material: "board", slotter: true, sheeter: false } as const;
const corrugated = (patch: Partial<PartitionInputs> = {}) => inputs({ ...inBoard, ...patch });

// 12 cell (2 long + 3 short pieces) in a 12 1/8 × 8 7/8 box, 13 1/8 high.
// Long piece 13.125 × 12.125: 3 across a 42" roll, 6 down (72.75") = 18 up.
// Short piece 13.125 × 8.875: 4 across a 36" roll, 6 down (78.75") = 24 up.
const SQFT = (((2 * 42 * 72.75) / 18 + (3 * 36 * 78.75) / 24) * 1.1) / 144;
const SHEETS_PER = 2 / 18 + 3 / 24;

describe("partition layouts", () => {
  it("lays corrugated on a stock sheet in the better orientation, or a no-trim custom sheet", () => {
    const stock = partitionSheetLayout(13.125, 8.875, 48, 80, "stock");
    // 3 × 9 = 27 one way, 5 × 6 = 30 the other.
    expect(stock).toMatchObject({ up: 30, cols: 5, rows: 6 });
    expect(stock.custom).toEqual({ sheetW: 44.375, sheetL: 78.75 });
    const custom = partitionSheetLayout(13.125, 8.875, 48, 80, "custom");
    expect(custom).toMatchObject({ sheetW: 44.375, sheetL: 78.75, trimPct: 0 });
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
    const price = cost / 0.6;
    // Labour: set-ups + 236.1 sheets ÷ 600 + 5,000 pieces ÷ 4,000 + 236.1 sheets ÷ 1,200 + assembly $100 ÷ $30/hr.
    const sheets = 1000 * SHEETS_PER;
    const labourHrs = 0.25 + 0.5 + 0.5 + sheets / 600 + 5000 / 4000 + sheets / 1200 + 100 / 30;
    expect(c).toMatchObject({
      ...near({ costPerPc: cost, pricePerPc: price }, 12),
      ...near({ total: price * 1000, marginPct: 40, sqft: 1000 * SQFT, labourHrs }),
      values: {
        msfPrice: 90,
        ...near(
          {
            matPart: material,
            diecutPc: rotary,
            setupPart: 0.105,
            usdSell: price / 1.25,
            labourOnly: price - material,
          },
          12,
        ),
      },
    });
  });

  it("orders sheets from the layout, with overs", () => {
    const c = col(inputs());
    const [long, short] = c.orderSheets;
    // Long: 1,000 × 2 ÷ 18 = 111.1 → 112 + 3% = 116. Short: 1,000 × 3 ÷ 24 = 125 + 3% = 129.
    expect(long).toMatchObject({ sheetW: 42, sheetL: 72.75, up: 18, sheetsNet: 112, sheets: 116 });
    expect(short).toMatchObject({ sheetW: 36, sheetL: 78.75, up: 24, sheetsNet: 125, sheets: 129 });
    expect(c.values.os_long).toBe(116);
    const res = price();
    expect(res.rows.find((r) => r.key === "os_long")?.label).toBe(
      "Sheets to order — Long pieces 42 × 72.75 · 18 up",
    );
    expect(summaryLine(res, "Sq ft per partition")).toBe(SQFT.toFixed(4));
  });

  it("prints no overs when they are 0 (RL's default), and a per-line overs when one is set", () => {
    const none = quoting(partitionEngine, ctxWith(undefined, 0), base);
    const res = none.price();
    expect(res.columns[0]!.orderSheets[0]).toMatchObject({
      sheetsNet: 112,
      sheets: 112,
      oversPct: 0,
    });
    expect(summaryLine(res, "Order — Long pieces")).toBe("42 × 72.75 · 18 up · 2 per partition");
    expect(JSON.stringify(res)).not.toContain("overs)");
    // Someone types 5% on the long pieces: it shows again.
    const typed = none.inputs({
      orderSheets: [{ key: "long", auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: 5 }],
    });
    const res5 = none.calc(typed);
    expect(res5.columns[0]!.orderSheets[0]).toMatchObject({ sheetsNet: 112, sheets: 118 });
    expect(summaryLine(res5, "Order — Long pieces")).toContain("· +5% overs");
    // With the cutting asked, the box is called Spoilage, and so is what it gives.
    const cutting = { ...defaultCutting("diecut", defaultPartitionRates()), together: false };
    expect(summaryLine(none.calc({ ...typed, cutting }), "Order — Long pieces")).toContain(
      "· +5% spoilage",
    );
  });

  it("shows the cell size: 40pt = 1/16, corrugated from the flute calipers", () => {
    const cell = (I: PartitionInputs, c = ctx) =>
      summaryLine(partitionEngine.calc(I, c), "Cell size (about)");
    // (12.125 − 3 × 1/16) ÷ 4 and (8.875 − 2 × 1/16) ÷ 3.
    expect(cell(inputs())).toBe("2.9844 × 2.9167 in");
    // C flute 0.15625.
    expect(cell(corrugated())).toBe("2.9141 × 2.8542 in");
    // The boxes' allowance table wins when it has been saved.
    const boxes = { allow: { C: { cal: 0.2 } } };
    expect(cell(corrugated(), ctxWith(boxes))).toBe("2.8813 × 2.825 in");
  });

  it("sets the slotter up twice unless the partition is square with the same slots", () => {
    const slot = (I: PartitionInputs) =>
      Number(col(I).values.setupPart) - Number(col({ ...I, slotter: false }).values.setupPart);
    // Slotter set-up: 0.5 hr × $40 = $20, ÷ 1,000.
    expect(slot(corrugated())).toBeCloseTo((2 * 20) / 1000, 12);
    expect(slot(corrugated({ cellType: "16 cell", L: 10, W: 10 }))).toBeCloseTo(20 / 1000, 12);
    expect(slot(corrugated({ cellType: "16 cell", L: 10, W: 9 }))).toBeCloseTo(40 / 1000, 12);
    expect(summaryLine(calc(corrugated()), "Slotter set-ups")).toMatch(/^2 /);
  });

  it("prices corrugated from the price book at the column's MSF, with the supplier set-up", () => {
    const res = price({ ...inBoard, columns: qty(500, 5000) });
    // 500 partitions ≈ 2.9 MSF → $200 and the $25 set-up; 5,000 ≈ 29 MSF → $160.
    expect(res.columns.map((c) => c.values)).toMatchObject([
      { msfPrice: 200, ...near({ boardSetupPart: 25 / 500 }, 12) },
      { msfPrice: 160 },
    ]);
    expect(res.rows.some((r) => r.key === "boardSetupPart")).toBe(true);
    expect(res.warnings).toEqual([]);
  });

  it("warns when the board cannot be priced and uses the manual $/MSF", () => {
    const bad = corrugated({ board: { ...base.board, grade: "ECT99" } });
    const res = calc(bad);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain("ZZ Board does not make it");
    expect(res.columns[0]?.values.msfPrice).toBe(0);
    expect(res.columns.every((c) => c.unpriced === "ZZ Board does not make it")).toBe(true);
    const manual = calc({ ...bad, msfOverride: 150 });
    expect(manual.warnings).toEqual([]);
    expect(manual.columns.every((c) => c.unpriced === undefined)).toBe(true);
    expect(manual.columns[0]?.values.msfPrice).toBe(150);
  });

  it("offers custom sheets for corrugated where they are cheaper", () => {
    const res = price(inBoard);
    expect(res.alternatives).toHaveLength(1);
    const alt = res.alternatives[0];
    const sheet = { ...base.sheet, mode: "custom" as const };
    expect(alt?.label).toBe("Custom sheets (39.375 × 72.75, 44.375 × 78.75)");
    expect(alt?.patch).toEqual({ sheet });
    const custom = col(corrugated({ sheet })).pricePerPc;
    expect(alt?.pricePerPc.q1000).toBeCloseTo(custom, 12);
    expect(custom).toBeLessThan(res.columns[0]?.pricePerPc ?? 0);
    // Chipboard has no stock / custom choice.
    expect(price().alternatives).toEqual([]);
  });

  it("offers the quantity that reaches the next material break", () => {
    // 1,800 × 5.3 = 9,541 sq ft, within 15% of the 10,000 sq ft chipboard break.
    const res = price({ columns: qty(1800) });
    expect(res.nearBreaks).toHaveLength(1);
    const nb = res.nearBreaks[0];
    expect(nb?.qty).toBe(Math.ceil(10000 / SQFT - 1e-9));
    expect(nb?.qty).toBe(1887);
    expect(nb?.pricePerPc).toBeLessThan(res.columns[0]?.pricePerPc ?? 0);
    // Corrugated uses the book's next tier (5 MSF here).
    const board = price({ ...inBoard, columns: qty(800) });
    expect(board.nearBreaks).toHaveLength(1);
    expect(board.nearBreaks[0]?.note).toContain("ZZ Board 5–20 MSF break");
  });

  it("charges the die cutter, stripping and a one-time die", () => {
    const res = price({ dcMachine: "flatbed", strip: true, stripDiff: 2, dieCost: 400 });
    expect(res.columns[0]?.values).toMatchObject(
      near({ diecutPc: (60 / 600) * SHEETS_PER, stripPc: 0.05 * 2 * 5 }, 12),
    );
    expect(res.oneTime).toEqual([{ key: "die", label: "Cutting die", amount: 400, kind: "die" }]);
    // Double wall runs the flatbed at its DW speed.
    const dw = col(
      corrugated({
        diecut: true,
        dcMachine: "flatbed",
        board: { ...base.board, wall: "DW", flute: "BC" },
      }),
    );
    const per = dw.orderSheets.reduce((a, s) => a + s.piecesPerUnit / s.up, 0);
    expect(dw.values.diecutPc).toBeCloseTo((60 / 300) * per, 12);
  });

  it("ships knocked down when assembly is unticked", () => {
    const I = inputs({ assembly: false });
    expect(described(I).lines).toContain("Shipped knocked down (unassembled)");
    const res = calc(I);
    expect(summaryLine(res, "Assembly")).toBe("shipped knocked down (unassembled)");
    expect(res.rows.some((r) => r.key === "assemblyPc")).toBe(false);
  });

  it("prices sq ft brackets with a small-run column", () => {
    const res = price({
      columns: { mode: "sqft", values: [5000, 25000], small: { show: true, qty: 3000 } },
    });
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
    const sizes = { L: 14.1875, W: 10.625, H: 13.125 };
    const inch = inputs(sizes);
    const mm = partitionWithMetric(inch, true, R);
    expect(mm).toMatchObject({ mmL: 360.4, mmW: 269.9, mmH: 333.4 });
    expect(partitionWithMetric(mm, false, R)).toMatchObject(sizes);
    // Typed in millimetres, between sixteenths: there and back is still what was typed.
    const between = { mmL: 361, mmW: 270, mmH: 333 };
    const typed = partitionWithMetric({ ...mm, ...between }, false, R);
    expect(typed.L).toBe(14.2126);
    expect(partitionWithMetric(typed, true, R)).toMatchObject(between);
  });

  it("converts mm and reads a pad as one piece", () => {
    expect(summaryLine(price({ metric: true }), "Size (L × W × H)")).toMatch(
      /^27\.9527 × 15\.1575 × 20 in/,
    );
    const pad = price({ cellType: "PAD" });
    expect(pad.columns[0]?.orderSheets.map((s) => s.key)).toEqual(["pad"]);
    expect(pad.rows.find((r) => r.key === "os_pad")).toBeDefined();
  });

  it("turns a won quote into a route with one slotter operation per piece size", () => {
    const I = corrugated();
    const won = spec(I);
    expect(won.route.map((r) => r.label)).toEqual([
      "Guillotine — 5 pieces/partition",
      "Slotter — long pieces 13.125 × 12.125, 2/partition",
      "Slotter — short pieces 13.125 × 8.875, 3/partition",
      "Manual assembly (12 cell - 3 x 4)",
    ]);
    // One item, so every step runs at partitions an hour: 2,000 long pieces ÷ 2 a partition.
    expect(won.route[1]).toMatchObject({
      machineKey: "slotter",
      setupMinutes: 30,
      runPerHour: 1000,
      basis: "pieces",
      machineCode: "ZZSLOT",
    });
    expect(won.sheets).toEqual(col(I).orderSheets);
    expect(won).toMatchObject({ board: { grade: "ECT32" }, style: "Partition 4 × 3" });
    expect(won.jobNotes).toContain(
      "Cut long pieces 13.125 × 12.125: 18 up (3 × 6) from 48 × 80 stock sheet, trim 25.4%",
    );
    const chip = spec(inputs());
    expect(chip.dieCut).toBe(true);
    expect(chip.jobNotes).toContain(
      'Cut long pieces 13.125 × 12.125: 18 up (3 × 6) from 42 × 72.75 sheeted from a 42" roll, trim 6.3%',
    );
  });

  it("orders a won chipboard partition's sheets as rolls by weight (round 22)", () => {
    const won = spec(inputs());
    // 1,000 partitions. Long: 2,000 ÷ 18 up = 112 sheets + 3% = 116, 42 × 72.75 off a 42" roll:
    // 703.25 lin ft, 2.461375 MSF, × 120 lb = 295.365 lb, ÷ 2,000 = 0.148 tons.
    // Short: 3,000 ÷ 24 up = 125 + 3% = 129, 36 × 78.75: 846.56 lin ft, 2.53969 MSF,
    // 304.76 lb, 0.152 tons. $/ton from the rates (tonLbs keeps its 2,000 default).
    const chip = { grade: "ZZ 40pt chip", lbPerMsf: 120, perTon: 900 };
    expect(won.rolls).toEqual([
      {
        ...chip,
        key: "long",
        label: "Long pieces",
        rollW: 42,
        sheetL: 72.75,
        sheets: 116,
        linFt: 703,
        msf: 2.461,
        lbs: 295,
        tons: 0.148,
      },
      {
        ...chip,
        key: "short",
        label: "Short pieces",
        rollW: 36,
        sheetL: 78.75,
        sheets: 129,
        linFt: 847,
        msf: 2.54,
        lbs: 305,
        tons: 0.152,
      },
    ]);
    expect(won.jobNotes).toContain(
      'Sheet long pieces off a ZZ 40pt chip roll 42" wide: 116 sheets × 72.75 in (703 lin ft, 2.461 MSF, about 295 lb). Order by weight: 0.148 tons at $900.00/ton',
    );
    // the roll lines replace the sheet orders; corrugated keeps its sheets and has no rolls
    expect(won.jobNotes.some((n) => n.startsWith("Order "))).toBe(false);
    const board = spec(corrugated());
    expect(board.rolls).toBeUndefined();
    expect(board.jobNotes.some((n) => n.startsWith("Order Long pieces: Sheet 48 × 80"))).toBe(true);
  });

  it("reads anything as inputs", () => {
    expect(partitionEngine.normalize(null, ctx)).toEqual(defaults);
    const odd = partitionEngine.normalize({ L: "14", material: "wood", orderSheets: [{}] }, ctx);
    expect(odd).toMatchObject({ L: 14, material: "chip" });
    expect(odd.orderSheets).toEqual([
      { key: "", auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: null },
    ]);
  });
});

describe("a partition quoted in millimetres", () => {
  const I = inputs({ metric: true, mmL: 400, mmW: 300.5, mmH: 250, assembly: false });

  it("goes to the customer in the millimetres they gave, with the inches beside", () => {
    const d = described(I);
    expect(d.title).toContain("400 × 300.5 × 250 mm");
    expect(d.lines[0]).toContain("400 × 300.5 × 250 mm (15.75 × 11.83 × 9.84 in)");
    // In inches it reads as it was typed.
    expect(described(inputs({ L: 12.125, W: 9, H: 8 })).lines[0]).toContain("12.125 × 9 × 8 in");
  });

  it("tells the floor them too, and that it ships flat", () => {
    expect(spec(I).floorNotes).toEqual([
      "Size as the customer gave it: 400 × 300.5 × 250 mm",
      "Ship knocked down (not assembled)",
    ]);
  });
});
