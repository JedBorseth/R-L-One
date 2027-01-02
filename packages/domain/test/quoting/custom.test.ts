import { describe, expect, it } from "vitest";
import { type BoardSpec, QuotingMachine } from "../../src/Quote.ts";
import { runQuote } from "../../src/quoting/index.ts";
import { isSheetTooSmall } from "../../src/quoting/over-layout.ts";
import { stockSheetOnLine } from "../../src/quoting/stock-sheets.ts";
import { slottedEngine } from "../../src/quoting/types/boxes.ts";
import {
  type CustomBoardLine,
  type CustomInputs,
  type CustomOp,
  customBlankNow,
  customBlankTurns,
  customEngine,
  customOldBlank,
  customOutsOnSheet,
  customRates,
  customRatesInUse,
  customSuggestBlank,
  isOldBlank,
  newCustomBoardLine,
  newCustomOp,
  readyMadeRoutings,
  readyMadeSteps,
  withBlankNow,
} from "../../src/quoting/types/custom.ts";
import type { QuotingContext } from "../../src/quoting/types.ts";
import { boardAnswer, boardSpec, contextOn, near, pricerOf, qty, quoting } from "./support.ts";

// Made-up books and rates (ZZ). Every expectation below is worked by hand in its comment.

/** A fake price book: $100/MSF under 1 MSF, $90/MSF from 1 MSF; grade "ZZNONE" is not sold. */
const fakePricer = (setupCharge = 0) => {
  const calls: Array<{ spec: BoardSpec; msf: number }> = [];
  const pricer = pricerOf(
    (spec, msf) => {
      calls.push({ spec, msf });
      const label = `ZZ ${spec.grade}`;
      if (spec.grade === "ZZNONE")
        return boardAnswer(0, {
          ok: false,
          bookCode: null,
          label,
          reason: "ZZ book does not sell it",
        });
      return msf >= 1
        ? boardAnswer(90, { tier: { key: "t2", label: "1+ MSF", minMsf: 1 }, setupCharge, label })
        : boardAnswer(100, { tier: { key: "t1", label: "<1 MSF", minMsf: 0 }, setupCharge, label });
    },
    (spec) => `ZZ ${spec.grade}`,
  );
  return { pricer, calls };
};

const ZZ_RATES = {
  defaultMarginPct: 20,
  defaultWastePct: 10,
  minOrderCharge: 0,
  workcenters: [
    {
      key: "zz_cut",
      name: "ZZ cutter",
      kind: "machine",
      ratePerHr: 60,
      crew: 2,
      defaultSetupMin: 30,
      defaultRunPerHr: 100,
      unitLabel: "sheets",
      active: true,
      machineCode: "ZZCUT",
    },
    {
      key: "zz_hand",
      name: "ZZ hand table",
      kind: "manual",
      ratePerHr: 40,
      crew: 1,
      defaultSetupMin: 0,
      defaultRunPerHr: 50,
      unitLabel: "pcs",
      active: true,
      machineCode: null,
    },
  ],
};

/** Custom quotes of 100, on the rates above but for `opts`. */
const shop = (
  opts: {
    overheadPct?: number;
    rates?: Record<string, unknown>;
    boxes?: unknown;
    machines?: ReadonlyArray<QuotingMachine>;
    setupCharge?: number;
  } = {},
) => {
  const { pricer, calls } = fakePricer(opts.setupCharge);
  const rates = { custom: { ...ZZ_RATES, ...opts.rates }, boxes: opts.boxes };
  const ctx: QuotingContext = {
    ...contextOn(pricer, rates, { overheadPct: opts.overheadPct ?? 0 }),
    machines: opts.machines ?? [],
  };
  /** As the screen holds it: not read back as a saved quote is. */
  const inputs = (over: Partial<CustomInputs> = {}): CustomInputs => ({
    ...customEngine.defaults(ctx),
    board: [],
    columns: qty(100),
    ...over,
  });
  const { calc, column, spec, describe } = quoting(customEngine, ctx);
  return {
    ctx,
    calls,
    inputs,
    calc,
    column,
    spec,
    describe,
    price: (over?: Partial<CustomInputs>) => calc(inputs(over)),
    first: (over?: Partial<CustomInputs>) => column(inputs(over)),
  };
};
const zz = shop();
const { ctx } = zz;
const noWaste = shop({ rates: { defaultWastePct: 0 } });

const BOARD = boardSpec();

const line = (over: Partial<CustomBoardLine> = {}): CustomBoardLine => ({
  ...newCustomBoardLine("ZZ part"),
  ...over,
});
const op = (over: Partial<CustomOp> = {}): CustomOp => ({
  workcenterId: "zz_cut",
  desc: "Cut",
  setupMin: 30,
  runPerHr: 100,
  basis: "sheets",
  boardIdx: null,
  crew: null,
  ...over,
});

describe("custom engine: board", () => {
  it("typed $/sheet: sheets = ⌈qty × pcs ÷ outs × (1 + waste)⌉", () => {
    // 100 × 1 ÷ 2 × 1.10 = 55 sheets × $2 = $110; price 110 ÷ 0.8 = 137.50 → $1.375 each
    expect(zz.first({ board: [line({ outs: 2, costPerSheet: 2 })] })).toMatchObject({
      pricePerPc: 1.375,
      total: 137.5,
      marginPct: 20,
      costPerPc: 1.1,
      values: { sheets: 55, boardCost: 110, totalCost: 110, "board.0.source": "override" },
    });
  });

  it("pieces per unit multiplies sheets", () => {
    // 100 × 2 ÷ 4 × 1.1 = 55
    const c = zz.first({ board: [line({ outs: 4, piecesPerUnit: 2, costPerSheet: 1 })] });
    expect(c.values.sheets).toBe(55);
  });

  it("prices a board from the books by area, the line's MSF picking the tier", () => {
    const { calls, price } = shop({ rates: { defaultWastePct: 0 } });
    // 48 × 96 = 32 sq ft; 100 ÷ 4 = 25 sheets = 0.8 MSF → $100/MSF → $3.20/sheet → $80
    // 200 ÷ 4 = 50 sheets = 1.6 MSF → $90/MSF → $2.88/sheet → $144
    const r = price({
      columns: qty(100, 200),
      board: [line({ sheetW: 96, sheetL: 48, outs: 4, board: BOARD })],
    });
    expect(r.columns.map((c) => c.values)).toMatchObject([
      { boardCost: 80, "board.0.costPerSheet": 3.2, "board.0.source": "book" },
      { boardCost: 144, "board.0.perMSF": 90 },
    ]);
    // the sheet size goes to the books, width the shorter side
    expect(calls[0]).toMatchObject({ spec: { sheetW: 48, sheetL: 96 }, ...near({ msf: 0.8 }) });
    expect(r.warnings).toEqual([]);
  });

  it("adds a book's per-order set-up charge once per line", () => {
    const { first } = shop({ rates: { defaultWastePct: 0 }, setupCharge: 50 });
    // $80 board + $50 set-up
    const c = first({ board: [line({ sheetW: 48, sheetL: 96, outs: 4, board: BOARD })] });
    expect(c.values.boardCost).toBe(130);
  });

  it("a typed $/MSF replaces the books; a typed $/sheet beats both", () => {
    // $200/MSF × 32 sq ft = $6.40/sheet × 25 = $160
    const base = line({ sheetW: 48, sheetL: 96, outs: 4, board: BOARD, msfOverride: 200 });
    expect(noWaste.first({ board: [base] }).values).toMatchObject({
      boardCost: 160,
      "board.0.source": "manual",
    });
    expect(noWaste.first({ board: [{ ...base, costPerSheet: 1 }] }).values.boardCost).toBe(25);
  });

  it("warns when the books cannot price a board and costs it at 0", () => {
    const board = [
      line({ desc: "Tray", sheetW: 48, sheetL: 96, board: { ...BOARD, grade: "ZZNONE" } }),
      line({ desc: "Insert" }),
    ];
    const r = zz.price({ board });
    // The break cannot be quoted: the server refuses to send, win or convert it.
    expect(r.columns[0]).toMatchObject({
      values: { boardCost: 0 },
      unpriced: "Tray: ZZ book does not sell it",
    });
    const typed = board.map((l) => ({ ...l, msfOverride: 200, sheetW: 48, sheetL: 96 }));
    expect(zz.first({ board: typed }).unpriced).toBeUndefined();
    expect(
      r.warnings.some((w) => w.startsWith("Tray: no board price (ZZ book does not sell it)")),
    ).toBe(true);
    expect(r.warnings.some((w) => w.startsWith("Insert: enter the sheet size"))).toBe(true);
  });
});

describe("custom engine: operations, overhead, extras", () => {
  const board = [line({ outs: 2, costPerSheet: 2 })];
  it("set-up + sheets ÷ run per hour at the work centre's rate", () => {
    // 55 sheets: 30/60 + 55/100 = 1.05 h × $60 = $63; board $110
    // price (110 + 63) ÷ 0.8 = 216.25 → $2.163 each → $216.30
    expect(zz.first({ board, ops: [op()] })).toMatchObject({
      labourHrs: 1.05,
      pricePerPc: 2.163,
      total: 216.3,
      // real margin on the rounded price: (216.30 − 173) ÷ 216.30
      marginPct: 20.02,
      // standard crew of 2 → 2.1 person-hours
      values: { "ops.0.hrs": 1.05, labourCost: 63, crewHrs: 2.1 },
    });
  });

  it("a crew override scales the rate by crew ÷ standard crew", () => {
    // 3 on a 2-person machine: $60 × 1.5 = $90/h × 1.05 h = $94.50; 3.15 person-hours
    expect(zz.first({ board, ops: [op({ crew: 3 })] }).values).toMatchObject({
      "ops.0.rate": 90,
      labourCost: 94.5,
      crewHrs: 3.15,
    });
  });

  it("counts finished units, all sheets, or one board line", () => {
    // line 0: 100 ÷ 2 × 1.1 = 55 sheets; line 1: 100 ÷ 1 × 1.1 = 110 sheets
    const c = zz.first({
      board: [line({ outs: 2, costPerSheet: 1 }), line({ outs: 1, costPerSheet: 1 })],
      ops: [
        op({ setupMin: 0, runPerHr: 100, basis: "units" }), // 100/100 = 1 h
        op({ setupMin: 0, runPerHr: 100 }), // 165/100 = 1.65 h
        op({ setupMin: 0, runPerHr: 100, boardIdx: 1 }), // 110/100 = 1.1 h
      ],
    });
    expect(c.values).toMatchObject({ "ops.0.hrs": 1, "ops.1.hrs": 1.65, "ops.2.hrs": 1.1 });
  });

  it("overhead % on labour: the quote's, else the settings'", () => {
    const { first, price } = shop({ overheadPct: 10 });
    // $63 labour × 10% = $6.30
    expect(first({ board, ops: [op()] }).values.overheadCost).toBe(6.3);
    // quote override 20% = $12.60; total cost 110 + 63 + 12.60
    // labour share (63 + 12.60) ÷ 185.60 = 40.73% → labour-heavy warning
    const r = price({ board, ops: [op()], overheadPct: 20 });
    expect(r.columns[0]?.values).toMatchObject({
      overheadCost: 12.6,
      totalCost: 185.6,
      labourSharePct: 40.73,
    });
    expect(r.warnings.some((w) => w.startsWith("Labour-heavy job"))).toBe(true);
  });

  it("marked-up extras take the margin; others pass through at cost", () => {
    // marked up: 0.50 × 100 = $50 → 50 ÷ 0.8 = 62.50; passed through: $40 per job
    // price 102.50 → $1.025 each; cost $90; margin (102.50 − 90) ÷ 102.50 = 12.2%
    const c = zz.first({
      extras: [
        { desc: "Label", cost: 0.5, per: "unit", markup: true },
        { desc: "Outside service", cost: 40, per: "job", markup: false },
      ],
    });
    expect(c).toMatchObject({
      total: 102.5,
      pricePerPc: 1.025,
      marginPct: 12.2,
      values: { extrasCost: 90 },
    });
  });
});

describe("custom engine: tooling, freight, price", () => {
  // 100 sheets at $1: board $100 → price 125
  const base = { board: [line({ outs: 1, costPerSheet: 1, piecesPerUnit: 1 })], wastePct: 0 };

  it("separate tooling is a one-time charge outside cost and price", () => {
    const r = zz.price({
      ...base,
      tooling: [{ desc: "Cutting die", cost: 300, billing: "separate" }],
    });
    expect(r.columns[0]).toMatchObject({ total: 125, values: { toolingCost: 0, separate: 300 } });
    expect(r.oneTime).toEqual([
      { key: "tooling0", label: "Cutting die", amount: 300, kind: "die" },
    ]);
  });

  it("amortized tooling goes into the price at cost; absorbed tooling only into cost", () => {
    const plates = (billing: "amortize" | "absorb") =>
      zz.first({ ...base, tooling: [{ desc: "Plates", cost: 100, billing }] });
    // amortize $100: cost 200, price 125 + 100 = 225
    expect(plates("amortize")).toMatchObject({ total: 225, values: { totalCost: 200 } });
    // absorb $100: cost 200, price 125, margin (125 − 200) ÷ 125 = −60%
    expect(plates("absorb")).toMatchObject({
      total: 125,
      marginPct: -60,
      values: { totalCost: 200 },
    });
  });

  it("freight: included at cost, or billed separately per delivery", () => {
    const included = zz.price({ ...base, freight: { cost: 50, billing: "include" } });
    expect(included.columns[0]).toMatchObject({ total: 175, values: { freightCost: 50 } });
    expect(included.oneTime).toEqual([]);
    const separate = zz.price({ ...base, freight: { cost: 50, billing: "separate" } });
    expect(separate.columns[0]?.total).toBe(125);
    expect(separate.oneTime[0]).toMatchObject({ key: "freight", amount: 50, kind: "freight" });
  });

  it("the minimum order charge lifts a small total", () => {
    const { ctx, inputs } = shop({ rates: { minOrderCharge: 150 } });
    const at = (...priceExtras: ReadonlyArray<object>) =>
      runQuote("custom", { ...inputs(base), priceExtras }, ctx).result;
    // price 125 < 150 → $150, $1.50 each; margin (150 − 100) ÷ 150
    const lifted = at();
    expect(lifted.columns[0]).toMatchObject({
      total: 150,
      pricePerPc: 1.5,
      marginPct: 33.33,
      values: { minApplied: 1 },
    });
    expect(lifted.warnings.some((w) => w.startsWith("Minimum order"))).toBe(true);
    // A part at $0.40 and 20% margin is $0.50: 125 + 50 is over the minimum, which adds nothing.
    const part = { kind: "bought_in", label: "ZZ part", cost: 0.4, per: "piece", markup: true };
    const sold = at(part);
    expect(sold.columns[0]?.total).toBeCloseTo(175, 6);
    expect(sold.columns[0]?.values.minApplied).toBeUndefined();
    expect(sold.warnings.some((w) => w.startsWith("Minimum order"))).toBe(false);
    // $0.08 is $0.10 each: 125 + 10 is still under it, so $150 in all, not $160.
    const small = at({ ...part, cost: 0.08 }).columns[0];
    expect(small).toMatchObject({ total: 150, values: { pxPrice: 1.5 } });
  });

  it("caps the margin at 95%", () => {
    // 100 ÷ 0.05 = 2000
    expect(zz.first({ ...base, marginPct: 99 }).total).toBe(2000);
  });

  it("never takes a margin below 0 (a negative margin would price under cost)", () => {
    const at0 = zz.first({ ...base, marginPct: 0 });
    const negative = zz.first({ ...base, marginPct: -50 });
    expect(negative.total).toBe(at0.total);
    expect(negative.total).toBeGreaterThanOrEqual(Number(negative.values.totalCost));
  });

  it("prices every quantity in the order typed, skipping blanks", () => {
    const { columns } = zz.price({ ...base, columns: qty(500, 0, 100) });
    expect(columns.map((c) => c.qty)).toEqual([500, 100]);
    expect(columns[0]?.label).toBe("500");
  });
});

describe("custom engine: inputs, rates, describe, item", () => {
  it("defaults come from the rate table", () => {
    expect(customEngine.defaults(ctx)).toMatchObject({
      marginPct: 20,
      wastePct: 10,
      overheadPct: null,
      board: [{}],
    });
    // saved rows merge over the placeholder work centres; new ones are appended
    const R = customRates(ctx);
    expect(R.workcenters.some((w) => w.key === "wc_cnc")).toBe(true);
    expect(R.workcenters.find((w) => w.key === "zz_cut")?.ratePerHr).toBe(60);
  });

  it("normalize is tolerant", () => {
    expect(customEngine.normalize(null, ctx)).toEqual(customEngine.defaults(ctx));
    const I = customEngine.normalize(
      {
        columns: { values: ["250", "x", 1000] },
        board: [{ sheetW: "48", sheetL: 96, outs: "", costPerSheet: "" }],
        ops: [{ workcenterId: "zz_cut", basis: "sheets", boardIdx: "0", crew: "" }],
        extras: [{ desc: "Tape", cost: "0.05", markup: false }],
        tooling: [{ desc: "Die", cost: 100, billing: "bogus" }],
        freight: { cost: "20", billing: "include" },
        marginPct: "",
      },
      ctx,
    );
    const sheet = { sheetW: 48, sheetL: 96, outs: 1, piecesPerUnit: 1 };
    expect(I).toMatchObject({
      columns: { values: [250, 1000] },
      board: [{ ...sheet, costPerSheet: null, board: null }],
      ops: [{ boardIdx: 0, crew: null, basis: "sheets" }],
      extras: [{ cost: 0.05, per: "unit", markup: false }],
      tooling: [{ billing: "separate" }],
      freight: { cost: 20, billing: "include" },
      // blank margin falls back to the rate table's at calc time
      marginPct: null,
    });
    expect(zz.calc(I).columns).toHaveLength(2);
  });

  it("newCustomOp takes the work centre's defaults", () => {
    expect(newCustomOp(customRates(ctx), "zz_cut")).toEqual({
      workcenterId: "zz_cut",
      desc: "ZZ cutter",
      setupMin: 30,
      runPerHr: 100,
      basis: "sheets",
      boardIdx: null,
      crew: null,
    });
    expect(newCustomOp(customRates(ctx), "zz_hand", "Fold").basis).toBe("units");
  });

  it("suggests a blank and counts outs", () => {
    // RSC 12 × 10 × 8, C flute (a = 3/16): l = 24 + 20 + 1 3/8 + 3/8 = 45 3/4; w = 8 + 10 + 3/8
    expect(customSuggestBlank("RSC", { L: 12, W: 10, D: 8 }, "C")).toEqual({ w: 18.375, l: 45.75 });
    // Tray 12 × 10 × 2, B flute (a = 1/8): l = 12 + 4 + 1/4; w = 10 + 4 + 1/4
    expect(customSuggestBlank("Tray", { L: 12, W: 10, D: 2 }, "B")).toEqual({ w: 14.25, l: 16.25 });
    expect(customSuggestBlank("Display", { L: 12, W: 10, D: 8 }, "C")).toBeNull();
    // 18 3/8 × 45 3/4 on 48 × 96: 2 × 2 = 4. Turned it would be 5, with the flutes round the box.
    expect(customOutsOnSheet({ w: 18.375, l: 45.75 }, 48, 96)).toBe(4);
  });

  it("counts a box's blank on a stock sheet the same way round as a slotted quote", () => {
    const sheetOf = (
      style: string,
      dims: CustomInputs["dims"],
      sheet: { sheetW: number; sheetL: number },
      more = {},
    ) => {
      const sized = zz.inputs({ style, dims, board: [line({ board: BOARD })], ...more });
      const I = { ...sized, blank: sized.blank ?? customBlankNow(sized) };
      return stockSheetOnLine(I.board[0]!, sheet, I.blank, customBlankTurns(I)).outs;
    };
    const slotted = (dims: object, sheet: object) =>
      quoting(slottedEngine, ctx, { board: BOARD }).read({
        ...dims,
        orderSheets: [{ auto: false, stock: true, ...sheet, up: 1 }],
      }).orderSheets[0]!.up;
    const box = { L: 18, W: 12, D: 10 };
    const on = { sheetW: 70, sheetL: 90 };
    expect([sheetOf("RSC", box, on), slotted(box, on)]).toEqual([3, 3]);
    const bigger = { L: 20, W: 15, D: 12 };
    const large = { sheetW: 80, sheetL: 120 };
    expect([sheetOf("RSC", bigger, large), slotted(bigger, large)]).toEqual([2, 2]);
    // The blank of these is 22.375 × 61.75 too, however it is cut; with a die it may turn.
    const blank = { w: 22.375, l: 61.75 };
    for (const style of ["RSC", "HSC", "FOL", "Tray"]) {
      expect(sheetOf(style, box, on, { blank })).toBe(3);
      expect(sheetOf(style, box, on, { blank, dieRef: "ZZ1" })).toBe(4);
    }
    for (const style of ["Die-cut", "Pad", "Partition", "Display", "Custom"]) {
      expect(sheetOf(style, box, on, { blank })).toBe(4);
    }
  });

  it("warns when its blank doesn't fit on its sheet, and says nothing of one that does", () => {
    const said = (style: string, sheetW: number, sheetL: number, blank: CustomInputs["blank"]) =>
      zz
        .price({ style, blank, board: [line({ sheetW, sheetL, board: BOARD })] })
        .warnings.filter(isSheetTooSmall);
    const blank = { w: 20, l: 50 };
    expect(said("RSC", 20, 50, blank)).toEqual([]);
    // A sixteenth short is rounding.
    expect(said("RSC", 19.9375, 50, blank)).toEqual([]);
    expect(said("RSC", 19.75, 50, blank)).toEqual([
      "The blank (20 × 50) doesn't fit on the 19.75 × 50 sheet: choose another sheet.",
    ]);
    // Typed the other way round: a box's flutes would run round it, a pad doesn't mind.
    expect(said("RSC", 50, 20, blank)).toHaveLength(1);
    expect(said("Pad", 50, 20, blank)).toEqual([]);
    expect(said("RSC", 10, 10, null)).toEqual([]);
    expect(said("RSC", 0, 0, blank)).toEqual([]);
  });

  it("says when the blank it holds is for an earlier size, and takes the new one", () => {
    const held = { w: 18.375, l: 45.75 };
    const quote = (
      over: Partial<CustomInputs>,
      sheet: Partial<CustomBoardLine> = { sheetW: 18.375, sheetL: 45.75, outs: 1 },
    ) =>
      zz.inputs({
        style: "RSC",
        dims: { L: 12, W: 10, D: 8 },
        blank: held,
        board: [line({ ...sheet, board: BOARD })],
        ...over,
      });
    const said = (I: CustomInputs) => zz.calc(I).warnings.filter(isOldBlank);
    const small = { dims: { L: 6, W: 5, D: 4 } };

    expect(said(quote({}))).toEqual([]);
    expect(said(quote(small))).toEqual([
      "The blank on this quote, 18.375 × 45.75 in, and its sheet are for an earlier size, style or flute. The box now makes a blank of 9.375 × 23.75 in. Until the quote takes the new one, its item is made with the old one.",
    ]);
    // Nothing is suggested for a die cut or for other styles, and with no blank none is old.
    for (const none of [{ style: "Display" }, { style: "Die-cut" }, { dieRef: "ZZ1" }]) {
      expect(said(quote({ ...small, ...none }))).toEqual([]);
    }
    expect(said(quote({ ...small, blank: null }))).toEqual([]);

    const taken = (sheet?: Partial<CustomBoardLine>) => {
      const now = withBlankNow(quote(small, sheet));
      expect(customOldBlank(now)).toBeNull();
      expect(now.blank).toEqual({ w: 9.375, l: 23.75 });
      const { sheetW, sheetL, outs, stock } = now.board[0]!;
      return { sheetW, sheetL, outs, stock };
    };
    // A sheet made to the old blank is made to the new one; a bigger one is kept and cut again.
    const made = { sheetW: 9.375, sheetL: 23.75, outs: 1, stock: undefined };
    expect(taken()).toEqual(made);
    const big = { sheetW: 48, sheetL: 96, stock: true } as const;
    expect(taken({ ...big, outs: 5 })).toEqual({ ...big, outs: 20 });
    expect(taken({ sheetW: 20, sheetL: 20, outs: 1, stock: true })).toEqual(made);
  });

  it("describes the quote and turns a column into an item", () => {
    const I = zz.inputs({
      style: "Display",
      dims: { L: 24, W: 12, D: 60 },
      board: [line({ desc: "Base", sheetW: 48, sheetL: 96, outs: 2, board: BOARD })],
      ops: [
        op({ desc: "CNC cut" }),
        op({
          workcenterId: "zz_hand",
          desc: "Assemble",
          basis: "units",
          crew: 3,
          setupMin: 0,
          runPerHr: 50,
        }),
      ],
      tooling: [{ desc: "Print plates", cost: 80, billing: "separate" }],
    });
    const d = zz.describe(I);
    expect(d).toMatchObject({ title: "Display 24 × 12 × 60 ID", boardLabel: "ZZ ECT32" });
    expect(d.dims).toEqual({ length: 24, width: 12, depth: 60 });
    expect(d.lines).toEqual([
      "Display · 24 × 12 × 60 in (inside)",
      "Material: Base: ZZ ECT32",
      "Printed",
    ]);

    const spec = zz.spec(I);
    expect(spec.route).toEqual([
      {
        machineKey: "zz_cut",
        label: "CNC cut",
        words: "CNC cut",
        setupMinutes: 30,
        runPerHour: 100,
        basis: "sheets",
        operators: 2,
        machineCode: "ZZCUT",
      },
      {
        machineKey: "zz_hand",
        label: "Assemble",
        words: "Assemble",
        setupMinutes: 0,
        runPerHour: 50,
        basis: "pieces",
        operators: 3,
        machineCode: null,
      },
    ]);
    // 100 ÷ 2 = 50 net, × 1.1 = 55 with waste
    expect(spec.sheets[0]).toMatchObject({
      sheetW: 48,
      sheetL: 96,
      up: 2,
      sheetsNet: 50,
      sheets: 55,
      oversPct: 10,
      ...near({ msf: 1.76 }),
    });
    expect(spec.board).toEqual(BOARD);
    // No blank typed: half of the 48 × 96 sheet each.
    expect(spec).toMatchObject({ numberUp: 2, blankWidthIn: 48, blankLengthIn: 48 });
    expect(spec.layout).toEqual({ across: 1, along: 2, turned: false });
    expect(spec.kit).toBeUndefined();
    expect(spec.jobNotes[0]).toBe("Style: Display · inside 24 × 12 × 60 in");
    expect(spec.jobNotes[1]).toBe(
      "Board 1: Base — ZZ ECT32 48×96 · 2 out · 1 pc/unit · 55 sheets incl. waste",
    );
    expect(spec.jobNotes).toContain("Tooling: Print plates");
    expect(zz.calc(I).oneTime[0]?.kind).toBe("plates");
  });

  it("makes a kit of one line cut several to a unit, so the job counts every piece", () => {
    const kit = (over: Partial<CustomBoardLine>) =>
      zz.spec(
        zz.inputs({
          board: [line({ desc: "Strips", sheetW: 40, sheetL: 48, outs: 4, ...over })],
          ops: [
            op({ desc: "Slit" }),
            op({ workcenterId: "zz_hand", desc: "Pack", basis: "units" }),
          ],
        }),
      ).kit;
    const two = kit({ piecesPerUnit: 2 });
    expect(two?.pieces).toHaveLength(1);
    expect(two?.pieces[0]).toMatchObject({
      perUnit: 2,
      numberUp: 4,
      blankWidthIn: 40,
      blankLengthIn: 12,
      orderedSheet: { widthIn: 40, lengthIn: 48 },
    });
    // The sheets' step cuts the piece; the unit's own stays with the kit.
    expect(two?.pieces[0]?.route.map((r) => r.label)).toEqual(["Slit"]);
    expect(two?.route.map((r) => r.label)).toEqual(["Pack"]);
    expect(kit({ piecesPerUnit: 1 })).toBeUndefined();
  });

  it("runs through runQuote", () => {
    const run = runQuote("custom", { board: [{ costPerSheet: 1 }], wastePct: 0 }, ctx);
    // default quantities 250 / 500 / 1000 / 2500 at $1/sheet ÷ 0.8 = $1.25
    expect(run.result.columns.map((c) => c.pricePerPc)).toEqual([1.25, 1.25, 1.25, 1.25]);
    expect(run.description.title).toBe("Custom");
  });

  it("deduplicates repeated quantities and clamps negative waste", () => {
    const run = runQuote(
      "custom",
      {
        columns: { mode: "qty", values: [250, 500, 250] },
        board: [{ costPerSheet: 1, outs: 1, piecesPerUnit: 1 }],
        wastePct: -200,
      },
      ctx,
    );
    expect(run.result.columns.map((c) => c.key)).toEqual(["q250", "q500"]);
    expect(run.result.columns[0]?.values.sheets).toBe(250);
  });
});

describe("every machine on a custom quote", () => {
  const machine = (code: string, over: Partial<QuotingMachine>) =>
    new QuotingMachine({
      code,
      description: `ZZ ${code}`,
      operators: 1,
      runSpeed: 0,
      setupMinutes: 0,
      labourRate: 0,
      variableRate: 0,
      fixedRate: 0,
      ...over,
    });
  const boxes = {
    machines: [
      // $100 of wages with no benefits on them and $5 of running cost: $105 an hour.
      { key: "aopack", wages: 100, noBen: true, hydro: 5, machineCode: "ZZAO" },
      { key: "rotary", machineCode: "ZZROT" },
    ],
  };
  const floor = shop({
    boxes,
    machines: [
      machine("ZZAO", { operators: 2 }),
      machine("ZZROT", {}),
      machine("ZZCUT", {}),
      machine("ZZBAND", { description: "ZZ band saw" }),
      // 2 people at $40 and the machine at $10 + $5: $95 an hour.
      machine("ZZWRAP", { operators: 2, labourRate: 40, variableRate: 10, fixedRate: 5 }),
    ],
  });
  const inUse = customRatesInUse(floor.ctx).workcenters;
  const costed = (over: Partial<CustomOp>) => {
    const I = floor.inputs({ board: [line({ outs: 2, costPerSheet: 2 })], ops: [op(over)] });
    const { columns, warnings } = floor.calc(I);
    return { values: columns[0]!.values, warnings, step: floor.spec(I).route[0] };
  };

  it("adds the Boxes rates' machines and Setup's others, each once, to a saved table too", () => {
    const keys = inUse.map((w) => w.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "box:aopack",
        "box:guillotine",
        "box:jumbo",
        "box:jumboprint",
        "box:sheeter",
        "box:laminator",
        "box:handfed",
      ]),
    );
    expect(new Set(keys).size).toBe(keys.length);
    // Those the custom table has a work centre for are not offered twice, and that centre
    // takes the machine its own row leaves out.
    expect(keys.filter((k) => /rotary|flatbed|slitter|tbd/.test(k))).toEqual([
      "wc_flatbed",
      "wc_rotary",
      "wc_slitter",
    ]);
    expect(inUse.find((w) => w.key === "wc_rotary")?.machineCode).toBe("ZZROT");
    expect(keys.filter((k) => k.startsWith("machine:"))).toEqual([
      "machine:ZZBAND",
      "machine:ZZWRAP",
    ]);
    // The rates screen still edits, and saves, the custom table's own rows alone.
    expect(customRates(floor.ctx).workcenters.some((w) => w.key.includes(":"))).toBe(false);
  });

  it("costs a step at the machine's own rate and sends it to that machine", () => {
    // 30 min + 55 sheets at 100 an hour = 1.05 h: × $105 = $110.25, × $95 = $99.75.
    const ao = costed({ workcenterId: "box:aopack" });
    expect(ao.values.labourCost).toBe(110.25);
    expect(ao.step).toMatchObject({ machineCode: "ZZAO", operators: 2 });
    const wrap = costed({ workcenterId: "machine:ZZWRAP" });
    expect(wrap.values.labourCost).toBe(99.75);
    expect(wrap.step?.machineCode).toBe("ZZWRAP");
  });

  it("says so of a machine with no rate or speed, and names where each is entered", () => {
    const band = costed({ workcenterId: "machine:ZZBAND", runPerHr: 0 });
    expect(band.values.labourCost).toBe(0);
    expect(band.warnings).toEqual(
      expect.arrayContaining([
        "Cut: ZZ band saw has no rate yet, so the price has nothing in it for this step. Enter its rate in Setup › Machines.",
        "Cut: ZZ band saw has no speed yet, so only its set-up is counted. Type how many it runs an hour.",
      ]),
    );
    expect(costed({ workcenterId: "box:handfed" }).warnings).toContainEqual(
      expect.stringContaining("Enter its rate on Quoting rates, under Boxes."),
    );
    expect(costed({ workcenterId: "box:aopack" }).warnings.join()).not.toContain("no rate yet");
  });
});

describe("outside work centres", () => {
  it("warns both ways when the work centre and its outside process don't match", () => {
    const warned = (centre: object) => {
      const coater = { key: "zz_out", name: "ZZ coater", kind: "outside", active: true };
      const workcenters = [{ ...coater, ratePerHr: 50, ...centre }];
      const out = contextOn(fakePricer().pricer, { custom: { workcenters } });
      const ops = [newCustomOp(customRates(out), "zz_out")];
      return customEngine
        .calc({ ...customEngine.defaults(out), ops }, out)
        .warnings.filter(
          (w) => w.includes("ZZ coater is outside") || w.includes("outside process"),
        );
    };
    expect(warned({ machineCode: "ZZM" })).toEqual([expect.stringContaining("no outside process")]);
    expect(warned({ outsideProcessCode: "ZZCOAT" })).toEqual([
      expect.stringContaining("no RL One machine"),
    ]);
    expect(warned({ machineCode: "ZZM", outsideProcessCode: "ZZCOAT" })).toEqual([]);
  });
});

describe("ready-made steps", () => {
  const all = customRates(contextOn(fakePricer().pricer));
  const off = (...keys: ReadonlyArray<string>) => ({
    ...all,
    workcenters: [
      ...all.workcenters.map((w) => (keys.includes(w.key) ? { ...w, active: false } : w)),
      ...["box:jumboprint", "box:gluing"].map((key) => ({
        ...all.workcenters[0]!,
        key,
        name: `ZZ ${key}`,
        active: true,
      })),
    ],
  });

  it("start on their own work centre while it is in use", () => {
    expect(readyMadeSteps(off(), "wc_ffg", "Print, fold & glue")).toMatchObject([
      { workcenterId: "wc_ffg", desc: "Print, fold & glue" },
    ]);
  });

  it("move to the machines that do the work once it is switched off, or are not offered", () => {
    const rates = off("wc_ffg", "wc_pack");
    expect(readyMadeSteps(rates, "wc_ffg", "Print, fold & glue")).toMatchObject([
      { workcenterId: "box:jumboprint", desc: "Print & slot" },
      { workcenterId: "box:gluing", desc: "Glue" },
    ]);
    expect(readyMadeSteps(rates, "wc_pack", "Bundle & pallet")).toEqual([]);
    const active = new Set(rates.workcenters.filter((w) => w.active).map((w) => w.key));
    const steps = readyMadeRoutings(rates).flatMap((r) => r.ops);
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((op) => active.has(op.workcenterId))).toBe(true);
  });
});
