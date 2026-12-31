import { describe, expect, it } from "vitest";
import type { BoardSpec } from "../../src/Quote.ts";
import type { BoardPricer, BoardResolution } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS } from "../../src/quoting/common.ts";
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
import type { QuotingContext } from "../../src/quoting/types.ts";

/**
 * Box engines with made-up rates and a made-up board book (ZZ codes). Every expectation is
 * worked by hand from the formulas in rl-erp's boxpad.js (see the comments).
 */

// A made-up book: $600/MSF under 20 MSF, $500/MSF from 20 MSF; $25 set-up under 5 MSF.
const TIERS = [
  { key: "t1", label: "Under 20 MSF", minMsf: 0 },
  { key: "t2", label: "20 MSF and up", minMsf: 20 },
];
const fakePricer = (opts: { readonly fail?: boolean } = {}): BoardPricer => {
  const resolve = (spec: BoardSpec, msf: number): BoardResolution => {
    const t = msf >= 20 ? 1 : 0;
    const perMSF = t === 1 ? 500 : 600;
    return {
      ok: !opts.fail,
      bookCode: "ZZBOOK",
      supplier: "ZZ Board",
      currency: "CAD",
      tier: TIERS[t] ?? null,
      basePerMSF: perMSF,
      adders: [],
      surchargePct: 0,
      perMSF,
      perMSFCAD: opts.fail ? 0 : perMSF,
      setupCharge: msf < 5 ? 25 : 0,
      label: `ZZ ${spec.grade}`,
      warnings: [],
      ...(opts.fail ? { reason: "No ZZ book sells it" } : {}),
      nextTier: t === 0 ? { ...(TIERS[1] as (typeof TIERS)[number]), perMSFCAD: 500 } : null,
    };
  };
  return {
    books: [],
    resolve,
    compare: (spec, msf) => [resolve(spec, msf)],
    label: (spec) => `${spec.flute} flute ${spec.grade}`,
    grades: () => [],
    flutes: () => [],
    upgrades: () => [],
  };
};

// Made-up rates: no benefits, round machine numbers.
const RATES = {
  machines: [
    {
      key: "aopack",
      wages: 100,
      glue: 0,
      dies: 0,
      hydro: 0,
      ink: 0,
      setupHrs: 0.5,
      pcsPerHr: 500,
      machineCode: "ZZAO",
    },
    { key: "gluing", wages: 60, glue: 0, dies: 0, hydro: 0, ink: 0, setupHrs: 0.25, pcsPerHr: 600 },
    {
      key: "jumboprint",
      wages: 120,
      glue: 0,
      dies: 0,
      hydro: 0,
      ink: 50,
      setupHrs: 1,
      pcsPerHr: 600,
    },
    { key: "jumbo", wages: 120, glue: 0, dies: 0, hydro: 0, ink: 0, setupHrs: 0.5, pcsPerHr: 600 },
    {
      key: "guillotine",
      wages: 60,
      glue: 0,
      dies: 0,
      hydro: 0,
      ink: 0,
      setupHrs: 0.25,
      pcsPerHr: 3000,
    },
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

const makeCtx = (
  opts: { readonly fail?: boolean; readonly rates?: unknown } = {},
): QuotingContext => ({
  settings: {
    ...DEFAULT_SETTINGS,
    benefits: { cpp: 0, ei: 0, wcb: 0, holidays: 0, stat: 0, misc: 0 },
    oversPct: 3,
    usdSell: 1.25,
    nearBreakPct: 15,
  },
  savedRates: (key) => (key === "boxes" ? (opts.rates ?? RATES) : undefined),
  board: fakePricer(opts),
  today: "2026-12-12",
});
const ctx = makeCtx();
const R = boxesRates(RATES);
const C_SW: BoardSpec = {
  wall: "SW",
  flute: "C",
  grade: "ECT32",
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
};

const slotted = (patch: Partial<BoxesInputs> = {}) =>
  slottedEngine.normalize({ ...slottedEngine.defaults(ctx), board: C_SW, ...patch }, ctx);
const geometry = (inp: BoxesInputs) => boxGeometry(inp, R, ctx.settings, "");

describe("blank sizes from inside sizes and the flute allowances", () => {
  // C flute: length and width +3/16, depth +3/8, caliper 5/32.
  it("RSC 12 × 9 × 13 ID, glue tab 1 5/8", () => {
    const g = geometry(slotted({ L: 12, W: 9, D: 13, glueTab: 1.625 }));
    // l = 1.625 + 2(12 3/16) + 2(9 3/16) − 5/32 (the closing panel a caliper short) = 44 7/32;
    // w = (13 + 3/8) + 2 × (9 3/16)/2 = 22 9/16
    expect(g.blank.l).toBeCloseTo(44.21875, 9);
    expect(g.blank.w).toBeCloseTo(22.5625, 9);
  });
  it("HSC has one flap and one depth score; FOL full-width flaps; a sleeve neither", () => {
    const w = (flaps: BoxesInputs["flaps"]) => geometry(slotted({ flaps })).blank.w;
    expect(w("HSC")).toBeCloseTo(13 + 0.1875 + 9.1875 / 2, 9);
    expect(w("FOL")).toBeCloseTo(13.375 + 2 * 9.1875, 9);
    expect(w("SLEEVE")).toBeCloseTo(13, 9);
  });
  it("OD converts with 2 calipers on L and W and the flap layers on D, giving the same blank", () => {
    const id = slotted();
    const g = geometry(id);
    expect(g.dims?.od).toEqual({ L: 12.3125, W: 9.3125, D: 13.625 });
    const od = slotted({ dimsAre: "OD", L: 12.3125, W: 9.3125, D: 13.625 });
    expect(geometry(od).blank.w).toBeCloseTo(g.blank.w, 9);
    expect(geometry(od).blank.l).toBeCloseTo(g.blank.l, 9);
  });
  it("double wall picks the DW type and the BC allowances", () => {
    const inp = slotted({ board: { ...C_SW, wall: "DW", flute: "BC" } });
    expect(inp.boxType).toBe("dw-rsc");
    // BC: +1/4 on L and W, +1/2 on D; the closing panel a 1/4 caliper short
    expect(geometry(inp).blank.l).toBeCloseTo(1.625 + 2 * 12.25 + 2 * 9.25 - 0.25, 9);
  });
  it("tray: base plus a side of depth all round, half the depth allowance on each side", () => {
    const g = geometry(trayEngine.normalize({ ...trayEngine.defaults(ctx), board: C_SW }, ctx));
    // 16 × 12 × 3: (16 3/16) + 2(3 3/16) by (12 3/16) + 2(3 3/16)
    expect(g.blank.l).toBeCloseTo(22.5625, 9);
    expect(g.blank.w).toBeCloseTo(18.5625, 9);
  });
  it("5-panel wrap: W | L | W | L | W around, D + 2W across", () => {
    const g = geometry(wrapEngine.normalize({ ...wrapEngine.defaults(ctx), board: C_SW }, ctx));
    // 16 × 12 × 4: 2(16 3/16) + 3(12 3/16) = 68 15/16; (4 3/8) + 2(12 3/16) = 28 3/4
    expect(g.blank.l).toBeCloseTo(68.9375, 9);
    expect(g.blank.w).toBeCloseTo(28.75, 9);
  });
  it("specialty uses the jumbo.xlsm formulas", () => {
    const inp = specialtyEngine.normalize(
      { ...specialtyEngine.defaults(ctx), L: 12, W: 9, D: 13 },
      ctx,
    );
    // two piece: l = (L + W) × 2 + 2 7/8 + 1 1/2, w = W + D + 1/2
    expect(geometry(inp).blank.l).toBeCloseTo(42 + 4.375, 9);
    expect(geometry(inp).blank.w).toBeCloseTo(22.5, 9);
  });
});

describe("a flute the allowance table doesn't have", () => {
  const A_FLUTE = { ...C_SW, flute: "A" };
  const warned = (board: BoardSpec, c = ctx) =>
    slottedEngine
      .calc(slottedEngine.normalize({ ...slottedEngine.defaults(c), board }, c), c)
      .warnings.filter((w) => w.includes("isn't in the flute allowances"));
  it("warns that another's is used, until it is added on Quoting rates", () => {
    expect(warned(A_FLUTE)).toEqual([expect.stringMatching(/^A flute .* uses C's/)]);
    expect(warned(C_SW)).toEqual([]);
    const added = makeCtx({
      rates: { ...RATES, allow: { A: { l: 0.25, w: 0.25, d: 0.5, cal: 0.19 } } },
    });
    expect(warned(A_FLUTE, added)).toEqual([]);
  });
  it("reads a double wall flute either way round", () => {
    expect(warned({ ...C_SW, wall: "DW", flute: "CB" })).toEqual([]);
  });
});

describe("corrugator scores and slotter panels (order only)", () => {
  it("RSC: flap – depth – flap rounded on the running total; glue tab | W | L | W | L", () => {
    const g = geometry(slotted());
    // flaps 4 19/32 round to 4 5/8 at the first score; the parts still add to 22 9/16
    expect(g.scores?.corrugator).toEqual([4.625, 13.375, 4.5625]);
    // The tab joins a width panel; the closing length panel is 5/32 short, 44 7/32 rounding
    // to 44 1/4 at the end, so it is 12 1/16.
    expect(g.scores?.panels).toEqual([1.625, 9.1875, 12.1875, 9.1875, 12.0625]);
    expect(g.scores?.length).toBe(44.25);
  });
  it("the closing panel is short only when there is a glue tab", () => {
    const g = geometry(slotted({ glueTab: 0 }));
    expect(g.blank.l).toBeCloseTo(2 * 12.1875 + 2 * 9.1875, 9);
  });
  it("die cuts have none: the die makes the scores", () => {
    expect(geometry(diecutEngine.defaults(ctx)).scores).toBeNull();
  });
  it("toSpec puts the blank, scores and panels in the job notes and on the ordered sheet", () => {
    const inp = slotted({ machines: { aopack: true } });
    const res = slottedEngine.calc(inp, ctx);
    const col = res.columns[1];
    if (!col) throw new Error("no column");
    const spec = slottedEngine.toSpec(inp, col, ctx);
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
    expect(col.orderSheets[0]?.scores).toBeUndefined();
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
    expect(
      slotted({ scoreOverride: { mill: [4, -1], cross: [], reverse: [] } } as never),
    ).not.toHaveProperty("scoreOverride");
    expect(slotted({ scoreOverride: "4 – 13 – 4" } as never)).not.toHaveProperty("scoreOverride");
  });
  it("survives a save and takes the place of the worked-out scores", () => {
    const inp = slotted({ scoreOverride: override });
    expect(inp.scoreOverride).toEqual(override);
    const g = geometry(inp);
    expect(g.scores?.corrugator).toEqual(override.mill);
    expect(g.scores?.panels).toEqual(override.cross);
    expect(g.scores?.reverse).toEqual([2, 4]);
    expect(g.scores?.manual).toBe(true);
    expect(g.workedOutScores?.corrugator).toEqual([4.625, 13.375, 4.5625]);
    expect(slottedEngine.calc(inp, ctx).warnings.join(" ")).not.toContain("set by hand");
  });
  it("warns, and keeps them, when the sizes change and they no longer add up", () => {
    const inp = slotted({ D: 14, scoreOverride: override });
    expect(geometry(inp).scores?.corrugator).toEqual(override.mill);
    expect(slottedEngine.calc(inp, ctx).warnings).toContain(
      "The scores set by hand add up to 22.5625 × 44.25 in, not the blank's 23.5625 × 44.25 in: edit the scores, or go back to the worked-out ones.",
    );
  });
  it("toSpec hands them to the item as set, with the reverse score lines", () => {
    const inp = slotted({ machines: { aopack: true }, scoreOverride: override });
    const col = slottedEngine.calc(inp, ctx).columns[1];
    if (!col) throw new Error("no column");
    const spec = slottedEngine.toSpec(inp, col, ctx);
    expect(spec.scores).toEqual({ ...override, manual: true });
    expect(spec.sheets[0]?.scores).toBe("4.625 – 6.6875 – 6.6875 – 4.5625");
    expect(spec.jobNotes).toContain(
      "Cross scores (set on the quote): 1.625 | 9.1875 | 12.1875 | 9.1875 | 12.0625 in · reverse score lines 2, 4",
    );
  });
  it("reverse lines past the cross scores are dropped", () => {
    const inp = slotted({
      scoreOverride: { ...override, cross: [22.125, 22.125], reverse: [1, 3] },
    });
    expect(geometry(inp).scores?.reverse).toEqual([1]);
  });
});

describe("the blank's size set by hand on the quote (Change sheet size)", () => {
  // Worked out: 22.5625 × 44.25, mill scores 4.625 – 13.375 – 4.5625 (above).
  const size = { width: 23, length: 44.25 };

  it("a quote saved before has none; one that does not decode is dropped", () => {
    expect(slotted()).not.toHaveProperty("blankOverride");
    expect(geometry(slotted()).blank.manual).toBeUndefined();
    expect(slotted({ blankOverride: { width: -1, length: 44 } } as never)).not.toHaveProperty(
      "blankOverride",
    );
    expect(slotted({ blankOverride: "23 × 44" } as never)).not.toHaveProperty("blankOverride");
  });
  it("replaces the worked-out blank for the sheet, costing and scores check", () => {
    const g = geometry(slotted({ blankOverride: size }));
    expect([g.blank.w, g.blank.l]).toEqual([23, 44.25]);
    expect(g.blank.manual?.w).toBeCloseTo(22.5625, 1);
    expect(g.sqftBlank).toBeCloseTo((23 * 44.25) / 144, 9);
    expect(g.orderLine).toMatchObject({ sheetW: 23, sheetL: 44.25 });
    expect(g.scores).toMatchObject({ width: 23, length: 44.25, blankManual: true });
    // The worked-out scores stay, on the worked-out blank.
    expect(g.scores?.corrugator).toEqual([4.625, 13.375, 4.5625]);
    expect(g.workedOutScores).toMatchObject({ width: 22.5625, blankManual: false });
  });
  it("warns when the scores no longer add up to it", () => {
    expect(slottedEngine.calc(slotted({ blankOverride: size }), ctx).warnings).toContain(
      "Mill scores total 22.5625 in, blank width is now 23 in: edit the scores, or reset the sheet size to the calculated one.",
    );
    const fitted = slotted({
      blankOverride: size,
      scoreOverride: { mill: [4.625, 13.8125, 4.5625], cross: [], reverse: [] },
    });
    expect(slottedEngine.calc(fitted, ctx).warnings.join(" ")).not.toContain("is now");
  });
  it("only a box whose scores are worked out takes it", () => {
    const pad = padEngine.normalize({ ...padEngine.defaults(ctx), blankOverride: size }, ctx);
    expect(geometry(pad).blank.manual).toBeUndefined();
  });
  it("toSpec gives the item that blank, marked manual, with a note of the worked-out one", () => {
    const inp = slotted({ machines: { aopack: true }, blankOverride: size });
    const col = slottedEngine.calc(inp, ctx).columns[1];
    if (!col) throw new Error("no column");
    const spec = slottedEngine.toSpec(inp, col, ctx);
    expect([spec.blankWidthIn, spec.blankLengthIn, spec.blankManual]).toEqual([23, 44.25, true]);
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
    const inp = padEngine.normalize(
      {
        ...padEngine.defaults(ctx),
        board: C_SW,
        padSheet: { mode: "stock", stockW: 48, stockL: 80 },
      },
      ctx,
    );
    const g = geometry(inp);
    expect(g.layout).toMatchObject({
      up: 28,
      cols: 4,
      rows: 7,
      custom: { sheetW: 44, sheetL: 77 },
    });
    expect(g.layout?.trimPct).toBeCloseTo((1 - (28 * 121) / 3840) * 100, 9);
    expect(g.orderLine).toMatchObject({ sheetW: 48, sheetL: 80, up: 28 });
    // 1,000 pads ÷ 28 = 36 sheets, + 3% overs = 38
    const res = padEngine.calc(inp, ctx);
    expect(res.columns[0]?.orderSheets[0]).toMatchObject({ sheetsNet: 36, sheets: 38 });
  });
  it("die cut mailer from inside sizes: l = 2W' + 3D' + 1, w = L' + 4D' + 1.5", () => {
    const inp = diecutEngine.normalize(
      { ...diecutEngine.defaults(ctx), board: C_SW, dcShape: "mailer", L: 10, W: 8, D: 3 },
      ctx,
    );
    // L' 10 3/16, W' 8 3/16, D' 3 3/16
    const g = geometry(inp);
    expect(g.blank.l).toBeCloseTo(2 * 8.1875 + 3 * 3.1875 + 1, 9);
    expect(g.blank.w).toBeCloseTo(10.1875 + 4 * 3.1875 + 1.5, 9);
  });
});

describe("the sheet a won quote hands the job (rl-erp toJob materials)", () => {
  const specOf = (engine: typeof padEngine, inp: BoxesInputs) => {
    const col = engine.calc(inp, ctx).columns[0];
    if (!col) throw new Error("no column");
    return engine.toSpec(inp, col, ctx);
  };
  it("pads: columns × rows on the stock sheet, or the custom sheet", () => {
    const inp = padEngine.normalize(
      {
        ...padEngine.defaults(ctx),
        board: C_SW,
        padSheet: { mode: "stock", stockW: 48, stockL: 80 },
      },
      ctx,
    );
    expect(specOf(padEngine, inp)).toMatchObject({
      numberUp: 28,
      layout: { across: 4, along: 7, turned: false },
      orderedSheet: { widthIn: 48, lengthIn: 80, custom: false },
    });
    const custom = padEngine.normalize(
      { ...inp, padSheet: { mode: "custom", stockW: 48, stockL: 80 } },
      ctx,
    );
    expect(specOf(padEngine, custom)).toMatchObject({
      layout: { across: 4, along: 7 },
      orderedSheet: { widthIn: 44, lengthIn: 77, custom: true },
    });
    // Laid turned: the 12" length runs across the 48" width, 4 × 3.
    const turned = padEngine.normalize({ ...inp, L: 12, W: 25 }, ctx);
    expect(specOf(padEngine, turned)).toMatchObject({
      numberUp: 12,
      layout: { across: 4, along: 3, turned: true },
    });
    expect(specOf(padEngine, inp).glueFlapIn).toBeUndefined();
  });
  it("slotted: the blank ordered to size, no layout, the glue tab and how it is closed", () => {
    const spec = specOf(slottedEngine, slotted());
    expect(spec.layout).toBeUndefined();
    expect(spec.orderedSheet).toEqual({
      widthIn: spec.blankWidthIn,
      lengthIn: spec.blankLengthIn,
      custom: true,
    });
    expect([spec.glueFlapIn, spec.closure]).toEqual([1.625, "glue"]);
    const unglued = specOf(slottedEngine, slotted({ machines: { aopack: true } }));
    expect([unglued.glueFlapIn, unglued.closure]).toEqual([1.625, undefined]);
  });
  it("keeps the ordered sheet off the customer's description", () => {
    const inp = slotted({
      orderSheets: [{ auto: false, sheetW: 80, sheetL: 100, up: 2, oversPct: null }],
    });
    const lines = slottedEngine.describe(inp, ctx).lines;
    expect(lines.some((l) => /sheet|\bup\b|80 × 100/i.test(l))).toBe(false);
  });
});

describe("a full price column", () => {
  // RSC ordered on a 36 × 48 sheet, 1 up: 12 sq ft a box. AOpack only. 30% GP.
  const inp = slotted({
    machines: { aopack: true },
    orderSheets: [{ auto: false, sheetW: 36, sheetL: 48, up: 1, oversPct: null }],
    columns: { mode: "qty", values: [100, 1000] },
    gpPct: 30,
  });
  const res = slottedEngine.calc(inp, ctx);
  const [small, big] = res.columns;

  it("1,000 boxes", () => {
    // 12,000 sq ft = 12 MSF → $600/MSF. Material 600 × 12 / 1000 × 1.05 = 7.56.
    // AOpack $100/hr ÷ 500 = 0.20/box; set-up 0.5 h × $100 = $50 ÷ 1,000 = 0.05.
    // Cost 7.81; price 7.81 ÷ 0.7 = 11.157142…; labour 0.5 + 1000/500 = 2.5 h.
    expect(big?.values.perMSF).toBe(600);
    expect(big?.values.material).toBeCloseTo(7.56, 9);
    expect(big?.values.m_aopack).toBeCloseTo(0.2, 9);
    expect(big?.values.setup).toBeCloseTo(0.05, 9);
    expect(big?.costPerPc).toBeCloseTo(7.81, 9);
    expect(big?.pricePerPc).toBeCloseTo(7.81 / 0.7, 9);
    expect(big?.total).toBeCloseTo((7.81 / 0.7) * 1000, 6);
    expect(big?.labourHrs).toBeCloseTo(2.5, 9);
    expect(big?.values.usd).toBeCloseTo(7.81 / 0.7 / 1.25, 9);
    // 1,000 sheets + 3% overs
    expect(big?.orderSheets[0]).toMatchObject({ sheetsNet: 1000, sheets: 1030 });
  });
  it("100 boxes is a small run", () => {
    // 1,200 sq ft < 5,000: the supplier's own small-order price, $600 and a $25 set-up; waste 1.2;
    // material 600 × 12 / 1000 × 1.2 + 25 ÷ 100 = 8.89; handling (32 ECT = heavy) $40 ÷ 100 = 0.40;
    // set-up $50 × 1.25 ÷ 100 = 0.625; AOpack 0.20. Cost 10.115.
    expect(small?.values.material).toBeCloseTo(8.89, 9);
    expect(small?.values.handling).toBeCloseTo(0.4, 9);
    expect(small?.values.setup).toBeCloseTo(0.625, 9);
    expect(small?.costPerPc).toBeCloseTo(10.115, 9);
  });
  it("printing: set-up per colour, ink by coverage, % of material on the price, plates one-time", () => {
    const p = slottedEngine.calc(
      {
        ...inp,
        machines: { aopack: true, jumboprint: true },
        print: { colours: 2, coverage: 50, plateCost: 300 },
      },
      ctx,
    );
    const c = p.columns[1];
    // Jumbo printing $120/hr (ink $/hr dropped) ÷ 600 = 0.20; set-up 2 × 15 min = 0.5 h × 120 = 60.
    expect(c?.values.m_jumboprint).toBeCloseTo(0.2, 9);
    // ink 12 / 1000 × $10 × 2 colours × 50% = 0.12
    expect(c?.values.ink).toBeCloseTo(0.12, 9);
    const cost = 7.56 + 0.2 + 0.2 + 0.12 + (50 + 60) / 1000;
    expect(c?.costPerPc).toBeCloseTo(cost, 9);
    expect(c?.pricePerPc).toBeCloseTo(cost / 0.7 + 7.56 * 0.05, 9);
    expect(p.oneTime).toEqual([
      { key: "plates", label: "Printing plates", amount: 300, kind: "plates" },
    ]);
  });
  it("gluing is × difficulty", () => {
    const g = slottedEngine.calc({ ...inp, machines: { gluing: true }, difficulty: 3 }, ctx);
    expect(g.columns[1]?.values.m_gluing).toBeCloseTo((60 / 600) * 3, 9);
  });
  it("a break can have its own gross profit; the others keep the quote's", () => {
    const g = slottedEngine.calc({ ...inp, gpByCol: { q1000: 40 } }, ctx);
    const [s, b] = g.columns;
    expect(b?.values.gp).toBe(40);
    expect(b?.pricePerPc).toBeCloseTo(7.81 / 0.6, 9);
    expect(b?.marginPct).toBeCloseTo(40, 9);
    expect(s?.values.gp).toBe(30);
    expect(s?.pricePerPc).toBeCloseTo(10.115 / 0.7, 9);
    expect(g.columns.map((c) => c.gpPct)).toEqual(g.columns.map((c) => c.values.gp));
  });
  it("per-break gross profits survive a save and are clamped like the quote's", () => {
    const n = slottedEngine.normalize(
      { ...inp, gpByCol: { q100: "35", q1000: 120, x: "no" } },
      ctx,
    );
    expect(n.gpByCol).toEqual({ q100: 35, q1000: 95 });
  });
});

describe("ink colours", () => {
  const printed = (print: unknown, style: "slotted" | "diecut" = "slotted") => {
    const engine = style === "slotted" ? slottedEngine : diecutEngine;
    return engine.normalize(
      {
        ...engine.defaults(ctx),
        board: C_SW,
        machines: { aopack: true, jumboprint: true },
        dcPrinted: true,
        columns: { mode: "qty", values: [100, 1000] },
        print,
      },
      ctx,
    );
  };
  const count = { colours: 3, coverage: 50, plateCost: 300 };
  const named = {
    ...count,
    inks: [
      { name: "Black", kind: "stock" },
      { name: "PMS 186 red", kind: "custom", swatch: "#C8102E" },
      { name: "", kind: "custom" },
    ],
  };
  const withRate = (customInkSetup: number) => makeCtx({ rates: { ...RATES, customInkSetup } });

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
  it("named colours price exactly as the same number of unnamed ones while the rate is 0", () => {
    for (const style of ["slotted", "diecut"] as const) {
      const engine = style === "slotted" ? slottedEngine : diecutEngine;
      const a = engine.calc(printed(count, style), ctx);
      const b = engine.calc(printed(named, style), ctx);
      expect(b.columns).toEqual(a.columns);
      expect(b.oneTime).toEqual(a.oneTime);
      expect(b.rows.map((r) => r.key)).toEqual(a.rows.map((r) => r.key));
    }
  });
  it("the rate charges each custom ink once, spread over the run before margin", () => {
    const base = slottedEngine.calc(printed(named), ctx);
    const r = slottedEngine.calc(printed(named), withRate(40));
    // 2 custom inks × $40 = $80: $0.80 a box on 100 (no small-run multiplier), $0.08 on 1,000.
    for (const [i, each] of [0.8, 0.08].entries()) {
      const [was, now] = [base.columns[i], r.columns[i]];
      expect(now?.values.customInk).toBeCloseTo(each, 12);
      expect(now?.values.setup).toBe(was?.values.setup);
      expect(now?.values.production).toBeCloseTo(Number(was?.values.production) + each, 9);
      expect(now?.costPerPc).toBeCloseTo((was?.costPerPc ?? 0) + each, 9);
      const gp = Number(was?.values.gp) / 100;
      expect(now?.pricePerPc).toBeCloseTo((was?.pricePerPc ?? 0) + each / (1 - gp), 9);
    }
    expect(r.rows.find((x) => x.key === "customInk")?.label).toBe("Custom ink set-up (2 × $40.00)");
  });
  it("the rate leaves stock inks, a count and an unprinted box alone", () => {
    const stock = { ...count, inks: named.inks.map((k) => ({ ...k, kind: "stock" })) };
    const plain = { ...printed(named), machines: { aopack: true } };
    for (const inp of [printed(count), printed(stock), plain]) {
      expect(slottedEngine.calc(inp, withRate(40))).toEqual(slottedEngine.calc(inp, ctx));
    }
  });
  it("the quote and the item name them", () => {
    const unnamed = slottedEngine.describe(printed(count), ctx);
    expect(unnamed.lines).toContain("Printed 3 colours, 50% coverage");
    expect(unnamed.inks).toBeUndefined();
    const inp = printed(named);
    expect(slottedEngine.describe(inp, ctx).lines).toContain(
      "Printed 3 colours: Black, PMS 186 red and 1 more (50% coverage)",
    );
    expect(slottedEngine.calc(inp, ctx).rows.map((r) => r.label)).toContain(
      "Jumbo printing (3 colours: Black, PMS 186 red and 1 more)",
    );
    const column = slottedEngine.calc(inp, ctx).columns[1];
    if (!column) throw new Error("no column");
    const draft = slottedEngine.toSpec(inp, column, ctx);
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
    const failing = makeCtx({ fail: true });
    const inp = slottedEngine.normalize(
      { ...slottedEngine.defaults(failing), board: C_SW },
      failing,
    );
    const res = slottedEngine.calc(inp, failing);
    expect(res.warnings.some((w) => w.includes("No ZZ book sells it"))).toBe(true);
    expect(res.columns[0]?.values.perMSF).toBe(0);
    // The board is left out of cost, so every break is marked unpriced (the server refuses it).
    expect(res.columns.length).toBeGreaterThan(0);
    expect(res.columns.every((c) => c.unpriced?.includes("No ZZ book sells it"))).toBe(true);
    const manual = slottedEngine.calc({ ...inp, msfOverride: 450 }, failing);
    expect(manual.columns.every((c) => c.unpriced === undefined)).toBe(true);
    expect(manual.columns[3]?.values.perMSF).toBe(450);
    expect(manual.warnings.some((w) => w.startsWith("No board price"))).toBe(false);
  });
  it("offers the quantity that reaches the next tier when it is within the near-break %", () => {
    const inp = slotted({
      machines: { aopack: true },
      orderSheets: [{ auto: false, sheetW: 36, sheetL: 48, up: 1, oversPct: null }],
      columns: { mode: "qty", values: [1500] },
    });
    const res = slottedEngine.calc(inp, ctx);
    // 1,500 × 12 = 18 MSF, 10% short of 20 MSF → 20,000 ÷ 12 = 1,667 boxes
    expect(res.nearBreaks).toHaveLength(1);
    expect(res.nearBreaks[0]?.qty).toBe(1667);
    expect(res.nearBreaks[0]?.pricePerPc).toBeLessThan(res.columns[0]?.pricePerPc ?? 0);
  });
});

describe("columns by total sq ft", () => {
  it("brackets work out the boxes, with a small-run column on the actual sheet", () => {
    const inp = specialtyEngine.normalize(
      {
        ...specialtyEngine.defaults(ctx),
        boxType: "manual",
        L: 48,
        W: 36,
        actualW: 48,
        actualL: 72,
        perSheet: 2,
        machines: {},
        columns: { mode: "sqft", values: [6000, 24000], small: { show: true, qty: 50 } },
      },
      ctx,
    );
    const res = specialtyEngine.calc(inp, ctx);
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
  const routeOf = (engine: typeof slottedEngine, inp: BoxesInputs) => {
    const col = engine.calc(inp, ctx).columns[0];
    if (!col) throw new Error("no column");
    return engine.toSpec(inp, col, ctx).route.map((r) => r.machineKey);
  };
  it("prints on the Jumbo before gluing, though the rate table lists gluing first", () => {
    expect(
      routeOf(slottedEngine, slotted({ machines: { gluing: true, jumboprint: true } })),
    ).toEqual(["jumboprint", "gluing"]);
  });
  it("keeps stripping right after the flatbed, and glues last", () => {
    const inp = diecutEngine.normalize(
      {
        ...diecutEngine.defaults(ctx),
        board: C_SW,
        dcMachine: "flatbed",
        stripDiff: 2,
        machines: { gluing: true },
      },
      ctx,
    );
    expect(routeOf(diecutEngine, inp)).toEqual(["flatbed", "stripping", "gluing"]);
  });
  it("warns of a ticked machine with no rate, and offers a tray the guillotine and slitter", () => {
    expect(BOX_STYLES.tray.machineKeys).toEqual(
      expect.arrayContaining(["guillotine", "slitter", "aopack", "jumbo", "stapling"]),
    );
    const c2 = makeCtx({
      rates: { ...RATES, machines: [{ key: "stapling", wages: 0, hydro: 0 }] },
    });
    const warned = (machines: Record<string, boolean>) =>
      trayEngine
        .calc(trayEngine.normalize({ ...trayEngine.defaults(c2), board: C_SW, machines }, c2), c2)
        .warnings.filter((w) => w.includes("no rate yet"));
    expect(warned({ aopack: true, stapling: true })).toEqual([
      "Stapling has no rate yet, so the price leaves it out: enter its wage and speed on Quoting rates, under Boxes.",
    ]);
    expect(warned({ aopack: true, tbd: true })).toEqual([]);
  });
  it("puts a machine the floor order does not list after the others", () => {
    const rates = {
      ...RATES,
      machines: [
        { key: "zzfold", label: "ZZ folder", wages: 10, setupHrs: 0, pcsPerHr: 100 },
        ...RATES.machines,
      ],
    };
    const c2 = makeCtx({ rates });
    const inp = slottedEngine.normalize(
      { ...slottedEngine.defaults(c2), board: C_SW, machines: { zzfold: true, aopack: true } },
      c2,
    );
    const col = slottedEngine.calc(inp, c2).columns[0];
    if (!col) throw new Error("no column");
    expect(slottedEngine.toSpec(inp, col, c2).route.map((r) => r.machineKey)).toEqual([
      "aopack",
      "zzfold",
    ]);
  });
});

describe("specialty boxes sized by formula", () => {
  const sum = (parts: ReadonlyArray<number>) => parts.reduce((x, y) => x + y, 0);
  const specOf = (inputs: object) => {
    const inp = specialtyEngine.normalize(
      { ...specialtyEngine.defaults(ctx), board: C_SW, ...inputs },
      ctx,
    );
    const column = specialtyEngine.calc(inp, ctx).columns[0];
    if (!column) throw new Error("no column");
    return specialtyEngine.toSpec(inp, column, ctx);
  };

  it("scores both pieces of a two piece box, adding up to the blank it is quoted on", () => {
    const spec = specOf({ boxType: "two-piece", L: 12.25, W: 9, D: 13.125 });
    expect([spec.blankWidthIn, spec.blankLengthIn]).toEqual([22.625, 46.875]);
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
    const res = specialtyEngine.calc({ ...d, board: C_SW }, ctx);
    expect(res.warnings).toContain(
      "No actual sheet size for small runs: using the calculated blank.",
    );
  });
  it("warns when the typed small-run sheet is smaller than the blank", () => {
    // Two piece 12 1/4 × 9 × 13 1/8: blank (12 1/4 + 9) × 2 + 4 3/8 = 46 7/8 by 9 + 13 1/8 + 1/2
    // = 22 5/8, 7.3649 sq ft. A 24 × 24 sheet, 1 per sheet, is 4 sq ft a box.
    const inp = specialtyEngine.normalize(
      { ...specialtyEngine.defaults(ctx), board: C_SW, actualW: 24, actualL: 24, perSheet: 1 },
      ctx,
    );
    expect(specialtyEngine.calc(inp, ctx).warnings).toContain(
      "The small-run sheet (24 × 24, 1 per sheet = 4 sq ft a box) is smaller than the blank (7.36 sq ft): check the actual sheet size.",
    );
    // A sheet within 2% of the blank, or bigger, is fine.
    const ok = specialtyEngine.calc({ ...inp, actualW: 22.625, actualL: 46 }, ctx);
    expect(ok.warnings.some((w) => w.startsWith("The small-run sheet"))).toBe(false);
  });
  it("prices a big box's small run above its larger run again", () => {
    const inp = specialtyEngine.normalize(
      {
        ...specialtyEngine.defaults(ctx),
        boxType: "dw-fol-rsc",
        L: 36.625,
        W: 20.125,
        D: 28.9375,
        board: C_SW,
        columns: { mode: "qty", values: [100, 500] },
      },
      ctx,
    );
    const p = specialtyEngine.calc(inp, ctx).columns.map((c) => c.pricePerPc);
    expect(p[0]).toBeGreaterThan(p[1] ?? Number.POSITIVE_INFINITY);
  });
});

describe("pads and die cut", () => {
  it("prices the custom sheet as an alternative when it is cheaper", () => {
    // 10 × 10 on 48 × 80: 32 up with 16.7% trim; a 40 × 80 sheet has none.
    const inp = padEngine.normalize(
      {
        ...padEngine.defaults(ctx),
        board: C_SW,
        padSheet: { mode: "stock", stockW: 48, stockL: 80 },
        L: 10,
        W: 10,
        columns: { mode: "qty", values: [1000, 50000] },
      },
      ctx,
    );
    const res = padEngine.calc(inp, ctx);
    const alt = res.alternatives[0];
    expect(alt?.patch).toEqual({ padSheet: { mode: "custom", stockW: 48, stockL: 80 } });
    expect(alt?.pricePerPc.q50000).toBeLessThan(res.columns[1]?.pricePerPc ?? 0);
  });
  it("count & band adds a flat amount to the price", () => {
    const inp = padEngine.normalize({ ...padEngine.defaults(ctx), board: C_SW }, ctx);
    const a = padEngine.calc(inp, ctx).columns[0]?.pricePerPc ?? 0;
    const b = padEngine.calc({ ...inp, band: true }, ctx).columns[0]?.pricePerPc ?? 0;
    expect(b - a).toBeCloseTo(0.02, 9);
  });
  it("die cut: cutter per sheet ÷ up, a new die is one-time with or without its number, an existing die is free", () => {
    const inp = diecutEngine.normalize(
      {
        ...diecutEngine.defaults(ctx),
        board: C_SW,
        die: { cost: 800, number: "" },
        dieSheet: { ...newDieSheet(), across: 4, along: 4 },
      },
      ctx,
    );
    const res = diecutEngine.calc(inp, ctx);
    // rotary $150/hr total ÷ 3,000 sheets/hr ÷ 16 up
    expect(res.columns[0]?.values.m_rotary).toBeCloseTo(150 / 3000 / 16, 12);
    expect(res.oneTime).toEqual([{ key: "die", label: "Cutting die", amount: 800, kind: "die" }]);
    // A new die whose number is known already: named, billed, and on the job.
    const numbered = { ...inp, die: { cost: 800, number: "ZZ-D12" } };
    const billed = diecutEngine.calc(numbered, ctx);
    expect(billed.oneTime).toEqual(res.oneTime);
    expect(billed.columns).toEqual(res.columns);
    const made = diecutEngine.toSpec(numbered, billed.columns[0] as never, ctx);
    expect(made.dieRef).toBe("ZZ-D12");
    expect(made.jobNotes).toContainEqual(expect.stringMatching(/^Die: ZZ-D12, new die needed/));
    const customerSees = (die: typeof numbered.die) =>
      diecutEngine.describe({ ...inp, die }, ctx).lines.join(" ");
    expect(customerSees(numbered.die)).not.toContain("existing cutting die");
    // The number alone is a die there already is.
    const existing = { cost: 0, number: "ZZ-D12" };
    expect(diecutEngine.calc({ ...inp, die: existing }, ctx).oneTime).toEqual([]);
    expect(customerSees(existing)).toContain("Uses your existing cutting die");
    const spec = diecutEngine.toSpec(inp, res.columns[0] as never, ctx);
    expect(spec).toMatchObject({ dieCut: true, numberUp: 16, style: "Die cut" });
    expect(spec.route[0]).toMatchObject({
      machineKey: "rotary",
      basis: "sheets",
      runPerHour: 3000,
    });
  });
  it("flatbed on double wall runs at the DW speed and adds hand stripping", () => {
    const inp = diecutEngine.normalize(
      {
        ...diecutEngine.defaults(ctx),
        board: { ...C_SW, wall: "DW", flute: "BC", grade: "ECT48" },
        dcMachine: "flatbed",
        stripDiff: 2,
      },
      ctx,
    );
    const c = diecutEngine.calc(inp, ctx).columns[0];
    expect(c?.values.m_flatbed).toBeCloseTo(60 / 300 / inp.orderSheets[0]!.up, 12);
    expect(c?.values.strip).toBeCloseTo(0.08, 12);
  });
});

describe("normalize", () => {
  it("is tolerant: junk takes the style's defaults", () => {
    const n = slottedEngine.normalize(
      { L: "abc", flaps: "XYZ", machines: { ritesize: true }, columns: null },
      ctx,
    );
    expect(n.L).toBe(12);
    expect(n.flaps).toBe("RSC");
    expect(n.machines.aopack).toBe(true);
    expect(n.columns.mode).toBe("qty");
  });
  it("describes the box with both sizes", () => {
    const d = slottedEngine.describe(slotted(), ctx);
    expect(d.title).toBe("SW RSC 12 × 9 × 13 ID");
    expect(d.lines[0]).toBe("SW RSC · 12 × 9 × 13 in ID (outside 12.3125 × 9.3125 × 13.625)");
    expect(d.dimsAre).toBe("ID");
  });
});

describe("pallets and trucks", () => {
  // Made-up pallet rates: 40 × 48 pallet, 2 in overhang, 30 in stack, 98 × 636 trailer.
  const pctx = makeCtx({ rates: { ...RATES, palletLoadHeightIn: 30 } });
  // RSC on C flute (allowances 3/16, 3/16, 3/8; caliper 5/32): panels L 12 3/16, W 8 13/16,
  // depth 13 3/16 and flaps 4 13/32, so the blank is 22 × 43 15/32. Glued, it ships knocked
  // down: 22 × (12 3/16 + 8 13/16) = 22 × 21, two calipers (5/16 in) thick.
  const luke = (patch: Partial<BoxesInputs> = {}) =>
    slottedEngine.normalize(
      {
        ...slottedEngine.defaults(pctx),
        board: C_SW,
        L: 12,
        W: 8.625,
        D: 12.8125,
        columns: { mode: "qty", values: [1000, 5000, 20000] },
        ...patch,
      },
      pctx,
    );
  const freight = (patch: Partial<BoxesInputs["freight"]>) => ({
    freight: { ...slottedEngine.defaults(pctx).freight, ...patch },
  });

  it("works out the quantity per pallet for a glued box, knocked down", () => {
    const r = slottedEngine.calc(luke(), pctx);
    const p = r.pallet;
    expect(p?.piece).toEqual({ w: 22, l: 21 });
    expect(p?.folded).toBe(true);
    // 44 × 52 of room: 2 × 2 either way; turned is 42 × 44, 1 in over each side (vs 2).
    // ⌊30 ÷ 5/16⌋ = 96 layers × 4 = 384.
    expect([p?.load.perLayer, p?.load.text, p?.load.layers, p?.perPallet]).toEqual([
      4,
      "2 × 2 turned",
      96,
      384,
    ]);
    expect(p?.typed).toBe(false);
    // Footprint 42 × 48: straight 2 × ⌊636 ÷ 48⌋ = 26, turned 2 × ⌊636 ÷ 42⌋ = 30.
    expect([p?.truck.pallets, p?.perTruck]).toEqual([30, 11520]);
    expect(r.summary.find((s) => s.label === "Per pallet")?.value).toContain(
      "384 (4 a layer, 2 × 2 turned, × 96 layers)",
    );
    expect(r.summary.find((s) => s.label === "Truck")?.value).toBe(
      "30 pallets (2 across × 15) · 11,520 boxes a truck",
    );
  });

  it("pallets and truck loads per column, with no truck rate", () => {
    const r = slottedEngine.calc(luke(), pctx);
    // ⌈1,000 ÷ 384⌉ = 3, ⌈5,000 ÷ 384⌉ = 14, ⌈20,000 ÷ 384⌉ = 53; loads ÷ 11,520.
    expect(r.columns.map((c) => c.values.pallets)).toEqual([3, 14, 53]);
    expect(r.columns.map((c) => Number(c.values.truckLoads).toFixed(4))).toEqual([
      (1000 / 11520).toFixed(4),
      (5000 / 11520).toFixed(4),
      (20000 / 11520).toFixed(4),
    ]);
    const shipping = r.rows.filter((x) => x.key === "pallets" || x.key === "truckLoads");
    expect(shipping.map((x) => [x.label, x.section])).toEqual([
      ["Pallets (384 per pallet)", "Shipping"],
      ["Truck loads (11,520 a truck)", undefined],
    ]);
    expect(r.columns.every((c) => c.values.freightPc === 0)).toBe(true);
  });

  it("a typed quantity per pallet wins", () => {
    const r = slottedEngine.calc(luke(freight({ perPallet: 300 })), pctx);
    expect([r.pallet?.typed, r.pallet?.perPallet, r.pallet?.perTruck]).toEqual([true, 300, 9000]);
    expect(r.columns.map((c) => c.values.pallets)).toEqual([4, 17, 67]);
    expect(r.summary.find((s) => s.label === "Per pallet")?.value).toContain(
      "300 (typed; worked out 384",
    );
  });

  it("truck freight per piece from the pallets per truck, or spread over the order qty", () => {
    // $900 a truck. 1,000 and 5,000 fit one truck (11,520): 900 ÷ qty; 20,000 needs two.
    const auto = slottedEngine.calc(luke(freight({ truck: 900 })), pctx);
    expect(auto.columns.map((c) => c.values.freightPc)).toEqual([0.9, 0.18, 0.09]);
    // Typed 300 a pallet: 9,000 a truck, so 20,000 needs three: 2,700 ÷ 20,000.
    const typed = slottedEngine.calc(luke(freight({ truck: 900, perPallet: 300 })), pctx);
    expect(typed.columns.map((c) => c.values.freightPc)).toEqual([0.9, 0.18, 0.135]);
    // An order qty spreads one truck over it, whatever the column.
    const spread = slottedEngine.calc(luke(freight({ truck: 900, orderQty: 750 })), pctx);
    expect(spread.columns.map((c) => c.values.freightPc)).toEqual([1.2, 1.2, 1.2]);
  });

  it("the spec takes the quantity per pallet in use, and the job notes say how it ships", () => {
    const specOf = (inp: BoxesInputs) => {
      const col = slottedEngine.calc(inp, pctx).columns[0];
      if (!col) throw new Error("no column");
      return slottedEngine.toSpec(inp, col, pctx);
    };
    const auto = specOf(luke(freight({ truck: 900 })));
    expect(auto.palletQty).toBe(384);
    expect(auto.jobNotes).toContain("Freight: truck $900.00 · 384 per pallet · 30 pallets/truck");
    expect(auto.jobNotes.some((n) => n.startsWith("Pallet: 384 (4 a layer"))).toBe(true);
    expect(specOf(luke(freight({ perPallet: 300 }))).palletQty).toBe(300);
  });

  it("a knocked-down box is not bundled unless the quote says, then rounds to whole bundles", () => {
    // 384 a pallet worked out (above). The rates' box default is none.
    const none = slottedEngine.calc(luke(), pctx).pallet;
    expect([none?.bundleQty, none?.worked, none?.bundles, none?.perPallet]).toEqual([
      0,
      384,
      null,
      384,
    ]);
    // Bundles of 25: 15 bundles, 375. Of 15: 25 bundles, 375.
    const b25 = slottedEngine.calc(luke(freight({ bundleQty: 25 })), pctx);
    expect([b25.pallet?.bundleQty, b25.pallet?.perPallet, b25.pallet?.bundles]).toEqual([
      25, 375, 15,
    ]);
    expect(b25.pallet?.load.perPallet).toBe(384);
    // Pallets and trucks follow the rounded figure: 30 pallets × 375 = 11,250 a truck.
    expect(b25.pallet?.perTruck).toBe(11250);
    // ⌈1,000 ÷ 375⌉ = 3, ⌈5,000 ÷ 375⌉ = 14, ⌈20,000 ÷ 375⌉ = 54.
    expect(b25.columns.map((c) => c.values.pallets)).toEqual([3, 14, 54]);
    expect(b25.summary.find((s) => s.label === "Per pallet")?.value).toContain(
      "375 in 15 bundles of 25 (4 a layer, 2 × 2 turned, × 96 layers = 384)",
    );
    const b15 = slottedEngine.calc(luke(freight({ bundleQty: 15 })), pctx).pallet;
    expect([b15?.perPallet, b15?.bundles]).toEqual([375, 25]);
    // The rates can bundle boxes by default.
    const bundledRates = makeCtx({
      rates: { ...RATES, palletLoadHeightIn: 30, bundleQtyFolded: 25 },
    });
    expect(
      slottedEngine.calc(slottedEngine.normalize(luke(), bundledRates), bundledRates).pallet
        ?.perPallet,
    ).toBe(375);
  });

  it("flat work bundles in 25s unless the quote says otherwise", () => {
    const pad = (fr: Partial<BoxesInputs["freight"]> = {}) =>
      padEngine.calc(
        padEngine.normalize(
          {
            ...padEngine.defaults(pctx),
            board: C_SW,
            freight: { ...padEngine.defaults(pctx).freight, ...fr },
          },
          pctx,
        ),
        pctx,
      ).pallet;
    // 3,072 worked out (below): 3,050 in 25s, 3,060 in 15s, 3,072 with no bundles.
    expect(pad()?.perPallet).toBe(3050);
    expect(pad({ bundleQty: 15 })?.perPallet).toBe(3060);
    expect(pad({ bundleQty: 0 })?.perPallet).toBe(3072);
  });

  it("a typed quantity per pallet stays as typed, bundled or not", () => {
    const r = slottedEngine.calc(luke(freight({ perPallet: 310, bundleQty: 25 })), pctx).pallet;
    // 310 is not whole bundles of 25: kept, and says no bundle count.
    expect([r?.typed, r?.perPallet, r?.worked, r?.bundles]).toEqual([true, 310, 375, null]);
    const whole = slottedEngine.calc(luke(freight({ perPallet: 300, bundleQty: 25 })), pctx);
    expect(whole.pallet?.bundles).toBe(12);
    expect(whole.summary.find((s) => s.label === "Per pallet")?.value).toContain(
      "300 (typed; worked out 375 in 15 bundles of 25",
    );
  });

  it("the spec takes the bundle quantity", () => {
    const specOf = (inp: BoxesInputs) => {
      const col = slottedEngine.calc(inp, pctx).columns[0];
      if (!col) throw new Error("no column");
      return slottedEngine.toSpec(inp, col, pctx);
    };
    expect(specOf(luke(freight({ bundleQty: 25 })))).toMatchObject({
      palletQty: 375,
      bundleQty: 25,
    });
    expect(specOf(luke()).bundleQty).toBeUndefined();
  });

  it("this job's pallet and stack height override the rates", () => {
    // 48 × 40: room 52 × 44, 2 × 2 straight (44 × 42, no overhang); 15 in: 48 layers.
    const r = slottedEngine.calc(luke(freight({ palletW: 48, palletL: 40, loadHeight: 15 })), pctx);
    expect([r.pallet?.load.text, r.pallet?.load.layers, r.pallet?.perPallet]).toEqual([
      "2 × 2",
      48,
      192,
    ]);
  });

  it("flat work ships at the blank size, one caliper thick", () => {
    const pad = padEngine.calc(
      padEngine.normalize({ ...padEngine.defaults(pctx), board: C_SW }, pctx),
      pctx,
    );
    // 11 × 11: 4 × 4 in 44 × 52; ⌊30 ÷ 5/32⌋ = 192 layers = 3,072.
    expect(pad.pallet).toMatchObject({
      piece: { w: 11, l: 11 },
      folded: false,
      load: { perPallet: 3072 },
    });
    const tray = trayEngine.calc(
      trayEngine.normalize({ ...trayEngine.defaults(pctx), board: C_SW }, pctx),
      pctx,
    );
    expect(tray.pallet).toMatchObject({ piece: { w: 18.5625, l: 22.5625 }, folded: false });
    const wrap = wrapEngine.calc(
      wrapEngine.normalize({ ...wrapEngine.defaults(pctx), board: C_SW }, pctx),
      pctx,
    );
    expect(wrap.pallet?.folded).toBe(false);
    const dc = diecutEngine.calc(
      diecutEngine.normalize({ ...diecutEngine.defaults(pctx), board: C_SW }, pctx),
      pctx,
    );
    expect(dc.pallet).toMatchObject({ piece: { w: 12, l: 20 }, folded: false });
  });

  it("specialty: FOL top RSC bottom folds at (blank length − tab) ÷ 2; two-piece ships flat", () => {
    const sp = (boxType: string) =>
      specialtyEngine.calc(
        specialtyEngine.normalize(
          { ...specialtyEngine.defaults(pctx), boxType, L: 12, W: 9, D: 13, glueTab: 2 },
          pctx,
        ),
        pctx,
      ).pallet;
    // l = (12 + 9) × 2 + 1.25 + 2 = 45.25, w = 13.5 + 13 + 0.5 = 27: folded 27 × 21 5/8.
    expect(sp("dw-fol-rsc")).toMatchObject({ piece: { w: 27, l: 21.625 }, folded: true });
    expect(sp("two-piece")?.folded).toBe(false);
  });

  it("an oversize blank warns and ships one a layer", () => {
    const pad = padEngine.normalize(
      {
        ...padEngine.defaults(pctx),
        board: C_SW,
        L: 60,
        W: 50,
        padSheet: { mode: "custom", stockW: 48, stockL: 80 },
      },
      pctx,
    );
    const r = padEngine.calc(pad, pctx);
    expect([r.pallet?.load.oversize, r.pallet?.load.perLayer]).toEqual([true, 1]);
    expect(r.warnings.some((w) => w.includes("bigger than the 40 × 48 pallet"))).toBe(true);
  });

  it("a laminated box's pieces work out no pallet", () => {
    const p = priceSlottedPiece(
      { flaps: "SLEEVE", board: C_SW, L: 12, W: 9, D: 13, machine: "aopack" },
      [1020],
      pctx,
    );
    expect(p.result.pallet).toBeUndefined();
    expect(p.result.rows.some((x) => x.key === "pallets")).toBe(false);
    expect(p.toSpec(p.columns[0] as never).palletQty).toBeUndefined();
  });
});

describe("a size left out", () => {
  const box = (sizes: { L?: number; W?: number; D?: number }) =>
    slottedEngine.normalize({ ...slottedEngine.defaults(ctx), L: 12, W: 9, D: 13, ...sizes }, ctx);

  it("names the sizes the box needs", () => {
    expect(missingBoxSize(box({}))).toBeNull();
    expect(missingBoxSize(box({ L: 0 }))).toBe("length");
    expect(missingBoxSize(box({ W: 0, D: 0 }))).toBe("width and depth");
    // A pad is flat, and another kind of quote has no box to check.
    expect(
      missingBoxSize(padEngine.normalize({ ...padEngine.defaults(ctx), L: 40, W: 40, D: 0 }, ctx)),
    ).toBeNull();
    expect(missingBoxSize({ unitCost: 3 })).toBeNull();
  });

  it("warns beside the prices", () => {
    expect(slottedEngine.calc(box({ L: 0 }), ctx).warnings).toContain(
      "Enter the length of the box: it is priced and described without.",
    );
    expect(slottedEngine.calc(box({}), ctx).warnings.join()).not.toContain("Enter the");
  });
});
