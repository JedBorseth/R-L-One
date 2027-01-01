import { describe, expect, it } from "vitest";
import type { BoardPricer } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS } from "../../src/quoting/common.ts";
import {
  SHEETER_DEFAULT_ROLLS,
  type SheeterInputs,
  sheeterEngine,
  sheeterRollCalc,
} from "../../src/quoting/types/sheeter.ts";
import type { QuotingContext } from "../../src/quoting/types.ts";

// The sheeter buys roll stock per ton: it never prices board from the books.
const noBoard: BoardPricer = {
  books: [],
  resolve: () => {
    throw new Error("the sheeter does not price board");
  },
  compare: () => [],
  label: () => "",
  grades: () => [],
  flutes: () => [],
  upgrades: () => [],
};

// Made-up rates.
const RATES = {
  wastePct: 5,
  convert: 0.05,
  transport: 0.02,
  markupPct: 40,
  lamGlue: 0.1,
  lamPcsHr: 400,
  lamHourly: 0,
  sheeterSetupHrs: 0.5,
  sheeterRunPerHr: 800,
  sheeterMachineCode: "ZZSHEET",
};
const ctx: QuotingContext = {
  settings: { ...DEFAULT_SETTINGS, usdSell: 1.25 },
  savedRates: (key) => (key === "sheeter" ? RATES : undefined),
  board: noBoard,
  today: "2026-12-12",
};
const base = sheeterEngine.defaults(ctx);
const inputs = (patch: Partial<SheeterInputs> = {}): SheeterInputs =>
  sheeterEngine.normalize({ ...base, ...patch }, ctx);

describe("sheeter engine", () => {
  it("has no price without the roll's cost and weight, so it can't be sent", () => {
    const unpriced = (patch: Partial<SheeterInputs>) =>
      sheeterEngine.calc(inputs(patch), ctx).columns.map((c) => c.unpriced !== undefined);
    expect(new Set(unpriced({ costPerTon: 0 }))).toEqual(new Set([true]));
    expect(new Set(unpriced({ weightPerMSF: 0 }))).toEqual(new Set([true]));
    expect(new Set(unpriced({ costPerTon: 1000, weightPerMSF: 110 }))).toEqual(new Set([false]));
  });

  it("prices a sheet from the ton price by hand", () => {
    // 40 × 48 = 13.333 sq ft → 75 sheets/MSF, 110 ÷ 75 = 1.4667 lb, 2,000 ÷ 1.4667 = 1,363.6 sheets/ton.
    // $1,000 ÷ 1,363.6 × 1.05 = $0.77, + $0.05 convert = $0.82, × 1.40 markup = $1.148.
    const res = sheeterEngine.calc(inputs({ columns: { mode: "qty", values: [1000] } }), ctx);
    const c = res.columns[0];
    expect(c?.values.sheetsPerMSF).toBeCloseTo(75, 12);
    expect(c?.values.weightSheet).toBeCloseTo(110 / 75, 12);
    expect(c?.values.costSheet).toBeCloseTo(0.77, 12);
    expect(c?.costPerPc).toBeCloseTo(0.82, 12);
    expect(c?.pricePerPc).toBeCloseTo(1.148, 12);
    expect(c?.total).toBeCloseTo(1148, 9);
    expect(c?.values.costMSF).toBeCloseTo(75 * 0.82, 12);
    expect(c?.values.usdSell).toBeCloseTo(1.148 / 1.25, 12);
    expect(c?.values.lbs).toBeCloseTo(1000 * (110 / 75), 9);
    expect(c?.sqft).toBeCloseTo(13333.333333, 5);
    // 0.5 hr set-up + 1,000 sheets at 800/hr.
    expect(c?.labourHrs).toBeCloseTo(0.5 + 1000 / 800, 12);
    expect(res.rows.some((r) => r.key === "transportSheet")).toBe(false);
  });

  it("laminates two sheets per piece and adds transportation when ticked", () => {
    const I = inputs({
      laminate: true,
      lamHourly: 50,
      addTransport: true,
      columns: { mode: "qty", values: [500] },
    });
    const c = sheeterEngine.calc(I, ctx).columns[0];
    // Sheet: 0.77 + 0.05 + 0.02 = 0.84; laminate $50 ÷ 400 + $0.10 glue = 0.225; piece = 2 × 0.84 + 0.225.
    expect(c?.values.totalSheet).toBeCloseTo(0.84, 12);
    expect(c?.values.lamPc).toBeCloseTo(0.225, 12);
    expect(c?.costPerPc).toBeCloseTo(1.905, 12);
    expect(c?.pricePerPc).toBeCloseTo(1.905 * 1.4, 12);
    expect(c?.values.nSheets).toBe(1000);
    expect(c?.labourHrs).toBeCloseTo(0.5 + 1000 / 800 + 500 / 400, 12);
  });

  it("turns sq ft columns into sheets (pieces when laminating)", () => {
    const sq = (I: SheeterInputs) => sheeterEngine.calc(I, ctx).columns.map((c) => c.qty);
    expect(sq(inputs({ columns: { mode: "sqft", values: [5000, 10000] } }))).toEqual([375, 750]);
    expect(
      sq(inputs({ laminate: true, columns: { mode: "sqft", values: [5000, 10000] } })),
    ).toEqual([188, 375]);
  });

  it("warns about missing stock or size", () => {
    const res = sheeterEngine.calc(inputs({ costPerTon: 0, sheetW: 0 }), ctx);
    expect(res.warnings).toEqual([
      "Enter the sheet size.",
      "Enter the roll stock cost per ton and weight per MSF.",
    ]);
  });

  it("routes the sheeter and the laminator", () => {
    const I = inputs({ laminate: true });
    const c = sheeterEngine.calc(I, ctx).columns[0];
    if (!c) throw new Error("no column");
    const spec = sheeterEngine.toSpec(I, c, ctx);
    expect(spec.route).toEqual([
      {
        machineKey: "sheeter",
        label: "Sheet 40pt chip to 40 × 48 in",
        setupMinutes: 30,
        // 800 sheets an hour, two a piece.
        runPerHour: 400,
        basis: "pieces",
        operators: 1,
        machineCode: "ZZSHEET",
      },
      {
        machineKey: "laminator",
        label: "Laminate 2 sheets",
        setupMinutes: 0,
        runPerHour: 400,
        basis: "pieces",
        operators: 1,
        machineCode: null,
      },
    ]);
    expect(spec.jobNotes).toContain("Laminated: 2 sheets per piece");
    // 300 pieces take 600 sheets. Across a 48" roll they leave no trim: 40" off it each time,
    // 2,000 ft of 4 ft roll is 8 MSF at 110 lb.
    expect(spec.piecesPerUnit).toBe(2);
    expect(spec.rollGrade).toBe("40pt chip");
    expect(spec.rolls).toMatchObject([
      { grade: "40pt chip", rollW: 48, sheetL: 40, sheets: 600, linFt: 2000, msf: 8, lbs: 880 },
    ]);
    expect(sheeterEngine.describe(I, ctx).lines).toEqual([
      "40pt chip sheets 40 × 48 in",
      "Laminated (2 sheets)",
    ]);
  });

  it("works out roll lengths with the sheet's formulas", () => {
    const r = sheeterRollCalc(SHEETER_DEFAULT_ROLLS);
    expect(r.ftByDia).toBeCloseTo((1000 * 3.1426 * (60 ** 2 - 12 ** 2)) / (16.5 * 48), 9);
    expect(r.mByWeight).toBeCloseTo((100000 * 500) / (100 * 100), 9);
    expect(r.gsm).toBeCloseTo((15.5 * 270) / 12, 12);
    expect(r.lbMSF).toBeCloseTo(2.75 * 28, 12);
  });

  it("reads anything as inputs", () => {
    expect(sheeterEngine.normalize(undefined, ctx)).toEqual(base);
    const odd = sheeterEngine.normalize({ sheetW: "30", rolls: { do: "x" } }, ctx);
    expect(odd.sheetW).toBe(30);
    expect(odd.rolls.do).toBe(60);
  });

  it("makes an item of the sheet's own size, not 0 × 0", () => {
    const I = inputs({ sheetW: 40, sheetL: 48, columns: { mode: "qty", values: [1000] } });
    const column = sheeterEngine.calc(I, ctx).columns[0]!;
    expect(sheeterEngine.toSpec(I, column, ctx)).toMatchObject({ widthIn: 40, lengthIn: 48 });
  });
});
