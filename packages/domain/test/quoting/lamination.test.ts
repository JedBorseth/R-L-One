import { describe, expect, it } from "vitest";
import type { BoardSpec } from "../../src/Quote.ts";
import type { BoardPricer, BoardResolution } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS } from "../../src/quoting/common.ts";
import { priceSlottedPiece } from "../../src/quoting/types/boxes.ts";
import {
  LAMINATION_DEFAULT_RATES,
  type LaminationInputs,
  laminationEngine,
  laminationInnerOwnSize,
  laminationPieceBlank,
  laminationPieceBlanks,
  laminationPieceDims,
} from "../../src/quoting/types/lamination.ts";
import type { QuotingContext } from "../../src/quoting/types.ts";

/**
 * Laminated quotes with made-up rates and a made-up board book (ZZ). The laminating terms are
 * worked by hand from rl-erp's laminate.js; each piece's cost is worked by hand from the boxes
 * formulas (material = $/MSF × sq ft ÷ 1000 × waste, machine $/pc, set-up ÷ quantity) on the
 * blank the Slotted boxes engine lays out.
 */

const num = (v: unknown) => (typeof v === "number" ? v : 0);

// A flat made-up book: $500/MSF, no set-up charge.
const fakePricer = (opts: { readonly fail?: boolean } = {}): BoardPricer => {
  const resolve = (spec: BoardSpec): BoardResolution => ({
    ok: !opts.fail,
    bookCode: "ZZBOOK",
    supplier: "ZZ Board",
    currency: "CAD",
    tier: { key: "t1", label: "Any", minMsf: 0 },
    basePerMSF: 500,
    adders: [],
    surchargePct: 0,
    perMSF: 500,
    perMSFCAD: opts.fail ? 0 : 500,
    setupCharge: 0,
    label: `ZZ ${spec.grade}`,
    warnings: [],
    ...(opts.fail ? { reason: "No ZZ book sells it" } : {}),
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
};

// Made-up boxes rates: no benefits, round machine numbers, small runs only under 1,000 sq ft.
const BOX_RATES = {
  machines: [
    { key: "aopack", wages: 100, glue: 0, dies: 0, hydro: 0, ink: 0, setupHrs: 0.5, pcsPerHr: 500 },
    { key: "jumbo", wages: 120, glue: 0, dies: 0, hydro: 0, ink: 0, setupHrs: 0.5, pcsPerHr: 600 },
    {
      key: "jumboprint",
      wages: 120,
      glue: 0,
      dies: 0,
      hydro: 0,
      ink: 0,
      setupHrs: 1,
      pcsPerHr: 600,
    },
  ],
  smallSqft: 1000,
  wasteNormal: 1.05,
  printMaterialPct: 5,
  printSetupMinPerColour: 15,
  inkPerMSF: 10,
};
// Made-up lamination rates.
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

const makeCtx = (opts: { readonly fail?: boolean } = {}): QuotingContext => ({
  settings: {
    ...DEFAULT_SETTINGS,
    benefits: { cpp: 0, ei: 0, wcb: 0, holidays: 0, stat: 0, misc: 0 },
    oversPct: 3,
  },
  savedRates: (key) => (key === "boxes" ? BOX_RATES : key === "lamination" ? LAM_RATES : undefined),
  board: fakePricer(opts),
  today: "2026-12-12",
});
const ctx = makeCtx();

const quote = (patch: Record<string, unknown> = {}): LaminationInputs =>
  laminationEngine.normalize({ ...laminationEngine.defaults(ctx), ...patch }, ctx);
const piece = (which: "outer" | "inner", patch: Record<string, unknown>) => ({
  ...laminationEngine.defaults(ctx)[which],
  ...patch,
});
const col = (inputs: LaminationInputs, qty: number) => {
  const c = laminationEngine.calc(inputs, ctx).columns.find((x) => x.qty === qty);
  if (!c) throw new Error(`no column ${qty}`);
  return c;
};

describe("defaults and rates", () => {
  it("starts from the rate table: crew, rates, margin and quantities", () => {
    const d = laminationEngine.defaults(ctx);
    expect(d.lam).toEqual({
      setupMin: 60,
      crew: 2,
      ratePerPerson: 20,
      speed: 100,
      adhesivePerMSF: 10,
      spoilPct: 2,
    });
    expect(d.marginPct).toBe(20);
    expect(d.columns).toEqual({ mode: "qty", values: [1000, 5000] });
  });

  it("has placeholder defaults and merges saved rates over them", () => {
    const bare: QuotingContext = { ...ctx, savedRates: () => undefined };
    expect(laminationEngine.rates(bare)).toEqual(LAMINATION_DEFAULT_RATES);
    const merged = laminationEngine.rates({
      ...ctx,
      savedRates: (k) => (k === "lamination" ? { crew: 5 } : undefined),
    }) as typeof LAMINATION_DEFAULT_RATES;
    expect(merged.crew).toBe(5);
    expect(merged.speed).toBe(LAMINATION_DEFAULT_RATES.speed);
  });
});

describe("sizes", () => {
  it("makes both pieces the same size: the box inside", () => {
    const d = laminationPieceDims(quote());
    expect(d.outer).toEqual({ L: 12, W: 10, D: 8 });
    expect(d.inner).toEqual(d.outer);
  });

  it("uses the outer's typed size once it is complete; the inner follows", () => {
    const typed = laminationPieceDims(quote({ outer: piece("outer", { L: 11, W: 9, D: 7 }) }));
    expect(typed.outer).toEqual({ L: 11, W: 9, D: 7 });
    expect(typed.inner).toEqual({ L: 11, W: 9, D: 7 });
    // Not typed in full: the box inside.
    expect(laminationPieceDims(quote({ outer: piece("outer", { L: 14 }) })).outer).toEqual({
      L: 12,
      W: 10,
      D: 8,
    });
    // An older quote that still followed the box inside: the size it once had is not used.
    const followed = quote({ outer: piece("outer", { auto: true, L: 11, W: 9, D: 7 }) });
    expect([followed.outer.L, followed.outer.W, followed.outer.D]).toEqual([null, null, null]);
    expect(laminationPieceDims(followed).outer).toEqual({ L: 12, W: 10, D: 8 });
    // An older quote with its own size ticked off "automatic" keeps it.
    expect(
      laminationPieceDims(quote({ outer: piece("outer", { auto: false, L: 11, W: 9, D: 7 }) }))
        .outer,
    ).toEqual({ L: 11, W: 9, D: 7 });
    // A typed size on the inner (an older quote) is ignored.
    const old = quote({ inner: piece("inner", { auto: false, flaps: "RSC", L: 11, W: 9, D: 7 }) });
    expect(old.inner.flaps).toBe("SLEEVE");
    expect(laminationPieceDims(old).inner).toEqual({ L: 12, W: 10, D: 8 });
  });
});

describe("the inner's own size", () => {
  // The outer 12 × 10 × 8 (the box inside), the inner sleeve 11.75 × 9.75 × 7.5 with a 1.5" tab.
  const own = quote({
    inner: piece("inner", { ownSize: true, L: 11.75, W: 9.75, D: 7.5, glueTab: 1.5 }),
  });

  it("starts at the outer's size, and an older quote's inner keeps it", () => {
    const d = quote();
    expect([d.inner.ownSize, d.inner.L, d.inner.blankW]).toEqual([false, null, null]);
    expect(laminationInnerOwnSize(d)).toBe(false);
    // An older quote saved sizes on the inner without `ownSize`: they are not read.
    const old = quote({ inner: piece("inner", { L: 11, W: 9, D: 7, blankW: 30, blankL: 40 }) });
    expect([old.inner.L, old.inner.blankW]).toEqual([null, null]);
    expect(col(old, 1000).costPerPc).toBeCloseTo(col(d, 1000).costPerPc, 12);
  });

  it("makes the inner to its own size, typed in full, with its own glue tab", () => {
    expect(laminationPieceDims(own)).toEqual({
      outer: { L: 12, W: 10, D: 8 },
      inner: { L: 11.75, W: 9.75, D: 7.5 },
    });
    expect(laminationInnerOwnSize(own)).toBe(true);
    // Not typed in full: the outer's.
    const part = quote({ inner: piece("inner", { ownSize: true, L: 11.75, W: 9.75, D: 0 }) });
    expect(laminationPieceDims(part).inner).toEqual({ L: 12, W: 10, D: 8 });
    expect(laminationInnerOwnSize(part)).toBe(false);
  });

  it("prices each piece on its own blank, the outer's unchanged", () => {
    const r = laminationEngine.calc(own, ctx);
    const base = laminationEngine.calc(quote(), ctx);
    const blankOf = (x: typeof r, label: string) =>
      x.summary.find((s) => s.label === label)?.value.split(" · ")[0];
    expect(blankOf(r, "Outer piece blank")).toBe(blankOf(base, "Outer piece blank"));
    // A sleeve: as tall as its depth, around its panels and its own glue tab (the closing panel a
    // B caliper short): 1.5 + 9.875 + 11.875 + 9.875 + 11.75 = 44.875.
    expect(blankOf(r, "Inner piece blank")).toBe("7.5 × 44.875 in");
    const c = col(own, 1000);
    const b = col(quote(), 1000);
    expect(c.values.outerBoard).toBeCloseTo(num(b.values.outerBoard), 12);
    expect(num(c.values.innerBoard)).toBeLessThan(num(b.values.innerBoard));
    // Each piece's sheet: the inner's is its own blank.
    const inner = c.orderSheets.find((s) => s.key.startsWith("inner-"));
    expect([inner?.sheetW, inner?.sheetL]).toEqual([7.5, 44.875]);
    expect(r.summary.find((s) => s.label === "Inner piece")?.value).toBe(
      "Sleeve · B flute ECT32 · inside 11.75 × 9.75 × 7.5",
    );
    expect(laminationEngine.describe(own, ctx).lines[2]).toBe(
      "Inner: Sleeve 11.75 × 9.75 × 7.5 in ID, B flute ECT32",
    );
  });

  it("gives a won quote's item the sleeve's own blank and panels", () => {
    const s = laminationEngine.toSpec(own, col(own, 1000), ctx);
    expect(s.innerSize).toEqual({
      blankWidthIn: 7.5,
      blankLengthIn: 44.875,
      crossIn: [1.5, 9.875, 11.875, 9.875, 11.75],
    });
    const sleeve = s.sheets.find((x) => x.key === "inner-sleeve");
    expect([sleeve?.sheetW, sleeve?.sheetL, sleeve?.up, sleeve?.sheets]).toEqual([
      7.5, 44.875, 1, 1051,
    ]);
    // The item's blank and scores stay the outer's.
    expect(s.blankLengthIn).toBe(
      laminationEngine.toSpec(quote(), col(quote(), 1000), ctx).blankLengthIn,
    );
    const notes = s.jobNotes.slice(s.jobNotes.indexOf("Inner piece —") + 1, -1);
    expect(notes[0]).toBe(
      "  Sleeve, its own size: inside 11.75 × 9.75 × 7.5 in, blank 7.5 × 44.875 in, scored at 1.5 | 9.875 | 11.875 | 9.875 | 11.75",
    );
    // Following the outer, the item keeps no size for it.
    expect(laminationEngine.toSpec(quote(), col(quote(), 1000), ctx).innerSize).toBeUndefined();
  });

  it("cuts either piece from a stock sheet when one is chosen", () => {
    const stockSheet = { w: 48, l: 96 };
    // Usually both are ordered to size.
    expect(quote().outer.stockSheet).toBeNull();
    const base = laminationEngine.toSpec(quote(), col(quote(), 1000), ctx);
    expect([base.stockSheet, base.innerBoard?.stockSheet]).toEqual([undefined, undefined]);

    const I = quote({
      inner: piece("inner", { stockSheet }),
      outer: piece("outer", { stockSheet }),
    });
    const c = col(I, 1000);
    expect(c.values.glueSqft).toBeCloseTo(col(quote(), 1000).values.glueSqft as number, 12);
    for (const which of ["outer", "inner"] as const) {
      const b = laminationPieceBlank(I, which, ctx);
      const up = Math.floor(48 / b.w) * Math.floor(96 / b.l);
      expect(up).toBeGreaterThan(1);
      const sheet = c.orderSheets.find((s) => s.key.startsWith(which));
      expect(sheet).toMatchObject({ sheetW: 48, sheetL: 96, up });
    }
    const s = laminationEngine.toSpec(I, c, ctx);
    expect(s.stockSheet).toEqual(stockSheet);
    expect(s.innerBoard?.stockSheet).toEqual(stockSheet);
    expect(s.numberUp).toBe(c.orderSheets[0]?.up);
    // The item's sleeve comes off the sheets that were priced.
    const priced = c.orderSheets.find((x) => x.key.startsWith("inner"));
    expect(s.sheets.find((x) => x.key === "inner-sleeve")).toMatchObject({
      sheetW: 48,
      sheetL: 96,
      up: priced?.up,
      sheets: priced?.sheets,
    });
  });

  it("cuts a piece quoted by its blank from a stock sheet", () => {
    const B = quote({
      sizeBy: "blank",
      blankW: 20,
      blankL: 46,
      outer: piece("outer", { stockSheet: { w: 48, l: 96 } }),
    });
    const s = laminationEngine.toSpec(B, col(B, 1000), ctx);
    // 20 × 46 on 48 × 96: 2 across, 2 along. The item's blank stays the blank.
    expect(s).toMatchObject({
      blankWidthIn: 20,
      blankLengthIn: 46,
      numberUp: 4,
      stockSheet: { w: 48, l: 96 },
      orderedSheet: { widthIn: 48, lengthIn: 96, custom: false },
    });
    expect(s.innerBoard?.stockSheet).toBeUndefined();
  });

  it("cuts the inner to its own blank when quoted by the blank", () => {
    const B = quote({
      sizeBy: "blank",
      blankW: 40,
      blankL: 48,
      inner: piece("inner", { ownSize: true, blankW: 38, blankL: 46 }),
    });
    expect(laminationPieceBlanks(B)).toEqual({ outer: { w: 40, l: 48 }, inner: { w: 38, l: 46 } });
    const c = col(B, 1000);
    expect(c.orderSheets.map((s) => [s.key, s.sheetW, s.sheetL])).toEqual([
      ["outer-blank", 40, 48],
      ["inner-blank", 38, 46],
    ]);
    // Glue over the smaller blank.
    expect(c.values.glueSqft).toBeCloseTo((38 * 46) / 144, 9);
    const r = laminationEngine.calc(B, ctx);
    expect(r.summary).toContainEqual({
      label: "Quoted by blank",
      value: "outer 40 × 48 in, inner 38 × 46 in",
    });
    const s = laminationEngine.toSpec(B, c, ctx);
    expect(s.innerSize).toEqual({ blankWidthIn: 38, blankLengthIn: 46, crossIn: [] });
    expect([s.blankWidthIn, s.blankLengthIn]).toEqual([40, 48]);
    // One side typed: the outer's blank.
    const half = quote({
      sizeBy: "blank",
      blankW: 40,
      blankL: 48,
      inner: piece("inner", { ownSize: true, blankW: 38 }),
    });
    expect(laminationPieceBlanks(half).inner).toEqual({ w: 40, l: 48 });
  });
});

describe("calc", () => {
  const I = quote();
  // 1,000 good laminated pieces at 2% spoilage: 1,020 of each piece made, f = 1.02.
  const made = 1020;
  const f = made / 1000;
  const dims = laminationPieceDims(I);
  const outerSqft = priceSlottedPiece({ ...I.outer, ...dims.outer, machine: "jumbo" }, [made], ctx)
    .geometry.sqftBox;
  const innerSqft = priceSlottedPiece({ ...I.inner, ...dims.inner, machine: "aopack" }, [made], ctx)
    .geometry.sqftBox;

  it("prices each piece on the Slotted boxes engine at the quantity made", () => {
    // Inner: a 12 × 10 × 8 sleeve, blank 8 × 46 (the closing panel a B caliper short) = 2.5556 sq ft.
    expect(innerSqft).toBeCloseTo((8 * 46) / 144, 9);
    const c = col(I, 1000);
    expect(c.values.made).toBe(1020);
    // Inner: board $500/MSF × 2.5556 ÷ 1000 × 1.05 waste; AOpack $100/hr ÷ 500 + 0.5 h × $100 ÷ 1,020.
    const innerBoard = ((500 * innerSqft) / 1000) * 1.05;
    expect(c.values.innerBoard).toBeCloseTo(innerBoard * f, 9);
    expect(c.values.innerMach).toBeCloseTo((0.2 + 50 / made) * f, 9);
    // Outer: Jumbo $120/hr ÷ 600 + 0.5 h × $120 ÷ 1,020.
    const outerBoard = ((500 * outerSqft) / 1000) * 1.05;
    expect(c.values.outerBoard).toBeCloseTo(outerBoard * f, 9);
    expect(c.values.outerMach).toBeCloseTo((0.2 + 60 / made) * f, 9);
  });

  it("adds the laminator, glue and margin", () => {
    const c = col(I, 1000);
    // Crew 2 × $20/hr = $40/hr. Set-up 60 min: $40 ÷ 1,000.
    expect(c.values.lamSetup).toBeCloseTo(0.04, 12);
    // Running: $40/hr ÷ 100 pcs/hr × 1.02.
    expect(c.values.lamRun).toBeCloseTo(0.408, 12);
    // Glue on the smaller blank (the inner): 2.5556 sq ft ÷ 1000 × $10/MSF × 1.02.
    const glue = (((8 * 46) / 144) * 10 * 1.02) / 1000;
    expect(c.values.glue).toBeCloseTo(glue, 12);
    const pieces =
      (((500 * outerSqft) / 1000) * 1.05 + 0.2 + 60 / made) * f +
      (((500 * innerSqft) / 1000) * 1.05 + 0.2 + 50 / made) * f;
    const cost = pieces + 0.04 + 0.408 + glue;
    expect(c.costPerPc).toBeCloseTo(cost, 9);
    // 20% margin: cost ÷ 0.8; no printing, no add-on.
    expect(c.pricePerPc).toBeCloseTo(cost / 0.8, 9);
    expect(c.values.printAdd).toBe(0);
    expect(c.total).toBeCloseTo((cost / 0.8) * 1000, 6);
    expect(c.marginPct).toBeCloseTo(20, 9);
    // Labour: (1 h set-up + 1,020 ÷ 100) × 2 people, + Jumbo 0.5 + 1,020/600, + AOpack 0.5 + 1,020/500.
    expect(c.labourHrs).toBeCloseTo(22.4 + 2.2 + 2.54, 9);
    expect(c.orderSheets.map((s) => [s.key, s.sheets])).toEqual([
      ["outer-blank", 1051], // ⌈1,020 × 1.03⌉
      ["inner-blank", 1051],
    ]);
  });

  it("prints the outer: ink, set-up per colour, the 5% print add-on and plates once", () => {
    const P = quote({
      outer: piece("outer", {
        machine: "jumboprint",
        print: { colours: 2, coverage: 50, plateCost: 200 },
      }),
    });
    const r = laminationEngine.calc(P, ctx);
    const c = r.columns.find((x) => x.qty === 1000);
    const material = ((500 * outerSqft) / 1000) * 1.05;
    // Jumbo printing: $120/hr ÷ 600; set-up 2 colours × 15 min = 0.5 h × $120; ink $10/MSF × 2 × 50%.
    const ink = (outerSqft / 1000) * 10 * 2 * 0.5;
    expect(c?.values.outerMach).toBeCloseTo((0.2 + 60 / made + ink) * f, 9);
    expect(c?.values.printAdd).toBeCloseTo(material * 0.05 * f, 9);
    expect(c?.pricePerPc).toBeCloseTo(num(c?.costPerPc) / 0.8 + material * 0.05 * f, 9);
    expect(r.rows.some((x) => x.key === "printAdd")).toBe(true);
    expect(r.oneTime).toEqual([
      { key: "plates", label: "Printing plates", amount: 200, kind: "plates" },
    ]);
  });

  it("names the outer's colours and charges its custom inks once, on their own line", () => {
    const print = {
      colours: 2,
      coverage: 50,
      plateCost: 0,
      inks: [
        { name: "Black", kind: "stock" as const },
        { name: "PMS 186", kind: "custom" as const },
      ],
    };
    const P = quote({ outer: piece("outer", { machine: "jumboprint", print }) });
    const { inks: _none, ...count } = print;
    const C = quote({ outer: piece("outer", { machine: "jumboprint", print: count }) });
    const at = (q: LaminationInputs, c: QuotingContext) =>
      laminationEngine.calc(q, c).columns.find((x) => x.qty === 1000);
    expect(laminationEngine.calc(P, ctx)).toEqual(laminationEngine.calc(C, ctx));
    const rated: QuotingContext = {
      ...ctx,
      savedRates: (key) =>
        key === "boxes"
          ? { ...(ctx.savedRates("boxes") as object), customInkSetup: 40 }
          : ctx.savedRates(key),
    };
    // $40 over the 1,000 good boxes, however many are made for spoilage.
    expect(at(P, rated)?.values.customInk).toBeCloseTo(0.04, 12);
    expect(at(P, rated)?.values.outerMach).toBeCloseTo(num(at(P, ctx)?.values.outerMach), 9);
    expect(at(P, rated)?.costPerPc).toBeCloseTo(num(at(P, ctx)?.costPerPc) + 0.04, 9);
    expect(at(C, rated)).toEqual(at(C, ctx));
    expect(laminationEngine.describe(P, ctx).lines[1]).toContain(
      "printed 2 colours: Black, PMS 186",
    );
  });

  it("never prints the inner", () => {
    const P = quote({ inner: piece("inner", { machine: "jumboprint" }) });
    expect(P.inner.machine).toBe("jumbo");
  });

  it("warns, piece by piece, when it cannot price", () => {
    const bad = makeCtx({ fail: true });
    const r = laminationEngine.calc(laminationEngine.defaults(bad), bad);
    expect(r.warnings.some((w) => w.startsWith("Outer piece: No board price"))).toBe(true);
    expect(r.warnings.some((w) => w.startsWith("Inner piece: No board price"))).toBe(true);
    expect(r.columns.every((c) => c.unpriced?.startsWith("outer piece: "))).toBe(true);
    // A manual $/MSF on a piece prices it anyway.
    const withOverride = laminationEngine.normalize(
      {
        ...laminationEngine.defaults(bad),
        outer: { ...laminationEngine.defaults(bad).outer, msfOverride: 500 },
      },
      bad,
    );
    const w = laminationEngine.calc(withOverride, bad).warnings;
    expect(w.some((x) => x.startsWith("Outer piece: No board price"))).toBe(false);
    const empty = laminationEngine.calc(quote({ L: 0, W: 0, D: 0 }), ctx);
    expect(empty.warnings).toContain("Enter the box size to work out both blanks.");
  });
});

describe("normalize", () => {
  it("is tolerant: junk takes the defaults", () => {
    const n = laminationEngine.normalize(
      {
        L: "abc",
        outer: { flaps: "XYZ", machine: "laser", L: "", print: { colours: 9 } },
        inner: null,
        lam: { crew: "3" },
        columns: { mode: "sqft", values: [250, 0, "x"] },
      },
      ctx,
    );
    expect(n.L).toBe(12);
    expect(n.outer.flaps).toBe("HSC");
    expect(n.outer.machine).toBe("jumbo");
    expect(n.outer.L).toBeNull();
    expect(n.outer.print.colours).toBe(6);
    expect(n.inner.flaps).toBe("SLEEVE");
    expect(n.lam.crew).toBe(3);
    expect(n.lam.speed).toBe(100);
    expect(n.columns).toEqual({ mode: "qty", values: [250] });
    expect(laminationEngine.normalize(null, ctx)).toEqual(laminationEngine.defaults(ctx));
  });
});

describe("describe and toSpec", () => {
  const P = quote({
    outer: piece("outer", {
      machine: "jumboprint",
      print: { colours: 2, coverage: 50, plateCost: 0 },
    }),
  });

  it("describes both pieces", () => {
    const d = laminationEngine.describe(P, ctx);
    expect(d.title).toBe("Laminated box 12 × 10 × 8 ID");
    expect(d.dims).toEqual({ length: 12, width: 10, depth: 8 });
    expect(d.lines).toEqual([
      "Laminated box · 12 × 10 × 8 in ID (L × W × D)",
      "Outer: HSC, C flute ECT32, printed 2 colours",
      "Inner: Sleeve, B flute ECT32",
      "Laminated together",
    ]);
  });

  it("routes both pieces, then the laminator, and orders both blanks", () => {
    const c = col(P, 1000);
    const s = laminationEngine.toSpec(P, c, ctx);
    expect(s.route.map((r) => [r.machineKey, r.label, r.piece])).toEqual([
      ["jumboprint", "Outer piece: Jumbo printing: 2 colours", "outer"],
      ["aopack", "Inner piece: AOpack", "inner"],
      ["laminator", "Laminate outer and inner (2 people, glue at lamination)", undefined],
    ]);
    const lam = s.route[2];
    expect([lam?.setupMinutes, lam?.runPerHour, lam?.operators, lam?.machineCode]).toEqual([
      60,
      100,
      2,
      "ZZLAM",
    ]);
    expect(s.sheets.map((x) => [x.key, x.sheets])).toEqual([
      ["outer-blank", 1051],
      ["inner-sleeve", 1051],
    ]);
    expect(s.innerSleeve).toBe(true);
    expect(s.printed).toBe(true);
    expect(s.colours).toBe(2);
    expect(s.jobNotes[0]).toBe(
      "Laminated box: 12 × 10 × 8 in ID · 1,000 good pieces (1,020 made, 2% spoilage)",
    );
    expect(s.jobNotes).toContain("Outer piece —");
    expect(s.jobNotes).toContain("Inner piece —");
    expect(s.jobNotes.at(-1)).toBe("Laminate: glue at the laminator, 2 people, set-up 60 min");
  });

  it("keeps only the outer's scores and cuts the sleeve to them, with no size of its own", () => {
    const s = laminationEngine.toSpec(P, col(P, 1000), ctx);
    const scores = s.scores;
    if (!scores) throw new Error("no scores");
    // An HSC outer: depth then flap across, glue tab and four panels around.
    expect(scores.mill).toHaveLength(2);
    expect(scores.cross).toHaveLength(5);
    // The panels add up to the blank to the nearest 1/16", so the docket can cut the sleeve
    // to them (a won quote's spec takes its blank length from them).
    const length = scores.cross.reduce((a, b) => a + b, 0);
    expect(length).toBe(Math.round(s.blankLengthIn * 16) / 16);
    const sleeve = s.sheets.find((x) => x.key === "inner-sleeve");
    expect(sleeve?.sheetW).toBe(scores.mill[0]);
    expect(sleeve?.sheetL).toBe(length);
    expect(sleeve?.up).toBe(1);
    // No note carries a size for the inner but the outer's.
    const inner = s.jobNotes.slice(s.jobNotes.indexOf("Inner piece —") + 1, -1);
    expect(inner[0]).toContain("Sleeve, the same size as the outer");
    expect(inner.join("\n")).not.toMatch(/Blank to order|Slotter panels|corrugator/);
  });
});

describe("quoted by the blank size (an octagon)", () => {
  // Both pieces cut to a 40 × 48 blank: 13.3333 sq ft each.
  const B = quote({ sizeBy: "blank", blankW: 40, blankL: 48 });
  const sqft = (40 * 48) / 144;
  const made = 1020;
  const f = made / 1000;

  it("reads the blank and keeps quoting by inside size by default", () => {
    expect(quote().sizeBy).toBe("inside");
    expect([B.sizeBy, B.blankW, B.blankL]).toEqual(["blank", 40, 48]);
    expect(quote({ sizeBy: "octagon" }).sizeBy).toBe("inside");
  });

  it("cuts both pieces to the one blank, whatever their style or the box size", () => {
    const c = col(B, 1000);
    // Outer on the Jumbo, inner on the AOpack, each board $500/MSF × 13.3333 sq ft × 1.05 waste.
    const board = ((500 * sqft) / 1000) * 1.05;
    expect(c.values.outerBoard).toBeCloseTo(board * f, 9);
    expect(c.values.innerBoard).toBeCloseTo(board * f, 9);
    expect(c.values.outerMach).toBeCloseTo((0.2 + 60 / made) * f, 9);
    expect(c.values.innerMach).toBeCloseTo((0.2 + 50 / made) * f, 9);
    // Glue over the whole blank.
    expect(c.values.glue).toBeCloseTo((sqft / 1000) * 10 * f, 12);
    expect(c.values.glueSqft).toBeCloseTo(sqft, 9);
    // Style and glue tab no longer change the blank.
    const rsc = quote({
      sizeBy: "blank",
      blankW: 40,
      blankL: 48,
      L: 30,
      outer: piece("outer", { flaps: "RSC", glueTab: 3 }),
    });
    expect(col(rsc, 1000).costPerPc).toBeCloseTo(c.costPerPc, 9);
    const r = laminationEngine.calc(B, ctx);
    expect(r.summary).toContainEqual({
      label: "Quoted by blank",
      value: "40 × 48 in, both pieces",
    });
    expect(r.summary.find((x) => x.label === "Outer piece blank")?.value).toMatch(/^40 × 48 in/);
  });

  it("asks for the blank when it is missing", () => {
    const r = laminationEngine.calc(quote({ sizeBy: "blank", blankW: 0, blankL: 48 }), ctx);
    expect(r.warnings).toContain("Enter the blank width and length to price both pieces.");
    expect(r.warnings.some((w) => /work out the blank/.test(w))).toBe(false);
  });

  it("describes and converts the blank, with no scores worked out", () => {
    const d = laminationEngine.describe(B, ctx);
    expect(d.title).toBe("Laminated box 12 × 10 × 8 ID");
    expect(d.lines).toEqual([
      "Laminated box · 12 × 10 × 8 in ID (L × W × D)",
      "Blank 40 × 48 in, outer and inner",
      "Outer: C flute ECT32",
      "Inner: B flute ECT32",
      "Laminated together",
    ]);
    const noBox = quote({ sizeBy: "blank", blankW: 40, blankL: 48, L: 0, W: 0, D: 0 });
    expect(laminationEngine.describe(noBox, ctx).title).toBe("Laminated blank 40 × 48");
    expect(laminationEngine.describe(noBox, ctx).dims).toBeNull();

    const s = laminationEngine.toSpec(B, col(B, 1000), ctx);
    expect([s.blankWidthIn, s.blankLengthIn, s.numberUp]).toEqual([40, 48, 1]);
    expect(s.scores).toBeUndefined();
    expect(s.innerSleeve).toBe(true);
    expect(s.innerBoard?.board.flute).toBe("B");
    expect(s.route.map((r) => [r.machineKey, r.piece])).toEqual([
      ["jumbo", "outer"],
      ["aopack", "inner"],
      ["laminator", undefined],
    ]);
    expect(s.sheets.map((x) => [x.key, x.sheetW, x.sheetL, x.sheets])).toEqual([
      ["outer-blank", 40, 48, 1051],
      ["inner-blank", 40, 48, 1051],
    ]);
    expect(s.jobNotes).toContain("Scores: none worked out from a blank; add them on the item");
  });
});
