import { describe, expect, it } from "vitest";
import type { BoardSpec } from "../../src/Quote.ts";
import {
  BOX_STYLES,
  type BoxesInputs,
  blankOverrideChange,
  boxesRates,
  boxGeometry,
  diecutEngine,
  itemColours,
  itemColoursText,
  jobPrintText,
  missingBoxSize,
  newDieSheet,
  padEngine,
  priceSlottedPiece,
  printInks,
  slottedEngine,
  specialtyEngine,
  trayEngine,
  wrapEngine,
} from "../../src/quoting/types/boxes.ts";
import {
  boardAnswer,
  boardSpec,
  contextOn,
  machineRow,
  NO_BENEFITS,
  near,
  pricerOf,
  qty,
  quoting,
  summaryLine,
} from "./support.ts";

/**
 * Box engines with made-up rates and a made-up board book (ZZ codes). Every expectation is
 * worked by hand from the formulas in rl-erp's boxpad.js (see the comments).
 */

// A made-up book: $600/MSF under 20 MSF, $500/MSF from 20 MSF; $25 set-up under 5 MSF.
const UNDER_20 = { key: "t1", label: "Under 20 MSF", minMsf: 0 };
const FROM_20 = { key: "t2", label: "20 MSF and up", minMsf: 20 };
const zzBoard = (fail = false) =>
  pricerOf((spec, msf) => {
    const big = msf >= 20;
    return boardAnswer(big ? 500 : 600, {
      tier: big ? FROM_20 : UNDER_20,
      setupCharge: msf < 5 ? 25 : 0,
      label: `ZZ ${spec.grade}`,
      nextTier: big ? null : { ...FROM_20, perMSFCAD: 500 },
      ...(fail ? { ok: false, perMSFCAD: 0, reason: "No ZZ book sells it" } : {}),
    });
  });

// Made-up rates: no benefits, round machine numbers.
const RATES = {
  machines: [
    machineRow("aopack", 100, 0.5, 500, { machineCode: "ZZAO" }),
    machineRow("gluing", 60, 0.25, 600),
    machineRow("jumboprint", 120, 1, 600, { ink: 50 }),
    machineRow("jumbo", 120, 0.5, 600),
    machineRow("guillotine", 60, 0.25, 3000),
    { key: "rotary", wages: 150, noBen: true, setupHrs: 0.5, pcsPerHr: 3000, pcsPerHrDW: 1500 },
    { key: "flatbed", wages: 60, noBen: true, setupHrs: 0.5, pcsPerHr: 600, pcsPerHrDW: 300 },
  ],
  wasteNormal: 1.05,
  wasteSmall: 1.2,
  smallPriceX: 1.2,
  smallRun: { light: 25, heavy: 40, rule: "grade" },
  printMaterialPct: 5,
  printSetupMinPerColour: 15,
  inkPerMSF: 10,
  padCustomSetup: 100,
  stripPerPc: 0.04,
  bandPerPc: 0.02,
};

const ctxWith = (rates: object = {}, fail = false) =>
  contextOn(
    zzBoard(fail),
    { boxes: { ...RATES, ...rates } },
    { benefits: NO_BENEFITS, oversPct: 3, usdSell: 1.25, nearBreakPct: 15 },
  );
const ctx = ctxWith();
const R = boxesRates(RATES);
const C_SW = boardSpec();
const C_DW = boardSpec({ wall: "DW", flute: "BC" });

/** Every box style at `at`'s rates, on single wall C flute. */
const stylesAt = (at: typeof ctx) => {
  const start = { board: C_SW };
  return {
    slotted: quoting(slottedEngine, at, start),
    pad: quoting(padEngine, at, start),
    tray: quoting(trayEngine, at, start),
    wrap: quoting(wrapEngine, at, start),
    diecut: quoting(diecutEngine, at, start),
    specialty: quoting(specialtyEngine, at, start),
  };
};
const { slotted, pad, tray, wrap, diecut, specialty } = stylesAt(ctx);
const geometry = (inp: BoxesInputs) => boxGeometry(inp, R, ctx.settings, "");
/** A sheet typed by hand, with the default overs. */
const typedSheet = (sheetW: number, sheetL: number, up: number) => ({
  orderSheets: [{ auto: false, sheetW, sheetL, up, oversPct: null }] as never,
});
const STOCK_48_80 = { mode: "stock", stockW: 48, stockL: 80 } as const;
const CUSTOM_48_80 = { ...STOCK_48_80, mode: "custom" } as const;

describe("blank sizes from inside sizes and the flute allowances", () => {
  // C flute: length and width +3/16, depth +3/8, caliper 5/32.
  it("RSC 12 × 9 × 13 ID, glue tab 1 5/8", () => {
    // l = 1.625 + 2(12 3/16) + 2(9 3/16) − 5/32 (the closing panel a caliper short) = 44 7/32;
    // w = (13 + 3/8) + 2 × (9 3/16)/2 = 22 9/16
    expect(geometry(slotted.inputs({ L: 12, W: 9, D: 13, glueTab: 1.625 })).blank).toMatchObject(
      near({ l: 44.21875, w: 22.5625 }),
    );
  });
  it("HSC has one flap and one depth score; FOL full-width flaps; a sleeve neither", () => {
    const w = (flaps: BoxesInputs["flaps"]) => geometry(slotted.inputs({ flaps })).blank.w;
    expect(w("HSC")).toBeCloseTo(13 + 0.1875 + 9.1875 / 2, 9);
    expect(w("FOL")).toBeCloseTo(13.375 + 2 * 9.1875, 9);
    expect(w("SLEEVE")).toBeCloseTo(13, 9);
  });
  it("OD converts with 2 calipers on L and W and the flap layers on D, giving the same blank", () => {
    const g = geometry(slotted.inputs());
    const od = { L: 12.3125, W: 9.3125, D: 13.625 };
    expect(g.dims?.od).toEqual(od);
    expect(geometry(slotted.inputs({ dimsAre: "OD", ...od })).blank).toMatchObject(
      near({ w: g.blank.w, l: g.blank.l }),
    );
  });
  it("double wall picks the DW type and the BC allowances", () => {
    const inp = slotted.inputs({ board: C_DW });
    expect(inp.boxType).toBe("dw-rsc");
    // BC: +1/4 on L and W, +1/2 on D; the closing panel a 1/4 caliper short
    expect(geometry(inp).blank.l).toBeCloseTo(1.625 + 2 * 12.25 + 2 * 9.25 - 0.25, 9);
  });
  it("tray: base plus a side of depth all round, half the depth allowance on each side", () => {
    // 16 × 12 × 3: (16 3/16) + 2(3 3/16) by (12 3/16) + 2(3 3/16)
    expect(geometry(tray.inputs()).blank).toMatchObject(near({ l: 22.5625, w: 18.5625 }));
  });
  it("5-panel wrap: W | L | W | L | W around, D + 2W across", () => {
    // 16 × 12 × 4: 2(16 3/16) + 3(12 3/16) = 68 15/16; (4 3/8) + 2(12 3/16) = 28 3/4
    expect(geometry(wrap.inputs()).blank).toMatchObject(near({ l: 68.9375, w: 28.75 }));
  });
  it("specialty uses the jumbo.xlsm formulas", () => {
    const inp = quoting(specialtyEngine, ctx).inputs({ L: 12, W: 9, D: 13 });
    // two piece: l = (L + W) × 2 + 2 7/8 + 1 1/2, w = W + D + 1/2
    expect(geometry(inp).blank).toMatchObject(near({ l: 42 + 4.375, w: 22.5 }));
  });
});

describe("a flute the allowance table doesn't have", () => {
  const A_FLUTE = { ...C_SW, flute: "A" };
  const warned = (board: BoardSpec, at = slotted) =>
    at.price({ board }).warnings.filter((w) => w.includes("isn't in the flute allowances"));
  it("warns that another's is used, until it is added on Quoting rates", () => {
    expect(warned(A_FLUTE)).toEqual([expect.stringMatching(/^A flute .* uses C's/)]);
    expect(warned(C_SW)).toEqual([]);
    const added = ctxWith({ allow: { A: { l: 0.25, w: 0.25, d: 0.5, cal: 0.19 } } });
    expect(warned(A_FLUTE, stylesAt(added).slotted)).toEqual([]);
  });
  it("reads a double wall flute either way round", () => {
    expect(warned({ ...C_DW, flute: "CB" })).toEqual([]);
  });
});

describe("corrugator scores and slotter panels (order only)", () => {
  it("RSC: flap – depth – flap rounded on the running total; glue tab | W | L | W | L", () => {
    // flaps 4 19/32 round to 4 5/8 at the first score; the parts still add to 22 9/16
    // The tab joins a width panel; the closing length panel is 5/32 short, 44 7/32 rounding
    // to 44 1/4 at the end, so it is 12 1/16.
    expect(geometry(slotted.inputs()).scores).toMatchObject({
      corrugator: [4.625, 13.375, 4.5625],
      panels: [1.625, 9.1875, 12.1875, 9.1875, 12.0625],
      length: 44.25,
    });
  });
  it("the closing panel is short only when there is a glue tab", () => {
    const g = geometry(slotted.inputs({ glueTab: 0 }));
    expect(g.blank.l).toBeCloseTo(2 * 12.1875 + 2 * 9.1875, 9);
  });
  it("die cuts have none: the die makes the scores", () => {
    expect(geometry(diecutEngine.defaults(ctx)).scores).toBeNull();
  });
  it("toSpec puts the blank, scores and panels in the job notes and on the ordered sheet", () => {
    const inp = slotted.inputs({ machines: { aopack: true } });
    const spec = slotted.spec(inp, 1);
    expect(spec.jobNotes).toContain(
      "Blank to order 22.5625 × 44.25 in · corrugator scores 4.625 – 13.375 – 4.5625",
    );
    expect(spec.jobNotes).toContain(
      "Slotter panels: 1.625 | 9.1875 | 12.1875 | 9.1875 | 12.0625 in (glue tab | W | L | W | L)",
    );
    expect(spec.sheets[0]?.scores).toBe("4.625 – 13.375 – 4.5625");
    expect(spec.route).toEqual([
      {
        machineKey: "aopack",
        label: "AOpack",
        setupMinutes: 30,
        runPerHour: 500,
        basis: "pieces",
        operators: 1,
        machineCode: "ZZAO",
      },
    ]);
    // the scores never reach the quote's columns
    expect(slotted.column(inp, 1).orderSheets[0]?.scores).toBeUndefined();
  });
});

describe("scores set by hand on the quote (score editor)", () => {
  // The worked-out RSC scores (above): mill 4.625 – 13.375 – 4.5625, cross
  // 1.625 | 9.1875 | 12.1875 | 9.1875 | 12.0625 on a 22.5625 × 44.25 blank.
  const override = {
    mill: [4.625, 6.6875, 6.6875, 4.5625],
    cross: [1.625, 9.1875, 12.1875, 9.1875, 12.0625],
    reverse: [2, 4],
  };

  it("one that does not decode is dropped, not half read", () => {
    for (const scoreOverride of [{ mill: [4, -1], cross: [], reverse: [] }, "4 – 13 – 4"])
      expect(slotted.read({ scoreOverride })).not.toHaveProperty("scoreOverride");
  });
  it("survives a save and takes the place of the worked-out scores", () => {
    const inp = slotted.inputs({ scoreOverride: override });
    expect(inp.scoreOverride).toEqual(override);
    const g = geometry(inp);
    expect(g.scores).toMatchObject({
      corrugator: override.mill,
      panels: override.cross,
      reverse: [2, 4],
      manual: true,
    });
    expect(g.workedOutScores?.corrugator).toEqual([4.625, 13.375, 4.5625]);
    expect(slotted.calc(inp).warnings.join(" ")).not.toContain("set by hand");
  });
  it("warns, and keeps them, when the sizes change and they no longer add up", () => {
    const inp = slotted.inputs({ D: 14, scoreOverride: override });
    expect(geometry(inp).scores?.corrugator).toEqual(override.mill);
    expect(slotted.calc(inp).warnings).toContain(
      "The scores set by hand add up to 22.5625 × 44.25 in, not the blank's 23.5625 × 44.25 in: edit the scores, or go back to the worked-out ones.",
    );
  });
  it("toSpec hands them to the item as set, with the reverse score lines", () => {
    const inp = slotted.inputs({ machines: { aopack: true }, scoreOverride: override });
    const spec = slotted.spec(inp, 1);
    expect(spec.scores).toEqual({ ...override, manual: true });
    expect(spec.sheets[0]?.scores).toBe("4.625 – 6.6875 – 6.6875 – 4.5625");
    expect(spec.jobNotes).toContain(
      "Cross scores (set on the quote): 1.625 | 9.1875 | 12.1875 | 9.1875 | 12.0625 in · reverse score lines 2, 4",
    );
  });
  it("reverse lines past the cross scores are dropped", () => {
    const inp = slotted.inputs({
      scoreOverride: { ...override, cross: [22.125, 22.125], reverse: [1, 3] },
    });
    expect(geometry(inp).scores?.reverse).toEqual([1]);
  });
});

describe("the blank's size set by hand on the quote (Change sheet size)", () => {
  // Worked out: 22.5625 × 44.25, mill scores 4.625 – 13.375 – 4.5625 (above).
  const size = { width: 23, length: 44.25 };

  it("a quote saved before has none; one that does not decode is dropped", () => {
    expect(geometry(slotted.inputs()).blank.manual).toBeUndefined();
    for (const patch of [
      {},
      { blankOverride: { width: -1, length: 44 } },
      { blankOverride: "23 × 44" },
    ])
      expect(slotted.read(patch)).not.toHaveProperty("blankOverride");
  });
  it("replaces the worked-out blank for the sheet, costing and scores check", () => {
    const g = geometry(slotted.inputs({ blankOverride: size }));
    expect(g.blank).toMatchObject({ w: 23, l: 44.25, manual: near({ w: 22.5625 }, 1) });
    expect(g.sqftBlank).toBeCloseTo((23 * 44.25) / 144, 9);
    expect(g.orderLine).toMatchObject({ sheetW: 23, sheetL: 44.25 });
    expect(g.scores).toMatchObject({
      width: 23,
      length: 44.25,
      blankManual: true,
      // The worked-out scores stay, on the worked-out blank.
      corrugator: [4.625, 13.375, 4.5625],
    });
    expect(g.workedOutScores).toMatchObject({ width: 22.5625, blankManual: false });
  });
  it("warns when the scores no longer add up to it", () => {
    expect(slotted.price({ blankOverride: size }).warnings).toContain(
      "Mill scores total 22.5625 in, blank width is now 23 in: edit the scores, or reset the sheet size to the calculated one.",
    );
    const fitted = slotted.price({
      blankOverride: size,
      scoreOverride: { mill: [4.625, 13.8125, 4.5625], cross: [], reverse: [] },
    });
    expect(fitted.warnings.join(" ")).not.toContain("is now");
  });
  it("only a box whose scores are worked out takes it", () => {
    expect(geometry(pad.inputs({ blankOverride: size })).blank.manual).toBeUndefined();
  });
  it("toSpec gives the item that blank, marked manual, with a note of the worked-out one", () => {
    const spec = slotted.spec(
      slotted.inputs({ machines: { aopack: true }, blankOverride: size }),
      1,
    );
    expect(spec).toMatchObject({ blankWidthIn: 23, blankLengthIn: 44.25, blankManual: true });
    expect(spec.jobNotes.join("\n")).toContain(
      "Blank 23 × 44.25 in (set by hand on the quote; calculated 22.5625 × 44.25)",
    );
    expect(spec.jobNotes).toContain(
      "Blank to order 23 × 44.25 in · corrugator scores 4.625 – 13.375 – 4.5625",
    );
  });
  it("adds nothing to the quote's history when no size is set", () => {
    expect(blankOverrideChange({}, {})).toBeNull();
  });
});

describe("number up on a sheet", () => {
  it("pads: 11 × 11 on 48 × 80 is 28 up (4 × 7), 11.8% trim; the custom sheet is 44 × 77", () => {
    const inp = pad.inputs({ padSheet: STOCK_48_80 });
    const g = geometry(inp);
    expect(g.layout).toMatchObject({
      up: 28,
      cols: 4,
      rows: 7,
      custom: { sheetW: 44, sheetL: 77 },
      ...near({ trimPct: (1 - (28 * 121) / 3840) * 100 }),
    });
    expect(g.orderLine).toMatchObject({ sheetW: 48, sheetL: 80, up: 28 });
    // 1,000 pads ÷ 28 = 36 sheets, + 3% overs = 38
    expect(pad.column(inp).orderSheets[0]).toMatchObject({ sheetsNet: 36, sheets: 38 });
  });
  it("die cut mailer from inside sizes: l = 2W' + 3D' + 1, w = L' + 4D' + 1.5", () => {
    const g = geometry(diecut.inputs({ dcShape: "mailer", L: 10, W: 8, D: 3 }));
    // L' 10 3/16, W' 8 3/16, D' 3 3/16
    expect(g.blank).toMatchObject(
      near({ l: 2 * 8.1875 + 3 * 3.1875 + 1, w: 10.1875 + 4 * 3.1875 + 1.5 }),
    );
  });
});

describe("the sheet a won quote hands the job (rl-erp toJob materials)", () => {
  it("pads: columns × rows on the stock sheet, or the custom sheet", () => {
    const stock = pad.spec(pad.inputs({ padSheet: STOCK_48_80 }));
    expect(stock).toMatchObject({
      numberUp: 28,
      layout: { across: 4, along: 7, turned: false },
      orderedSheet: { widthIn: 48, lengthIn: 80, custom: false },
    });
    expect(stock.glueFlapIn).toBeUndefined();
    expect(pad.spec(pad.inputs({ padSheet: CUSTOM_48_80 }))).toMatchObject({
      layout: { across: 4, along: 7 },
      orderedSheet: { widthIn: 44, lengthIn: 77, custom: true },
    });
    // Laid turned: the 12" length runs across the 48" width, 4 × 3.
    expect(pad.spec(pad.inputs({ padSheet: STOCK_48_80, L: 12, W: 25 }))).toMatchObject({
      numberUp: 12,
      layout: { across: 4, along: 3, turned: true },
    });
  });
  it("slotted: the blank ordered to size, no layout, the glue tab and how it is closed", () => {
    const spec = slotted.spec(slotted.inputs());
    expect(spec.layout).toBeUndefined();
    expect(spec.orderedSheet).toEqual({
      widthIn: spec.blankWidthIn,
      lengthIn: spec.blankLengthIn,
      custom: true,
    });
    expect(spec).toMatchObject({ glueFlapIn: 1.625, closure: "glue" });
    const unglued = slotted.spec(slotted.inputs({ machines: { aopack: true } }));
    expect([unglued.glueFlapIn, unglued.closure]).toEqual([1.625, undefined]);
  });
  it("keeps the ordered sheet off the customer's description", () => {
    const { lines } = slotted.describe(slotted.inputs(typedSheet(80, 100, 2)));
    expect(lines.some((l) => /sheet|\bup\b|80 × 100/i.test(l))).toBe(false);
  });
});

describe("a full price column", () => {
  // RSC ordered on a 36 × 48 sheet, 1 up: 12 sq ft a box. AOpack only. 30% GP.
  const inp = slotted.inputs({
    machines: { aopack: true },
    ...typedSheet(36, 48, 1),
    columns: qty(100, 1000),
    gpPct: 30,
  });

  it("1,000 boxes", () => {
    // 12,000 sq ft = 12 MSF → $600/MSF. Material 600 × 12 / 1000 × 1.05 = 7.56.
    // AOpack $100/hr ÷ 500 = 0.20/box; set-up 0.5 h × $100 = $50 ÷ 1,000 = 0.05.
    // Cost 7.81; price 7.81 ÷ 0.7 = 11.157142…; labour 0.5 + 1000/500 = 2.5 h.
    const big = slotted.column(inp, 1);
    expect(big).toMatchObject({
      ...near({ costPerPc: 7.81, pricePerPc: 7.81 / 0.7, labourHrs: 2.5 }),
      ...near({ total: (7.81 / 0.7) * 1000 }, 6),
      values: {
        perMSF: 600,
        ...near({ material: 7.56, m_aopack: 0.2, setup: 0.05, usd: 7.81 / 0.7 / 1.25 }),
      },
    });
    // 1,000 sheets + 3% overs
    expect(big.orderSheets[0]).toMatchObject({ sheetsNet: 1000, sheets: 1030 });
  });
  it("100 boxes is a small run", () => {
    // 1,200 sq ft < 5,000: the supplier's own small-order price, $600 and a $25 set-up; waste 1.2;
    // material 600 × 12 / 1000 × 1.2 + 25 ÷ 100 = 8.89; handling (32 ECT = heavy) $40 ÷ 100 = 0.40;
    // set-up $50 × 1.25 ÷ 100 = 0.625; AOpack 0.20. Cost 10.115.
    expect(slotted.column(inp)).toMatchObject({
      ...near({ costPerPc: 10.115 }),
      values: near({ material: 8.89, handling: 0.4, setup: 0.625 }),
    });
  });
  it("printing: set-up per colour, ink by coverage, % of material on the price, plates one-time", () => {
    const p = slotted.calc({
      ...inp,
      machines: { aopack: true, jumboprint: true },
      print: { colours: 2, coverage: 50, plateCost: 300 },
    });
    // Jumbo printing $120/hr (ink $/hr dropped) ÷ 600 = 0.20; set-up 2 × 15 min = 0.5 h × 120 = 60.
    // ink 12 / 1000 × $10 × 2 colours × 50% = 0.12
    const cost = 7.56 + 0.2 + 0.2 + 0.12 + (50 + 60) / 1000;
    expect(p.columns[1]).toMatchObject({
      ...near({ costPerPc: cost, pricePerPc: cost / 0.7 + 7.56 * 0.05 }),
      values: near({ m_jumboprint: 0.2, ink: 0.12 }),
    });
    expect(p.oneTime).toEqual([
      { key: "plates", label: "Printing plates", amount: 300, kind: "plates" },
    ]);
  });
  it("gluing is × difficulty", () => {
    const glued = slotted.column({ ...inp, machines: { gluing: true }, difficulty: 3 }, 1);
    expect(glued.values.m_gluing).toBeCloseTo((60 / 600) * 3, 9);
  });
  it("a break can have its own gross profit; the others keep the quote's", () => {
    const { columns } = slotted.calc({ ...inp, gpByCol: { q1000: 40 } });
    expect(columns).toMatchObject([
      { values: { gp: 30 }, ...near({ pricePerPc: 10.115 / 0.7 }) },
      { values: { gp: 40 }, ...near({ pricePerPc: 7.81 / 0.6, marginPct: 40 }) },
    ]);
    expect(columns.map((c) => c.gpPct)).toEqual(columns.map((c) => c.values.gp));
  });
  it("per-break gross profits survive a save and are clamped like the quote's", () => {
    const n = slotted.read({ ...inp, gpByCol: { q100: "35", q1000: 120, x: "no" } });
    expect(n.gpByCol).toEqual({ q100: 35, q1000: 95 });
  });
});

describe("ink colours", () => {
  const styles = { slotted, diecut };
  const printed = (print: unknown, style: keyof typeof styles = "slotted") =>
    styles[style].read({
      machines: { aopack: true, jumboprint: true },
      dcPrinted: true,
      columns: qty(100, 1000),
      print,
    });
  const count = { colours: 3, coverage: 50, plateCost: 300 };
  const named = {
    ...count,
    inks: [
      { name: "Black", kind: "stock" },
      { name: "PMS 186 red", kind: "custom", swatch: "#C8102E" },
      { name: "", kind: "custom" },
    ],
  };
  const charging40 = stylesAt(ctxWith({ customInkSetup: 40 })).slotted;

  it("a count reads as it was saved, with no list of colours", () => {
    expect(printed(count).print).toEqual(count);
    // The list as the editor keeps it when nothing is said about any colour.
    const blank = { name: "", kind: "stock" };
    expect(printed({ ...count, inks: [blank, blank, blank] }).print).toEqual(count);
    expect(printInks(printed(count).print)).toEqual([blank, blank, blank]);
  });
  it("the list is the number of colours, whatever the count says, up to 6", () => {
    expect(printed({ ...named, colours: 1 }).print.colours).toBe(3);
    const ink = { name: "Black", kind: "stock" };
    expect(printed({ ...count, inks: Array(9).fill(ink) }).print).toMatchObject({ colours: 6 });
    expect(printed({ ...count, inks: "x" }).print).toEqual(count);
    expect(printed({ ...count, inks: [{ name: 4, kind: "x", swatch: "red" }] }).print).toEqual({
      ...count,
      colours: 1,
    });
  });
  it.each(["slotted", "diecut"] as const)(
    "named colours price exactly as the same number of unnamed ones while the rate is 0: %s",
    (style) => {
      const a = styles[style].calc(printed(count, style));
      const b = styles[style].calc(printed(named, style));
      expect(b.columns).toEqual(a.columns);
      expect(b.oneTime).toEqual(a.oneTime);
      expect(b.rows.map((r) => r.key)).toEqual(a.rows.map((r) => r.key));
    },
  );
  it("the rate charges each custom ink once, spread over the run before margin", () => {
    const base = slotted.calc(printed(named));
    const r = charging40.calc(printed(named));
    // 2 custom inks × $40 = $80: $0.80 a box on 100 (no small-run multiplier), $0.08 on 1,000.
    for (const [i, each] of [0.8, 0.08].entries()) {
      const was = base.columns[i]!;
      const gp = Number(was.values.gp) / 100;
      expect(r.columns[i]).toMatchObject({
        ...near({
          costPerPc: was.costPerPc + each,
          pricePerPc: was.pricePerPc + each / (1 - gp),
        }),
        values: {
          ...near({ customInk: each }, 12),
          setup: was.values.setup,
          ...near({ production: Number(was.values.production) + each }),
        },
      });
    }
    expect(r.rows.find((x) => x.key === "customInk")?.label).toBe("Custom ink set-up (2 × $40.00)");
  });
  it("the rate leaves stock inks, a count and an unprinted box alone", () => {
    const stock = { ...count, inks: named.inks.map((k) => ({ ...k, kind: "stock" })) };
    const plain = { ...printed(named), machines: { aopack: true } };
    for (const inp of [printed(count), printed(stock), plain]) {
      expect(charging40.calc(inp)).toEqual(slotted.calc(inp));
    }
  });
  it("the quote and the item name them", () => {
    const unnamed = slotted.describe(printed(count));
    expect(unnamed.lines).toContain("Printed 3 colours, 50% coverage");
    expect(unnamed.inks).toBeUndefined();
    const inp = printed(named);
    expect(slotted.describe(inp).lines).toContain(
      "Printed 3 colours: Black, PMS 186 red and 1 more (50% coverage)",
    );
    expect(slotted.calc(inp).rows.map((r) => r.label)).toContain(
      "Jumbo printing (3 colours: Black, PMS 186 red and 1 more)",
    );
    const draft = slotted.spec(inp, 1);
    expect(draft.route.map((r) => r.label)).toContain(
      "Jumbo printing: 3 colours (Black, PMS 186 red and 1 more)",
    );
    expect(itemColours(draft.colours, draft.inks)).toEqual(["Black", "PMS 186 red", "Colour 3"]);
    expect(jobPrintText(draft.colours, draft.inks)).toBe(
      "3 colours: Black, PMS 186 red (custom ink), Colour 3 (custom ink)",
    );
    expect(jobPrintText(1)).toBe("1 colour");
    expect(itemColoursText(["Black", "Colour 2"])).toBe("2 colours: Black and 1 more");
    expect(itemColoursText(itemColours(2))).toBe("2 colours");
  });
  it("a comma in a name does not read as two colours", () => {
    expect(itemColours(1, [{ name: " Red, warm ", kind: "stock" }])).toEqual(["Red warm"]);
  });
});

describe("board", () => {
  it("a board the books cannot price warns and takes the manual $/MSF", () => {
    const failing = stylesAt(ctxWith({}, true)).slotted;
    const res = failing.price();
    expect(res.warnings.some((w) => w.includes("No ZZ book sells it"))).toBe(true);
    expect(res.columns[0]?.values.perMSF).toBe(0);
    // The board is left out of cost, so every break is marked unpriced (the server refuses it).
    expect(res.columns.length).toBeGreaterThan(0);
    expect(res.columns.every((c) => c.unpriced?.includes("No ZZ book sells it"))).toBe(true);
    const manual = failing.calc({ ...failing.inputs(), msfOverride: 450 });
    expect(manual.columns.every((c) => c.unpriced === undefined)).toBe(true);
    expect(manual.columns[3]?.values.perMSF).toBe(450);
    expect(manual.warnings.some((w) => w.startsWith("No board price"))).toBe(false);
  });
  it("offers the quantity that reaches the next tier when it is within the near-break %", () => {
    const res = slotted.price({
      machines: { aopack: true },
      ...typedSheet(36, 48, 1),
      columns: qty(1500),
    });
    // 1,500 × 12 = 18 MSF, 10% short of 20 MSF → 20,000 ÷ 12 = 1,667 boxes
    expect(res.nearBreaks).toMatchObject([{ qty: 1667 }]);
    expect(res.nearBreaks[0]?.pricePerPc).toBeLessThan(res.columns[0]?.pricePerPc ?? 0);
  });
});

describe("columns by total sq ft", () => {
  it("brackets work out the boxes, with a small-run column on the actual sheet", () => {
    const res = quoting(specialtyEngine, ctx).price({
      boxType: "manual",
      L: 48,
      W: 36,
      actualW: 48,
      actualL: 72,
      perSheet: 2,
      machines: {},
      columns: { mode: "sqft", values: [6000, 24000], small: { show: true, qty: 50 } },
    });
    expect(res.columns.map((c) => [c.key, c.qty])).toEqual([
      ["small", 50],
      ["s6000", 500], // 6,000 ÷ 12 sq ft
      ["s24000", 2000],
    ]);
    // small run: 48 × 72 ÷ 2 = 12 sq ft; 50 boxes → 25 sheets + 3% = 26
    expect(res.columns[0]?.orderSheets[0]).toMatchObject({
      key: "small",
      sheetsNet: 25,
      sheets: 26,
    });
    expect(res.columns[2]?.values.perMSF).toBe(500);
  });
});

describe("route order (round 22): cut and print first, glue last", () => {
  const steps = (style: typeof slotted, patch: Partial<BoxesInputs>) =>
    style.spec(style.inputs(patch)).route.map((r) => r.machineKey);
  it("prints on the Jumbo before gluing, though the rate table lists gluing first", () => {
    expect(steps(slotted, { machines: { gluing: true, jumboprint: true } })).toEqual([
      "jumboprint",
      "gluing",
    ]);
  });
  it("keeps stripping right after the flatbed, and glues last", () => {
    expect(
      steps(diecut, { dcMachine: "flatbed", stripDiff: 2, machines: { gluing: true } }),
    ).toEqual(["flatbed", "stripping", "gluing"]);
  });
  it("warns of a ticked machine with no rate, and offers a tray the guillotine and slitter", () => {
    expect(BOX_STYLES.tray.machineKeys).toEqual(
      expect.arrayContaining(["guillotine", "slitter", "aopack", "jumbo", "stapling"]),
    );
    const noRate = stylesAt(ctxWith({ machines: [{ key: "stapling", wages: 0, hydro: 0 }] }));
    const warned = (machines: Record<string, boolean>) =>
      noRate.tray.price({ machines }).warnings.filter((w) => w.includes("no rate yet"));
    expect(warned({ aopack: true, stapling: true })).toEqual([
      "Stapling has no rate yet, so the price leaves it out: enter its wage and speed on Quoting rates, under Boxes.",
    ]);
    expect(warned({ aopack: true, tbd: true })).toEqual([]);
  });
  it("puts a machine the floor order does not list after the others", () => {
    const zzfold = { key: "zzfold", label: "ZZ folder", wages: 10, setupHrs: 0, pcsPerHr: 100 };
    const at = stylesAt(ctxWith({ machines: [zzfold, ...RATES.machines] }));
    expect(steps(at.slotted, { machines: { zzfold: true, aopack: true } })).toEqual([
      "aopack",
      "zzfold",
    ]);
  });
});

describe("specialty boxes sized by formula", () => {
  const sum = (parts: ReadonlyArray<number>) => parts.reduce((x, y) => x + y, 0);
  const specOf = (patch: Partial<BoxesInputs>) => specialty.spec(specialty.inputs(patch));

  it("scores both pieces of a two piece box, adding up to the blank it is quoted on", () => {
    const spec = specOf({ boxType: "two-piece", L: 12.25, W: 9, D: 13.125 });
    expect(spec).toMatchObject({ blankWidthIn: 22.625, blankLengthIn: 46.875 });
    const { mill = [], cross = [] } = spec.scores ?? {};
    // A flap of half the width panel each side of the depth.
    expect(mill).toHaveLength(3);
    expect(sum(mill)).toBe(22.625);
    expect(mill[1]).toBeGreaterThan(13.125);
    // Glue tab, width and length panel, twice over.
    expect(cross).toHaveLength(6);
    expect(sum(cross)).toBe(46.875);
    expect(cross[0]).toBe(1.5);
    expect(cross[1]).toBeGreaterThan(9);
    expect(cross[2]).toBeGreaterThan(12.25);
    // One blank is the whole box: a style counting two pieces must not order it twice.
    expect(spec.piecesPerUnit).toBe(1);
    expect(spec.floorNotes?.join()).toContain("cut apart at 23.4375 in");
  });

  it("scores one piece of a two piece box quoted on two sheets", () => {
    const spec = specOf({ boxType: "two-piece", L: 12.25, W: 9, D: 13.125, twoSheets: true });
    expect(spec.scores?.cross).toHaveLength(3);
    expect(sum(spec.scores?.cross ?? [])).toBeCloseTo(spec.blankLengthIn, 1);
    expect(spec.piecesPerUnit).toBe(2);
  });

  it("scores a full overlap top on a regular slotted bottom", () => {
    const spec = specOf({ boxType: "dw-fol-rsc", L: 20, W: 12, D: 10 });
    const { mill = [], cross = [] } = spec.scores ?? {};
    expect(sum(mill)).toBeCloseTo(spec.blankWidthIn, 1);
    expect(mill[0]).toBeCloseTo((mill[2] ?? 0) * 2, 0);
    expect(cross).toHaveLength(5);
    expect(sum(cross)).toBeCloseTo(spec.blankLengthIn, 1);
  });
});

describe("specialty small runs (round 24)", () => {
  it("new quotes start with no small-run sheet, so small runs use the blank", () => {
    const d = specialtyEngine.defaults(ctx);
    expect(d.perSheet).toBe(1);
    expect(specialty.calc({ ...d, board: C_SW }).warnings).toContain(
      "No actual sheet size for small runs: using the calculated blank.",
    );
  });
  it("warns when the typed small-run sheet is smaller than the blank", () => {
    // Two piece 12 1/4 × 9 × 13 1/8: blank (12 1/4 + 9) × 2 + 4 3/8 = 46 7/8 by 9 + 13 1/8 + 1/2
    // = 22 5/8, 7.3649 sq ft. A 24 × 24 sheet, 1 per sheet, is 4 sq ft a box.
    const inp = specialty.inputs({ actualW: 24, actualL: 24, perSheet: 1 });
    expect(specialty.calc(inp).warnings).toContain(
      "The small-run sheet (24 × 24, 1 per sheet = 4 sq ft a box) is smaller than the blank (7.36 sq ft): check the actual sheet size.",
    );
    // A sheet within 2% of the blank, or bigger, is fine.
    const ok = specialty.calc({ ...inp, actualW: 22.625, actualL: 46 });
    expect(ok.warnings.some((w) => w.startsWith("The small-run sheet"))).toBe(false);
  });
  it("prices a big box's small run above its larger run again", () => {
    const { columns } = specialty.price({
      boxType: "dw-fol-rsc",
      L: 36.625,
      W: 20.125,
      D: 28.9375,
      columns: qty(100, 500),
    });
    expect(columns[0]!.pricePerPc).toBeGreaterThan(columns[1]!.pricePerPc);
  });
});

describe("pads and die cut", () => {
  it("prices the custom sheet as an alternative when it is cheaper", () => {
    // 10 × 10 on 48 × 80: 32 up with 16.7% trim; a 40 × 80 sheet has none.
    const res = pad.price({ padSheet: STOCK_48_80, L: 10, W: 10, columns: qty(1000, 50000) });
    const alt = res.alternatives[0];
    expect(alt?.patch).toEqual({ padSheet: CUSTOM_48_80 });
    expect(alt?.pricePerPc.q50000).toBeLessThan(res.columns[1]?.pricePerPc ?? 0);
  });
  it("count & band adds a flat amount to the price", () => {
    const inp = pad.inputs();
    const a = pad.column(inp).pricePerPc;
    const b = pad.column({ ...inp, band: true }).pricePerPc;
    expect(b - a).toBeCloseTo(0.02, 9);
  });
  it("die cut: cutter per sheet ÷ up, a new die is one-time with or without its number, an existing die is free", () => {
    const inp = diecut.inputs({
      die: { cost: 800, number: "" },
      dieSheet: { ...newDieSheet(), across: 4, along: 4 },
    });
    const res = diecut.calc(inp);
    // rotary $150/hr total ÷ 3,000 sheets/hr ÷ 16 up
    expect(res.columns[0]?.values.m_rotary).toBeCloseTo(150 / 3000 / 16, 12);
    expect(res.oneTime).toEqual([{ key: "die", label: "Cutting die", amount: 800, kind: "die" }]);
    // A new die whose number is known already: named, billed, and on the job.
    const numbered = { ...inp, die: { cost: 800, number: "ZZ-D12" } };
    const billed = diecut.calc(numbered);
    expect(billed.oneTime).toEqual(res.oneTime);
    expect(billed.columns).toEqual(res.columns);
    const made = diecut.spec(numbered);
    expect(made.dieRef).toBe("ZZ-D12");
    expect(made.jobNotes).toContainEqual(expect.stringMatching(/^Die: ZZ-D12, new die needed/));
    const customerSees = (die: typeof numbered.die) =>
      diecut.describe({ ...inp, die }).lines.join(" ");
    expect(customerSees(numbered.die)).not.toContain("existing cutting die");
    // The number alone is a die there already is.
    const existing = { cost: 0, number: "ZZ-D12" };
    expect(diecut.calc({ ...inp, die: existing }).oneTime).toEqual([]);
    expect(customerSees(existing)).toContain("Uses your existing cutting die");
    const spec = diecut.spec(inp);
    expect(spec).toMatchObject({ dieCut: true, numberUp: 16, style: "Die cut" });
    expect(spec.route[0]).toMatchObject({
      machineKey: "rotary",
      basis: "sheets",
      runPerHour: 3000,
    });
  });
  it("flatbed on double wall runs at the DW speed and adds hand stripping", () => {
    const inp = diecut.inputs({
      board: { ...C_DW, grade: "ECT48" },
      dcMachine: "flatbed",
      stripDiff: 2,
    });
    expect(diecut.column(inp).values).toMatchObject(
      near({ m_flatbed: 60 / 300 / inp.orderSheets[0]!.up, strip: 0.08 }, 12),
    );
  });
});

describe("normalize", () => {
  it("is tolerant: junk takes the style's defaults", () => {
    const junk = { L: "abc", flaps: "XYZ", machines: { ritesize: true }, columns: null };
    expect(slottedEngine.normalize(junk, ctx)).toMatchObject({
      L: 12,
      flaps: "RSC",
      machines: { aopack: true },
      columns: { mode: "qty" },
    });
  });
  it("describes the box with both sizes", () => {
    expect(slotted.describe(slotted.inputs())).toMatchObject({
      title: "SW RSC 12 × 9 × 13 ID",
      lines: expect.objectContaining({
        0: "SW RSC · 12 × 9 × 13 in ID (outside 12.3125 × 9.3125 × 13.625)",
      }),
      dimsAre: "ID",
    });
  });
});

describe("pallets and trucks", () => {
  // Made-up pallet rates: 40 × 48 pallet, 2 in overhang, 30 in stack, 98 × 636 trailer.
  const pallets = ctxWith({ palletLoadHeightIn: 30 });
  const on = stylesAt(pallets);
  // RSC on C flute (allowances 3/16, 3/16, 3/8; caliper 5/32): panels L 12 3/16, W 8 13/16,
  // depth 13 3/16 and flaps 4 13/32, so the blank is 22 × 43 15/32. Glued, it ships knocked
  // down: 22 × (12 3/16 + 8 13/16) = 22 × 21, two calipers (5/16 in) thick.
  const LUKE = { board: C_SW, L: 12, W: 8.625, D: 12.8125, columns: qty(1000, 5000, 20000) };
  const box = quoting(slottedEngine, pallets, LUKE);
  const freight = (patch: Partial<BoxesInputs["freight"]>) => ({
    freight: { ...slottedEngine.defaults(pallets).freight, ...patch },
  });
  const perPiece = (patch: Partial<BoxesInputs["freight"]>) =>
    box.price(freight(patch)).columns.map((c) => c.values.freightPc);

  it("works out the quantity per pallet for a glued box, knocked down", () => {
    const r = box.price();
    // 44 × 52 of room: 2 × 2 either way; turned is 42 × 44, 1 in over each side (vs 2).
    // ⌊30 ÷ 5/16⌋ = 96 layers × 4 = 384.
    // Footprint 42 × 48: straight 2 × ⌊636 ÷ 48⌋ = 26, turned 2 × ⌊636 ÷ 42⌋ = 30.
    expect(r.pallet).toMatchObject({
      folded: true,
      load: { perLayer: 4, text: "2 × 2 turned", layers: 96 },
      perPallet: 384,
      typed: false,
      truck: { pallets: 30 },
      perTruck: 11520,
    });
    expect(r.pallet?.piece).toEqual({ w: 22, l: 21 });
    expect(summaryLine(r, "Per pallet")).toContain("384 (4 a layer, 2 × 2 turned, × 96 layers)");
    expect(summaryLine(r, "Truck")).toBe("30 pallets (2 across × 15) · 11,520 boxes a truck");
  });

  it("pallets and truck loads per column, with no truck rate", () => {
    const r = box.price();
    // ⌈1,000 ÷ 384⌉ = 3, ⌈5,000 ÷ 384⌉ = 14, ⌈20,000 ÷ 384⌉ = 53; loads ÷ 11,520.
    expect(r.columns.map((c) => c.values.pallets)).toEqual([3, 14, 53]);
    expect(r.columns.map((c) => Number(c.values.truckLoads).toFixed(4))).toEqual(
      [1000, 5000, 20000].map((boxes) => (boxes / 11520).toFixed(4)),
    );
    const shipping = r.rows.filter((x) => x.key === "pallets" || x.key === "truckLoads");
    expect(shipping.map((x) => [x.label, x.section])).toEqual([
      ["Pallets (384 per pallet)", "Shipping"],
      ["Truck loads (11,520 a truck)", undefined],
    ]);
    expect(r.columns.every((c) => c.values.freightPc === 0)).toBe(true);
  });

  it("a typed quantity per pallet wins", () => {
    const r = box.price(freight({ perPallet: 300 }));
    expect(r.pallet).toMatchObject({ typed: true, perPallet: 300, perTruck: 9000 });
    expect(r.columns.map((c) => c.values.pallets)).toEqual([4, 17, 67]);
    expect(summaryLine(r, "Per pallet")).toContain("300 (typed; worked out 384");
  });

  it("truck freight per piece from the pallets per truck, or spread over the order qty", () => {
    // $900 a truck. 1,000 and 5,000 fit one truck (11,520): 900 ÷ qty; 20,000 needs two.
    expect(perPiece({ truck: 900 })).toEqual([0.9, 0.18, 0.09]);
    // Typed 300 a pallet: 9,000 a truck, so 20,000 needs three: 2,700 ÷ 20,000.
    expect(perPiece({ truck: 900, perPallet: 300 })).toEqual([0.9, 0.18, 0.135]);
    // An order qty spreads one truck over it, whatever the column.
    expect(perPiece({ truck: 900, orderQty: 750 })).toEqual([1.2, 1.2, 1.2]);
  });

  it("the spec takes the quantity per pallet in use, and the job notes say how it ships", () => {
    const auto = box.spec(box.inputs(freight({ truck: 900 })));
    expect(auto.palletQty).toBe(384);
    expect(auto.jobNotes).toContain("Freight: truck $900.00 · 384 per pallet · 30 pallets/truck");
    expect(auto.jobNotes.some((n) => n.startsWith("Pallet: 384 (4 a layer"))).toBe(true);
    expect(box.spec(box.inputs(freight({ perPallet: 300 }))).palletQty).toBe(300);
  });

  it("a knocked-down box is not bundled unless the quote says, then rounds to whole bundles", () => {
    // 384 a pallet worked out (above). The rates' box default is none.
    const none = { bundleQty: 0, worked: 384, bundles: null, perPallet: 384 };
    expect(box.price().pallet).toMatchObject(none);
    // Bundles of 25: 15 bundles, 375. Of 15: 25 bundles, 375.
    const b25 = box.price(freight({ bundleQty: 25 }));
    expect(b25.pallet).toMatchObject({
      bundleQty: 25,
      perPallet: 375,
      bundles: 15,
      load: { perPallet: 384 },
      // Pallets and trucks follow the rounded figure: 30 pallets × 375 = 11,250 a truck.
      perTruck: 11250,
    });
    // ⌈1,000 ÷ 375⌉ = 3, ⌈5,000 ÷ 375⌉ = 14, ⌈20,000 ÷ 375⌉ = 54.
    expect(b25.columns.map((c) => c.values.pallets)).toEqual([3, 14, 54]);
    expect(summaryLine(b25, "Per pallet")).toContain(
      "375 in 15 bundles of 25 (4 a layer, 2 × 2 turned, × 96 layers = 384)",
    );
    expect(box.price(freight({ bundleQty: 15 })).pallet).toMatchObject({
      perPallet: 375,
      bundles: 25,
    });
    // The rates can bundle boxes by default.
    const bundled = quoting(
      slottedEngine,
      ctxWith({ palletLoadHeightIn: 30, bundleQtyFolded: 25 }),
    );
    expect(bundled.price(box.inputs()).pallet?.perPallet).toBe(375);
  });

  it("flat work bundles in 25s unless the quote says otherwise", () => {
    const perPallet = (fr: Partial<BoxesInputs["freight"]> = {}) =>
      on.pad.price({ freight: { ...padEngine.defaults(pallets).freight, ...fr } }).pallet
        ?.perPallet;
    // 3,072 worked out (below): 3,050 in 25s, 3,060 in 15s, 3,072 with no bundles.
    expect(perPallet()).toBe(3050);
    expect(perPallet({ bundleQty: 15 })).toBe(3060);
    expect(perPallet({ bundleQty: 0 })).toBe(3072);
  });

  it("a typed quantity per pallet stays as typed, bundled or not", () => {
    // 310 is not whole bundles of 25: kept, and says no bundle count.
    expect(box.price(freight({ perPallet: 310, bundleQty: 25 })).pallet).toMatchObject({
      typed: true,
      perPallet: 310,
      worked: 375,
      bundles: null,
    });
    const whole = box.price(freight({ perPallet: 300, bundleQty: 25 }));
    expect(whole.pallet?.bundles).toBe(12);
    expect(summaryLine(whole, "Per pallet")).toContain(
      "300 (typed; worked out 375 in 15 bundles of 25",
    );
  });

  it("the spec takes the bundle quantity", () => {
    expect(box.spec(box.inputs(freight({ bundleQty: 25 })))).toMatchObject({
      palletQty: 375,
      bundleQty: 25,
    });
    expect(box.spec(box.inputs()).bundleQty).toBeUndefined();
  });

  it("this job's pallet and stack height override the rates", () => {
    // 48 × 40: room 52 × 44, 2 × 2 straight (44 × 42, no overhang); 15 in: 48 layers.
    const r = box.price(freight({ palletW: 48, palletL: 40, loadHeight: 15 }));
    expect(r.pallet).toMatchObject({ load: { text: "2 × 2", layers: 48 }, perPallet: 192 });
  });

  it("flat work ships at the blank size, one caliper thick", () => {
    // 11 × 11: 4 × 4 in 44 × 52; ⌊30 ÷ 5/32⌋ = 192 layers = 3,072.
    expect(on.pad.price().pallet).toMatchObject({
      piece: { w: 11, l: 11 },
      folded: false,
      load: { perPallet: 3072 },
    });
    expect(on.tray.price().pallet).toMatchObject({
      piece: { w: 18.5625, l: 22.5625 },
      folded: false,
    });
    expect(on.wrap.price().pallet?.folded).toBe(false);
    expect(on.diecut.price().pallet).toMatchObject({ piece: { w: 12, l: 20 }, folded: false });
  });

  it("specialty: FOL top RSC bottom folds at (blank length − tab) ÷ 2; two-piece ships flat", () => {
    const sp = (boxType: string) =>
      quoting(specialtyEngine, pallets).read({ boxType, L: 12, W: 9, D: 13, glueTab: 2 });
    // l = (12 + 9) × 2 + 1.25 + 2 = 45.25, w = 13.5 + 13 + 0.5 = 27: folded 27 × 21 5/8.
    expect(on.specialty.calc(sp("dw-fol-rsc")).pallet).toMatchObject({
      piece: { w: 27, l: 21.625 },
      folded: true,
    });
    expect(on.specialty.calc(sp("two-piece")).pallet?.folded).toBe(false);
  });

  it("an oversize blank warns and ships one a layer", () => {
    const r = on.pad.price({ L: 60, W: 50, padSheet: CUSTOM_48_80 });
    expect(r.pallet?.load).toMatchObject({ oversize: true, perLayer: 1 });
    expect(r.warnings.some((w) => w.includes("bigger than the 40 × 48 pallet"))).toBe(true);
  });

  it("a laminated box's pieces work out no pallet", () => {
    const p = priceSlottedPiece(
      { flaps: "SLEEVE", board: C_SW, L: 12, W: 9, D: 13, machine: "aopack" },
      [1020],
      pallets,
    );
    expect(p.result.pallet).toBeUndefined();
    expect(p.result.rows.some((x) => x.key === "pallets")).toBe(false);
    expect(p.toSpec(p.columns[0] as never).palletQty).toBeUndefined();
  });
});

describe("a size left out", () => {
  const box = quoting(slottedEngine, ctx, { L: 12, W: 9, D: 13 });

  it("names the sizes the box needs", () => {
    expect(missingBoxSize(box.inputs())).toBeNull();
    expect(missingBoxSize(box.inputs({ L: 0 }))).toBe("length");
    expect(missingBoxSize(box.inputs({ W: 0, D: 0 }))).toBe("width and depth");
    // A pad is flat, and another kind of quote has no box to check.
    expect(missingBoxSize(quoting(padEngine, ctx).inputs({ L: 40, W: 40, D: 0 }))).toBeNull();
    expect(missingBoxSize({ unitCost: 3 })).toBeNull();
  });

  it("warns beside the prices", () => {
    expect(box.price({ L: 0 }).warnings).toContain(
      "Enter the length of the box: it is priced and described without.",
    );
    expect(box.price().warnings.join()).not.toContain("Enter the");
  });
});
