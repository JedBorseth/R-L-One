import { describe, expect, it } from "vitest";
import type { BoardSpec } from "../../src/Quote.ts";
import type { BoardPricer, BoardResolution } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS } from "../../src/quoting/common.ts";
import { BOUGHT_TO_SIZE } from "../../src/quoting/route-notes.ts";
import {
  CUSTOM_LAMINATION_MAX_LAYERS,
  type CustomLaminationInputs,
  customLaminationEngine,
  newCustomLaminationLayer,
} from "../../src/quoting/types/custom-lamination.ts";
import type { QuotingContext } from "../../src/quoting/types.ts";

/**
 * Custom laminated quotes with made-up rates and a made-up board book (ZZ): flat layers cut to
 * one blank, a laminator pass and a glue line for every join, worked by hand.
 */

// A flat made-up book: $500/MSF, no set-up charge.
const pricer: BoardPricer = (() => {
  const resolve = (spec: BoardSpec): BoardResolution => ({
    ok: true,
    bookCode: "ZZBOOK",
    supplier: "ZZ Board",
    currency: "CAD",
    tier: { key: "t1", label: "Any", minMsf: 0 },
    basePerMSF: 500,
    adders: [],
    surchargePct: 0,
    perMSF: 500,
    perMSFCAD: 500,
    setupCharge: 0,
    label: `ZZ ${spec.grade}`,
    warnings: [],
    nextTier: null,
  });
  return {
    books: [],
    resolve,
    compare: (spec) => [resolve(spec)],
    label: (spec) => `${spec.flute} flute ${spec.grade}`,
    grades: () => [],
    flutes: () => [],
    upgrades: () => [],
  };
})();

const BOX_RATES = {
  machines: [
    { key: "aopack", wages: 100, glue: 0, dies: 0, hydro: 0, ink: 0, setupHrs: 0.5, pcsPerHr: 500 },
    { key: "jumbo", wages: 120, glue: 0, dies: 0, hydro: 0, ink: 0, setupHrs: 0.5, pcsPerHr: 600 },
  ],
  smallSqft: 1000,
  wasteNormal: 1.05,
};
const LAM_RATES = {
  setupMin: 60,
  crew: 2,
  ratePerPerson: 20,
  speed: 100,
  adhesivePerMSF: 10,
  spoilPct: 2,
  marginPct: 20,
  columns: [1000, 5000],
  machineCode: "ZZLAM",
};

const ctx: QuotingContext = {
  settings: {
    ...DEFAULT_SETTINGS,
    benefits: { cpp: 0, ei: 0, wcb: 0, holidays: 0, stat: 0, misc: 0 },
    oversPct: 3,
  },
  savedRates: (key) => (key === "boxes" ? BOX_RATES : key === "lamination" ? LAM_RATES : undefined),
  board: pricer,
  today: "2026-12-12",
};

const E = customLaminationEngine;
const quote = (patch: Record<string, unknown> = {}): CustomLaminationInputs =>
  E.normalize({ ...E.defaults(ctx), ...patch }, ctx);
const col = (inputs: CustomLaminationInputs, qty: number) => {
  const c = E.calc(inputs, ctx).columns.find((x) => x.qty === qty);
  if (!c) throw new Error(`no column ${qty}`);
  return c;
};

describe("custom laminated", () => {
  it("shares the Laminated rate table", () => {
    expect(E.ratesKey).toBe("lamination");
    const d = E.defaults(ctx);
    expect(d.lam.crew).toBe(2);
    expect(d.marginPct).toBe(20);
    expect(d.columns).toEqual({ mode: "qty", values: [1000, 5000] });
  });

  it("keeps two to eight layers and prints only the outside one", () => {
    expect(quote({ layers: [] }).layers).toHaveLength(2);
    const many = Array.from({ length: 12 }, () => newCustomLaminationLayer());
    expect(quote({ layers: many }).layers).toHaveLength(CUSTOM_LAMINATION_MAX_LAYERS);
    const printed = quote({
      layers: [
        { ...newCustomLaminationLayer(), machine: "jumboprint" },
        { ...newCustomLaminationLayer(), machine: "jumboprint" },
      ],
    });
    expect(printed.layers.map((l) => l.machine)).toEqual(["jumboprint", "jumbo"]);
    expect(E.normalize(null, ctx)).toEqual(E.defaults(ctx));
  });

  it("cuts one layer from a stock sheet and orders the others to size", () => {
    const [a, b] = [newCustomLaminationLayer(), newCustomLaminationLayer()];
    const plain = quote({ blankW: 40, blankL: 48, layers: [a, b] });
    const I = quote({
      blankW: 40,
      blankL: 48,
      layers: [a, { ...b, stockSheet: { w: 48, l: 96 } }],
    });
    const c = col(I, 1000);
    // 40 × 48 on 48 × 96, not turned: 2 up. 1,020 made is 510 sheets, 526 with 3% overs.
    expect(c.orderSheets[0]).toMatchObject({ sheetW: 40, sheetL: 48, up: 1 });
    expect(c.orderSheets[1]).toMatchObject({ sheetW: 48, sheetL: 96, up: 2, sheets: 526 });
    // Half the sheet a layer, 16 sq ft; the glue still covers the blank only.
    expect(c.values.layer1).toBeCloseTo(((500 * 16) / 1000) * 1.05 * 1.02, 9);
    expect(c.values.glue).toBeCloseTo(col(plain, 1000).values.glue as number, 12);
    const pieces = E.toSpec(I, c, ctx).kit?.pieces;
    expect(pieces?.[0]?.stockSheet).toBeUndefined();
    expect(pieces?.[1]).toMatchObject({
      numberUp: 2,
      layout: { across: 1, along: 2, turned: false },
      stockSheet: { w: 48, l: 96 },
      orderedSheet: { widthIn: 48, lengthIn: 96, custom: false },
    });
    // Too small a sheet says so.
    const small = quote({ layers: [a, { ...b, stockSheet: { w: 30, l: 60 } }] });
    expect(E.calc(small, ctx).warnings.join(" ")).toContain("Layer 2: The blank (40 × 48) doesn't");
  });

  it("prices every layer on the blank and laminates each join", () => {
    // Three layers on a 40 × 48 blank (13.3333 sq ft), bought to size: two joins.
    const I = quote({ blankW: 40, blankL: 48 });
    const sqft = (40 * 48) / 144;
    const made = 1020;
    const f = made / 1000;
    const c = col(I, 1000);
    expect(c.values.made).toBe(made);
    const layer = ((500 * sqft) / 1000) * 1.05 * f;
    for (const k of ["layer0", "layer1", "layer2"]) expect(c.values[k]).toBeCloseTo(layer, 9);
    // Two passes: set-up 2 × 1 h × $40 ÷ 1,000; running 2 × $40 ÷ 100 × 1.02; two glue lines.
    expect(c.values.lamSetup).toBeCloseTo(0.08, 12);
    expect(c.values.lamRun).toBeCloseTo(0.816, 12);
    const glue = 2 * (sqft / 1000) * 10 * f;
    expect(c.values.glue).toBeCloseTo(glue, 12);
    const cost = 3 * layer + 0.08 + 0.816 + glue;
    expect(c.costPerPc).toBeCloseTo(cost, 9);
    expect(c.pricePerPc).toBeCloseTo(cost / 0.8, 9);
    // Labour: 2 passes × (1 h + 1,020 ÷ 100) × 2 people; layers bought to size take none.
    expect(c.labourHrs).toBeCloseTo(2 * 11.2 * 2, 9);
    expect(c.orderSheets.map((s) => [s.key, s.sheetW, s.sheetL, s.sheets])).toEqual([
      ["layer0-blank", 40, 48, 1051],
      ["layer1-blank", 40, 48, 1051],
      ["layer2-blank", 40, 48, 1051],
    ]);
    // A fourth layer adds its board, a pass and a glue line.
    const four = quote({
      blankW: 40,
      blankL: 48,
      layers: [...I.layers, newCustomLaminationLayer()],
    });
    const c4 = col(four, 1000);
    expect(c4.values.lamSetup).toBeCloseTo(0.12, 12);
    expect(c4.values.glue).toBeCloseTo(1.5 * glue, 12);
  });

  it("asks for the blank when it is missing", () => {
    expect(E.calc(quote({ blankW: 0 }), ctx).warnings).toContain(
      "Enter the blank width and length to price the layers.",
    );
  });

  it("converts to a kit of one item per kind of layer, laminated as the unit's own steps", () => {
    const I = quote({
      blankW: 40,
      blankL: 48,
      layers: [
        { ...newCustomLaminationLayer(), machine: "jumbo" },
        newCustomLaminationLayer(),
        newCustomLaminationLayer(),
      ],
    });
    const d = E.describe(I, ctx);
    expect(d.title).toBe("Laminated 3-layer sheet 40 × 48");
    expect(d.lines).toEqual([
      "Laminated sheet · 40 × 48 in · 3 layers",
      "Layer 1: C flute ECT32",
      "Layer 2: C flute ECT32",
      "Layer 3: C flute ECT32",
      "Laminated together",
    ]);
    const s = E.toSpec(I, col(I, 1000), ctx);
    expect([s.style, s.blankWidthIn, s.blankLengthIn, s.joint]).toEqual([
      "Laminated",
      40,
      48,
      "none",
    ]);
    // The item is as big as its blank.
    expect([s.lengthIn, s.widthIn, s.depthIn]).toEqual([48, 40, 0]);
    // Two layers bought the same way are one item, two to a sheet, with no step on purpose.
    expect(
      s.kit?.pieces.map((p) => [p.key, p.label, p.perUnit, p.blankWidthIn, p.route.length]),
    ).toEqual([
      ["layer0", "Layer 1", 1, 40, 1],
      ["layer1", "Layers 2 and 3", 2, 40, 0],
    ]);
    expect(s.kit?.pieces.map((p) => p.floorNotes)).toEqual([undefined, [BOUGHT_TO_SIZE]]);
    expect(s.kit?.route.map((r) => [r.machineKey, r.label, r.machineCode])).toEqual([
      ["laminator", "Laminate layer 2 to layer 1 (2 people, glue at lamination)", "ZZLAM"],
      ["laminator", "Laminate layer 3 to layer 2 (2 people, glue at lamination)", "ZZLAM"],
    ]);
    expect(s.route.map((r) => r.machineKey)).toEqual(["jumbo", "laminator", "laminator"]);
  });
});
