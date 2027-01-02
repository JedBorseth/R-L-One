import { describe, expect, it } from "vitest";
import {
  SHEETER_DEFAULT_ROLLS,
  sheeterEngine,
  sheeterRollCalc,
} from "../../src/quoting/types/sheeter.ts";
import { contextOn, near, noBoard, qty, quoting } from "./support.ts";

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
// The sheeter buys roll stock per ton: it never prices board from the books.
const ctx = contextOn(noBoard, { sheeter: RATES }, { usdSell: 1.25 });
const { inputs, price, describe: described, spec: specOf } = quoting(sheeterEngine, ctx);

describe("sheeter engine", () => {
  it("has no price without the roll's cost and weight, so it can't be sent", () => {
    const unpriced = (costPerTon: number, weightPerMSF: number) =>
      new Set(price({ costPerTon, weightPerMSF }).columns.map((c) => c.unpriced !== undefined));
    const { costPerTon, weightPerMSF } = inputs();
    expect(unpriced(0, weightPerMSF)).toEqual(new Set([true]));
    expect(unpriced(costPerTon, 0)).toEqual(new Set([true]));
    expect(unpriced(1000, 110)).toEqual(new Set([false]));
  });

  it("prices a sheet from the ton price by hand", () => {
    // 40 × 48 = 13.333 sq ft → 75 sheets/MSF, 110 ÷ 75 = 1.4667 lb, 2,000 ÷ 1.4667 = 1,363.6 sheets/ton.
    // $1,000 ÷ 1,363.6 × 1.05 = $0.77, + $0.05 convert = $0.82, × 1.40 markup = $1.148.
    // 0.5 hr set-up + 1,000 sheets at 800/hr.
    const res = price({ columns: qty(1000) });
    expect(res.columns[0]).toMatchObject({
      ...near({ costPerPc: 0.82, pricePerPc: 1.148, labourHrs: 0.5 + 1000 / 800 }, 12),
      ...near({ total: 1148 }),
      ...near({ sqft: 13333.333333 }, 5),
      values: {
        ...near(
          {
            sheetsPerMSF: 75,
            weightSheet: 110 / 75,
            costSheet: 0.77,
            costMSF: 75 * 0.82,
            usdSell: 1.148 / 1.25,
          },
          12,
        ),
        ...near({ lbs: 1000 * (110 / 75) }),
      },
    });
    expect(res.rows.some((r) => r.key === "transportSheet")).toBe(false);
  });

  it("laminates two sheets per piece and adds transportation when ticked", () => {
    // Sheet: 0.77 + 0.05 + 0.02 = 0.84; laminate $50 ÷ 400 + $0.10 glue = 0.225; piece = 2 × 0.84 + 0.225.
    const { columns } = price({
      laminate: true,
      lamHourly: 50,
      addTransport: true,
      columns: qty(500),
    });
    expect(columns[0]).toMatchObject({
      ...near(
        { costPerPc: 1.905, pricePerPc: 1.905 * 1.4, labourHrs: 0.5 + 1000 / 800 + 500 / 400 },
        12,
      ),
      values: { ...near({ totalSheet: 0.84, lamPc: 0.225 }, 12), nSheets: 1000 },
    });
  });

  it("turns sq ft columns into sheets (pieces when laminating)", () => {
    const sheets = (laminate: boolean) =>
      price({ laminate, columns: { mode: "sqft", values: [5000, 10000] } }).columns.map(
        (c) => c.qty,
      );
    expect(sheets(false)).toEqual([375, 750]);
    expect(sheets(true)).toEqual([188, 375]);
  });

  it("warns about missing stock or size", () => {
    expect(price({ costPerTon: 0, sheetW: 0 }).warnings).toEqual([
      "Enter the sheet size.",
      "Enter the roll stock cost per ton and weight per MSF.",
    ]);
  });

  it("routes the sheeter and the laminator", () => {
    const I = inputs({ laminate: true });
    const spec = specOf(I);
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
    expect(spec).toMatchObject({ piecesPerUnit: 2, rollGrade: "40pt chip" });
    expect(spec.rolls).toMatchObject([
      { grade: "40pt chip", rollW: 48, sheetL: 40, sheets: 600, linFt: 2000, msf: 8, lbs: 880 },
    ]);
    expect(described(I).lines).toEqual(["40pt chip sheets 40 × 48 in", "Laminated (2 sheets)"]);
  });

  it("works out roll lengths with the sheet's formulas", () => {
    expect(sheeterRollCalc(SHEETER_DEFAULT_ROLLS)).toMatchObject({
      ...near({
        ftByDia: (1000 * 3.1426 * (60 ** 2 - 12 ** 2)) / (16.5 * 48),
        mByWeight: (100000 * 500) / (100 * 100),
      }),
      ...near({ gsm: (15.5 * 270) / 12, lbMSF: 2.75 * 28 }, 12),
    });
  });

  it("reads anything as inputs", () => {
    expect(sheeterEngine.normalize(undefined, ctx)).toEqual(sheeterEngine.defaults(ctx));
    expect(sheeterEngine.normalize({ sheetW: "30", rolls: { do: "x" } }, ctx)).toMatchObject({
      sheetW: 30,
      rolls: { do: 60 },
    });
  });

  it("makes an item of the sheet's own size, not 0 × 0", () => {
    const I = inputs({ sheetW: 40, sheetL: 48, columns: qty(1000) });
    expect(specOf(I)).toMatchObject({ widthIn: 40, lengthIn: 48 });
  });
});
