import { describe, expect, it } from "vitest";
import { BOUGHT_TO_SIZE } from "../../src/quoting/route-notes.ts";
import {
  CUSTOM_LAMINATION_MAX_LAYERS,
  customLaminationEngine,
  newCustomLaminationLayer,
} from "../../src/quoting/types/custom-lamination.ts";
import {
  boardAnswer,
  contextOn,
  machineRow,
  NO_BENEFITS,
  near,
  pricerOf,
  quoting,
} from "./support.ts";

/**
 * Custom laminated quotes with made-up rates and a made-up board book (ZZ): flat layers cut to
 * one blank, a laminator pass and a glue line for every join, worked by hand.
 */

// A flat made-up book: $500/MSF, no set-up charge.
const zzBoard = pricerOf((spec) =>
  boardAnswer(500, {
    tier: { key: "t1", label: "Any", minMsf: 0 },
    label: `ZZ ${spec.grade}`,
  }),
);

const BOX_RATES = {
  machines: [machineRow("aopack", 100, 0.5, 500), machineRow("jumbo", 120, 0.5, 600)],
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

const ctx = contextOn(
  zzBoard,
  { boxes: BOX_RATES, lamination: LAM_RATES },
  { benefits: NO_BENEFITS, oversPct: 3 },
);

const E = customLaminationEngine;
// The first break, 1,000.
const { read: quote, calc, column: col, describe: described, spec } = quoting(E, ctx);
const layer = newCustomLaminationLayer;

describe("custom laminated", () => {
  it("shares the Laminated rate table", () => {
    expect(E.ratesKey).toBe("lamination");
    const d = E.defaults(ctx);
    expect(d).toMatchObject({ lam: { crew: 2 }, marginPct: 20 });
    expect(d.columns).toEqual({ mode: "qty", values: [1000, 5000] });
  });

  it("keeps two to eight layers and prints only the outside one", () => {
    expect(quote({ layers: [] }).layers).toHaveLength(2);
    const many = Array.from({ length: 12 }, () => layer());
    expect(quote({ layers: many }).layers).toHaveLength(CUSTOM_LAMINATION_MAX_LAYERS);
    const printed = quote({
      layers: [layer(), layer()].map((l) => ({ ...l, machine: "jumboprint" })),
    });
    expect(printed.layers.map((l) => l.machine)).toEqual(["jumboprint", "jumbo"]);
    expect(E.normalize(null, ctx)).toEqual(E.defaults(ctx));
  });

  it("cuts one layer from a stock sheet and orders the others to size", () => {
    const [a, b] = [layer(), layer()];
    const plain = quote({ blankW: 40, blankL: 48, layers: [a, b] });
    const I = quote({
      blankW: 40,
      blankL: 48,
      layers: [a, { ...b, stockSheet: { w: 48, l: 96 } }],
    });
    const c = col(I);
    // 40 × 48 on 48 × 96, not turned: 2 up. 1,020 made is 510 sheets, 526 with 3% overs.
    expect(c.orderSheets[0]).toMatchObject({ sheetW: 40, sheetL: 48, up: 1 });
    expect(c.orderSheets[1]).toMatchObject({ sheetW: 48, sheetL: 96, up: 2, sheets: 526 });
    // Half the sheet a layer, 16 sq ft; the glue still covers the blank only.
    expect(c.values.layer1).toBeCloseTo(((500 * 16) / 1000) * 1.05 * 1.02, 9);
    expect(c.values.glue).toBeCloseTo(col(plain).values.glue as number, 12);
    const pieces = spec(I).kit?.pieces;
    expect(pieces?.[0]?.stockSheet).toBeUndefined();
    expect(pieces?.[1]).toMatchObject({
      numberUp: 2,
      layout: { across: 1, along: 2, turned: false },
      stockSheet: { w: 48, l: 96 },
      orderedSheet: { widthIn: 48, lengthIn: 96, custom: false },
    });
    // Too small a sheet says so.
    const small = quote({ layers: [a, { ...b, stockSheet: { w: 30, l: 60 } }] });
    expect(calc(small).warnings.join(" ")).toContain("Layer 2: The blank (40 × 48) doesn't");
  });

  it("prices every layer on the blank and laminates each join", () => {
    // Three layers on a 40 × 48 blank (13.3333 sq ft), bought to size: two joins.
    const I = quote({ blankW: 40, blankL: 48 });
    const sqft = (40 * 48) / 144;
    const made = 1020;
    const f = made / 1000;
    const c = col(I);
    const board = ((500 * sqft) / 1000) * 1.05 * f;
    // Two passes: set-up 2 × 1 h × $40 ÷ 1,000; running 2 × $40 ÷ 100 × 1.02; two glue lines.
    const glue = 2 * (sqft / 1000) * 10 * f;
    const cost = 3 * board + 0.08 + 0.816 + glue;
    // Labour: 2 passes × (1 h + 1,020 ÷ 100) × 2 people; layers bought to size take none.
    expect(c).toMatchObject({
      ...near({ costPerPc: cost, pricePerPc: cost / 0.8, labourHrs: 2 * 11.2 * 2 }),
      values: {
        made,
        ...near({ layer0: board, layer1: board, layer2: board }),
        ...near({ lamSetup: 0.08, lamRun: 0.816, glue }, 12),
      },
    });
    expect(c.orderSheets.map((s) => [s.key, s.sheetW, s.sheetL, s.sheets])).toEqual([
      ["layer0-blank", 40, 48, 1051],
      ["layer1-blank", 40, 48, 1051],
      ["layer2-blank", 40, 48, 1051],
    ]);
    // A fourth layer adds its board, a pass and a glue line.
    const four = quote({
      blankW: 40,
      blankL: 48,
      layers: [...I.layers, layer()],
    });
    expect(col(four).values).toMatchObject(near({ lamSetup: 0.12, glue: 1.5 * glue }, 12));
  });

  it("asks for the blank when it is missing", () => {
    expect(calc(quote({ blankW: 0 })).warnings).toContain(
      "Enter the blank width and length to price the layers.",
    );
  });

  it("converts to a kit of one item per kind of layer, laminated as the unit's own steps", () => {
    const I = quote({
      blankW: 40,
      blankL: 48,
      layers: [{ ...layer(), machine: "jumbo" }, layer(), layer()],
    });
    const d = described(I);
    expect(d.title).toBe("Laminated 3-layer sheet 40 × 48");
    expect(d.lines).toEqual([
      "Laminated sheet · 40 × 48 in · 3 layers",
      "Layer 1: C flute ECT32",
      "Layer 2: C flute ECT32",
      "Layer 3: C flute ECT32",
      "Laminated together",
    ]);
    const s = spec(I);
    expect(s).toMatchObject({
      style: "Laminated",
      blankWidthIn: 40,
      blankLengthIn: 48,
      joint: "none",
      // The item is as big as its blank.
      lengthIn: 48,
      widthIn: 40,
      depthIn: 0,
    });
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
