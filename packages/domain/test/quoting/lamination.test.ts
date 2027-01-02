import { describe, expect, it } from "vitest";
import type { BoardPricer, BoardResolution } from "../../src/quoting/board.ts";
import { priceSlottedPiece } from "../../src/quoting/types/boxes.ts";
import {
  LAMINATION_DEFAULT_RATES,
  laminationEngine,
  laminationInnerOwnSize,
  laminationPieceBlank,
  laminationPieceBlanks,
  laminationPieceDims,
} from "../../src/quoting/types/lamination.ts";
import {
  boardAnswer,
  contextOn,
  machineRow,
  NO_BENEFITS,
  near,
  pricerOf,
  quoting,
  summaryLine,
} from "./support.ts";

/**
 * Laminated quotes with made-up rates and a made-up board book (ZZ). The laminating terms are
 * worked by hand from rl-erp's laminate.js; each piece's cost is worked by hand from the boxes
 * formulas (material = $/MSF × sq ft ÷ 1000 × waste, machine $/pc, set-up ÷ quantity) on the
 * blank the Slotted boxes engine lays out.
 */

const num = (v: unknown) => (typeof v === "number" ? v : 0);

// A flat made-up book: $500/MSF, no set-up charge.
const flat = (over: Partial<BoardResolution> = {}) =>
  pricerOf((spec) =>
    boardAnswer(500, {
      tier: { key: "t1", label: "Any", minMsf: 0 },
      label: `ZZ ${spec.grade}`,
      ...over,
    }),
  );

// Made-up boxes rates: no benefits, round machine numbers, small runs only under 1,000 sq ft.
const BOX_RATES = {
  machines: [
    machineRow("aopack", 100, 0.5, 500),
    machineRow("jumbo", 120, 0.5, 600),
    machineRow("jumboprint", 120, 1, 600),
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

const ctxOn = (board: BoardPricer, boxRates: object = {}) =>
  contextOn(
    board,
    { boxes: { ...BOX_RATES, ...boxRates }, lamination: LAM_RATES },
    { benefits: NO_BENEFITS, oversPct: 3 },
  );
const ctx = ctxOn(flat());

const { read: quote, calc, column, describe: described, spec } = quoting(laminationEngine, ctx);
const piece = (which: "outer" | "inner", patch: Record<string, unknown>) => ({
  ...laminationEngine.defaults(ctx)[which],
  ...patch,
});

describe("defaults and rates", () => {
  it("starts from the rate table's quantities", () => {
    const d = laminationEngine.defaults(ctx);
    expect(d.columns).toEqual({ mode: "qty", values: [1000, 5000] });
  });

  it("has placeholder defaults and merges saved rates over them", () => {
    expect(laminationEngine.rates(contextOn(flat()))).toEqual(LAMINATION_DEFAULT_RATES);
    const merged = laminationEngine.rates(contextOn(flat(), { lamination: { crew: 5 } }));
    expect(merged).toMatchObject({ crew: 5, speed: LAMINATION_DEFAULT_RATES.speed });
  });
});

describe("sizes", () => {
  it("uses the outer's typed size once it is complete; the inner follows", () => {
    const dims = (outer: Record<string, unknown>) =>
      laminationPieceDims(quote({ outer: piece("outer", outer) }));
    const typed = { L: 11, W: 9, D: 7 };
    const inside = { L: 12, W: 10, D: 8 };
    expect(dims(typed)).toEqual({ outer: typed, inner: typed });
    // Not typed in full: the box inside.
    expect(dims({ L: 14 }).outer).toEqual(inside);
    // An older quote that still followed the box inside: the size it once had is not used.
    const followed = quote({ outer: piece("outer", { auto: true, ...typed }) });
    expect(followed.outer).toMatchObject({ L: null, W: null, D: null });
    expect(laminationPieceDims(followed).outer).toEqual(inside);
    // An older quote with its own size ticked off "automatic" keeps it.
    expect(dims({ auto: false, ...typed }).outer).toEqual(typed);
    // A typed size on the inner (an older quote) is ignored.
    const old = quote({ inner: piece("inner", { auto: false, flaps: "RSC", ...typed }) });
    expect(old.inner.flaps).toBe("SLEEVE");
    expect(laminationPieceDims(old).inner).toEqual(inside);
  });
});

describe("the inner's own size", () => {
  // The outer 12 × 10 × 8 (the box inside), the inner sleeve 11.75 × 9.75 × 7.5 with a 1.5" tab.
  const own = quote({
    inner: piece("inner", { ownSize: true, L: 11.75, W: 9.75, D: 7.5, glueTab: 1.5 }),
  });

  it("starts at the outer's size, and an older quote's inner keeps it", () => {
    const d = quote();
    expect(d.inner).toMatchObject({ ownSize: false, L: null, blankW: null });
    expect(laminationInnerOwnSize(d)).toBe(false);
    // An older quote saved sizes on the inner without `ownSize`: they are not read.
    const old = quote({ inner: piece("inner", { L: 11, W: 9, D: 7, blankW: 30, blankL: 40 }) });
    expect(old.inner).toMatchObject({ L: null, blankW: null });
    expect(column(old).costPerPc).toBeCloseTo(column(d).costPerPc, 12);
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
    const r = calc(own);
    const base = calc(quote());
    const blankOf = (x: typeof r, label: string) => summaryLine(x, label)?.split(" · ")[0];
    expect(blankOf(r, "Outer piece blank")).toBe(blankOf(base, "Outer piece blank"));
    // A sleeve: as tall as its depth, around its panels and its own glue tab (the closing panel a
    // B caliper short): 1.5 + 9.875 + 11.875 + 9.875 + 11.75 = 44.875.
    expect(blankOf(r, "Inner piece blank")).toBe("7.5 × 44.875 in");
    const c = column(own);
    const b = column(quote());
    expect(c.values.outerBoard).toBeCloseTo(num(b.values.outerBoard), 12);
    expect(num(c.values.innerBoard)).toBeLessThan(num(b.values.innerBoard));
    // Each piece's sheet: the inner's is its own blank.
    const inner = c.orderSheets.find((s) => s.key.startsWith("inner-"));
    expect(inner).toMatchObject({ sheetW: 7.5, sheetL: 44.875 });
    expect(summaryLine(r, "Inner piece")).toBe(
      "Sleeve · B flute ECT32 · inside 11.75 × 9.75 × 7.5",
    );
    expect(described(own).lines[2]).toBe("Inner: Sleeve 11.75 × 9.75 × 7.5 in ID, B flute ECT32");
  });

  it("gives a won quote's item the sleeve's own blank and panels", () => {
    const s = spec(own);
    expect(s.innerSize).toEqual({
      blankWidthIn: 7.5,
      blankLengthIn: 44.875,
      crossIn: [1.5, 9.875, 11.875, 9.875, 11.75],
    });
    const sleeve = s.sheets.find((x) => x.key === "inner-sleeve");
    expect(sleeve).toMatchObject({ sheetW: 7.5, sheetL: 44.875, up: 1, sheets: 1051 });
    // The item's blank and scores stay the outer's.
    expect(s.blankLengthIn).toBe(spec(quote()).blankLengthIn);
    const notes = s.jobNotes.slice(s.jobNotes.indexOf("Inner piece —") + 1, -1);
    expect(notes[0]).toBe(
      "  Sleeve, its own size: inside 11.75 × 9.75 × 7.5 in, blank 7.5 × 44.875 in, scored at 1.5 | 9.875 | 11.875 | 9.875 | 11.75",
    );
    // Following the outer, the item keeps no size for it.
    expect(spec(quote()).innerSize).toBeUndefined();
  });

  it("cuts either piece from a stock sheet when one is chosen", () => {
    const stockSheet = { w: 48, l: 96 };
    // Usually both are ordered to size.
    expect(quote().outer.stockSheet).toBeNull();
    const base = spec(quote());
    expect([base.stockSheet, base.innerBoard?.stockSheet]).toEqual([undefined, undefined]);

    const I = quote({
      inner: piece("inner", { stockSheet }),
      outer: piece("outer", { stockSheet }),
    });
    const c = column(I);
    expect(c.values.glueSqft).toBeCloseTo(column(quote()).values.glueSqft as number, 12);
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
    const s = spec(B);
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
    const c = column(B);
    expect(c.orderSheets.map((s) => [s.key, s.sheetW, s.sheetL])).toEqual([
      ["outer-blank", 40, 48],
      ["inner-blank", 38, 46],
    ]);
    // Glue over the smaller blank.
    expect(c.values.glueSqft).toBeCloseTo((38 * 46) / 144, 9);
    const r = calc(B);
    expect(r.summary).toContainEqual({
      label: "Quoted by blank",
      value: "outer 40 × 48 in, inner 38 × 46 in",
    });
    const s = laminationEngine.toSpec(B, c, ctx);
    expect(s.innerSize).toEqual({ blankWidthIn: 38, blankLengthIn: 46, crossIn: [] });
    expect(s).toMatchObject({ blankWidthIn: 40, blankLengthIn: 48 });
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
    const c = column(I);
    expect(c.values.made).toBe(1020);
    // Inner: board $500/MSF × 2.5556 ÷ 1000 × 1.05 waste; AOpack $100/hr ÷ 500 + 0.5 h × $100 ÷ 1,020.
    // Outer: Jumbo $120/hr ÷ 600 + 0.5 h × $120 ÷ 1,020.
    expect(c.values).toMatchObject(
      near({
        innerBoard: ((500 * innerSqft) / 1000) * 1.05 * f,
        innerMach: (0.2 + 50 / made) * f,
        outerBoard: ((500 * outerSqft) / 1000) * 1.05 * f,
        outerMach: (0.2 + 60 / made) * f,
      }),
    );
  });

  it("adds the laminator, glue and margin", () => {
    const c = column(I);
    // Crew 2 × $20/hr = $40/hr. Set-up 60 min: $40 ÷ 1,000.
    // Running: $40/hr ÷ 100 pcs/hr × 1.02.
    // Glue on the smaller blank (the inner): 2.5556 sq ft ÷ 1000 × $10/MSF × 1.02.
    const glue = (((8 * 46) / 144) * 10 * 1.02) / 1000;
    expect(c.values).toMatchObject({
      ...near({ lamSetup: 0.04, lamRun: 0.408, glue }, 12),
      printAdd: 0,
    });
    const pieces =
      (((500 * outerSqft) / 1000) * 1.05 + 0.2 + 60 / made) * f +
      (((500 * innerSqft) / 1000) * 1.05 + 0.2 + 50 / made) * f;
    const cost = pieces + 0.04 + 0.408 + glue;
    // 20% margin: cost ÷ 0.8; no printing, no add-on.
    // Labour: (1 h set-up + 1,020 ÷ 100) × 2 people, + Jumbo 0.5 + 1,020/600, + AOpack 0.5 + 1,020/500.
    expect(c).toMatchObject({
      ...near({
        costPerPc: cost,
        pricePerPc: cost / 0.8,
        marginPct: 20,
        labourHrs: 22.4 + 2.2 + 2.54,
      }),
      ...near({ total: (cost / 0.8) * 1000 }, 6),
    });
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
    const r = calc(P);
    const c = r.columns[0]!;
    const material = ((500 * outerSqft) / 1000) * 1.05;
    // Jumbo printing: $120/hr ÷ 600; set-up 2 colours × 15 min = 0.5 h × $120; ink $10/MSF × 2 × 50%.
    const ink = (outerSqft / 1000) * 10 * 2 * 0.5;
    const printAdd = material * 0.05 * f;
    expect(c).toMatchObject({
      ...near({ pricePerPc: c.costPerPc / 0.8 + printAdd }),
      values: near({ outerMach: (0.2 + 60 / made + ink) * f, printAdd }),
    });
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
    expect(calc(P)).toEqual(calc(C));
    const charging40 = quoting(laminationEngine, ctxOn(flat(), { customInkSetup: 40 }));
    // $40 over the 1,000 good boxes, however many are made for spoilage.
    const was = column(P);
    expect(charging40.column(P)).toMatchObject({
      ...near({ costPerPc: was.costPerPc + 0.04 }),
      values: {
        ...near({ customInk: 0.04 }, 12),
        ...near({ outerMach: num(was.values.outerMach) }),
      },
    });
    expect(charging40.column(C)).toEqual(column(C));
    expect(described(P).lines[1]).toContain("printed 2 colours: Black, PMS 186");
  });

  it("never prints the inner", () => {
    const P = quote({ inner: piece("inner", { machine: "jumboprint" }) });
    expect(P.inner.machine).toBe("jumbo");
  });

  it("warns, piece by piece, when it cannot price", () => {
    const bad = quoting(
      laminationEngine,
      ctxOn(flat({ ok: false, perMSFCAD: 0, reason: "No ZZ book sells it" })),
    );
    const r = bad.price();
    expect(r.warnings.some((w) => w.startsWith("Outer piece: No board price"))).toBe(true);
    expect(r.warnings.some((w) => w.startsWith("Inner piece: No board price"))).toBe(true);
    expect(r.columns.every((c) => c.unpriced?.startsWith("outer piece: "))).toBe(true);
    // A manual $/MSF on a piece prices it anyway.
    const { warnings } = bad.price({ outer: { ...bad.inputs().outer, msfOverride: 500 } });
    expect(warnings.some((x) => x.startsWith("Outer piece: No board price"))).toBe(false);
    const empty = calc(quote({ L: 0, W: 0, D: 0 }));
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
    expect(n).toMatchObject({
      L: 12,
      outer: { flaps: "HSC", machine: "jumbo", L: null, print: { colours: 6 } },
      inner: { flaps: "SLEEVE" },
      lam: { crew: 3, speed: 100 },
    });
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
    const d = described(P);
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
    const c = column(P);
    const s = laminationEngine.toSpec(P, c, ctx);
    expect(s.route.map((r) => [r.machineKey, r.label, r.piece])).toEqual([
      ["jumboprint", "Outer piece: Jumbo printing: 2 colours", "outer"],
      ["aopack", "Inner piece: AOpack", "inner"],
      ["laminator", "Laminate outer and inner (2 people, glue at lamination)", undefined],
    ]);
    expect(s.route[2]).toMatchObject({
      setupMinutes: 60,
      runPerHour: 100,
      operators: 2,
      machineCode: "ZZLAM",
    });
    expect(s.sheets.map((x) => [x.key, x.sheets])).toEqual([
      ["outer-blank", 1051],
      ["inner-sleeve", 1051],
    ]);
    expect(s).toMatchObject({ innerSleeve: true, printed: true, colours: 2 });
    expect(s.jobNotes[0]).toBe(
      "Laminated box: 12 × 10 × 8 in ID · 1,000 good pieces (1,020 made, 2% spoilage)",
    );
    expect(s.jobNotes).toContain("Outer piece —");
    expect(s.jobNotes).toContain("Inner piece —");
    expect(s.jobNotes.at(-1)).toBe("Laminate: glue at the laminator, 2 people, set-up 60 min");
  });

  it("keeps only the outer's scores and cuts the sleeve to them, with no size of its own", () => {
    const s = spec(P);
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
    expect(sleeve).toMatchObject({ sheetW: scores.mill[0], sheetL: length, up: 1 });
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
    expect(B).toMatchObject({ sizeBy: "blank", blankW: 40, blankL: 48 });
    expect(quote({ sizeBy: "octagon" }).sizeBy).toBe("inside");
  });

  it("cuts both pieces to the one blank, whatever their style or the box size", () => {
    const c = column(B);
    // Outer on the Jumbo, inner on the AOpack, each board $500/MSF × 13.3333 sq ft × 1.05 waste.
    const board = ((500 * sqft) / 1000) * 1.05;
    expect(c.values).toMatchObject({
      ...near({
        outerBoard: board * f,
        innerBoard: board * f,
        outerMach: (0.2 + 60 / made) * f,
        innerMach: (0.2 + 50 / made) * f,
        // Glue over the whole blank.
        glueSqft: sqft,
      }),
      ...near({ glue: (sqft / 1000) * 10 * f }, 12),
    });
    // Style and glue tab no longer change the blank.
    const rsc = quote({
      sizeBy: "blank",
      blankW: 40,
      blankL: 48,
      L: 30,
      outer: piece("outer", { flaps: "RSC", glueTab: 3 }),
    });
    expect(column(rsc).costPerPc).toBeCloseTo(c.costPerPc, 9);
    const r = calc(B);
    expect(r.summary).toContainEqual({
      label: "Quoted by blank",
      value: "40 × 48 in, both pieces",
    });
    expect(summaryLine(r, "Outer piece blank")).toMatch(/^40 × 48 in/);
  });

  it("asks for the blank when it is missing", () => {
    const r = calc(quote({ sizeBy: "blank", blankW: 0, blankL: 48 }));
    expect(r.warnings).toContain("Enter the blank width and length to price both pieces.");
    expect(r.warnings.some((w) => /work out the blank/.test(w))).toBe(false);
  });

  it("describes and converts the blank, with no scores worked out", () => {
    const d = described(B);
    expect(d.title).toBe("Laminated box 12 × 10 × 8 ID");
    expect(d.lines).toEqual([
      "Laminated box · 12 × 10 × 8 in ID (L × W × D)",
      "Blank 40 × 48 in, outer and inner",
      "Outer: C flute ECT32",
      "Inner: B flute ECT32",
      "Laminated together",
    ]);
    const noBox = quote({ sizeBy: "blank", blankW: 40, blankL: 48, L: 0, W: 0, D: 0 });
    expect(described(noBox)).toMatchObject({ title: "Laminated blank 40 × 48", dims: null });

    const s = spec(B);
    expect(s).toMatchObject({
      blankWidthIn: 40,
      blankLengthIn: 48,
      numberUp: 1,
      innerSleeve: true,
      innerBoard: { board: { flute: "B" } },
    });
    expect(s.scores).toBeUndefined();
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
