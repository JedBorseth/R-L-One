import { describe, expect, it } from "vitest";
import { type BoardSpec, QuotingMachine } from "../../src/Quote.ts";
import type { BoardPricer, BoardResolution } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS } from "../../src/quoting/common.ts";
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
import type { CalcColumn, QuotingContext } from "../../src/quoting/types.ts";

// Made-up books and rates (ZZ). Every expectation below is worked by hand in its comment.

/** A fake price book: $100/MSF under 1 MSF, $90/MSF from 1 MSF; grade "ZZNONE" is not sold. */
const fakePricer = (setupCharge = 0) => {
  const calls: Array<{ spec: BoardSpec; msf: number }> = [];
  const resolve = (spec: BoardSpec, msf: number): BoardResolution => {
    calls.push({ spec, msf });
    const ok = spec.grade !== "ZZNONE";
    const per = msf >= 1 ? 90 : 100;
    return {
      ok,
      bookCode: ok ? "ZZBOOK" : null,
      supplier: "ZZ Board",
      currency: "CAD",
      tier: ok
        ? {
            key: msf >= 1 ? "t2" : "t1",
            label: msf >= 1 ? "1+ MSF" : "<1 MSF",
            minMsf: msf >= 1 ? 1 : 0,
          }
        : null,
      basePerMSF: ok ? per : 0,
      adders: [],
      surchargePct: 0,
      perMSF: ok ? per : 0,
      perMSFCAD: ok ? per : 0,
      setupCharge: ok ? setupCharge : 0,
      label: `ZZ ${spec.grade}`,
      warnings: [],
      ...(ok ? {} : { reason: "ZZ book does not sell it" }),
      nextTier: null,
    };
  };
  const pricer: BoardPricer = {
    books: [],
    resolve,
    compare: (spec, msf) => [resolve(spec, msf)],
    label: (spec) => `ZZ ${spec.grade}`,
    grades: () => [],
    flutes: () => [],
    upgrades: () => [],
  };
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

const makeCtx = (
  opts: {
    overheadPct?: number;
    rates?: Record<string, unknown>;
    boxes?: unknown;
    machines?: ReadonlyArray<QuotingMachine>;
    setupCharge?: number;
  } = {},
) => {
  const fake = fakePricer(opts.setupCharge ?? 0);
  const ctx: QuotingContext = {
    settings: { ...DEFAULT_SETTINGS, overheadPct: opts.overheadPct ?? 0 },
    savedRates: (key) =>
      key === "custom" ? { ...ZZ_RATES, ...opts.rates } : key === "boxes" ? opts.boxes : undefined,
    board: fake.pricer,
    machines: opts.machines ?? [],
    today: "2026-12-12",
  };
  return { ctx, calls: fake.calls };
};

const BOARD: BoardSpec = {
  wall: "SW",
  flute: "C",
  grade: "ECT32",
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
};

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

const inputs = (ctx: QuotingContext, over: Partial<CustomInputs> = {}): CustomInputs => ({
  ...customEngine.defaults(ctx),
  board: [],
  ...over,
});

const col = (ctx: QuotingContext, I: CustomInputs, qty: number): CalcColumn => {
  const c = customEngine.calc(I, ctx).columns.find((x) => x.qty === qty);
  if (!c) throw new Error(`no column ${qty}`);
  return c;
};

describe("custom engine: board", () => {
  it("typed $/sheet: sheets = ⌈qty × pcs ÷ outs × (1 + waste)⌉", () => {
    const { ctx } = makeCtx();
    // 100 × 1 ÷ 2 × 1.10 = 55 sheets × $2 = $110; price 110 ÷ 0.8 = 137.50 → $1.375 each
    const I = inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      board: [line({ outs: 2, costPerSheet: 2 })],
    });
    const c = col(ctx, I, 100);
    expect(c.values.sheets).toBe(55);
    expect(c.values.boardCost).toBe(110);
    expect(c.values.totalCost).toBe(110);
    expect(c.pricePerPc).toBe(1.375);
    expect(c.total).toBe(137.5);
    expect(c.marginPct).toBe(20);
    expect(c.costPerPc).toBe(1.1);
    expect(c.values["board.0.source"]).toBe("override");
  });

  it("pieces per unit multiplies sheets", () => {
    const { ctx } = makeCtx();
    // 100 × 2 ÷ 4 × 1.1 = 55
    const I = inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      board: [line({ outs: 4, piecesPerUnit: 2, costPerSheet: 1 })],
    });
    expect(col(ctx, I, 100).values.sheets).toBe(55);
  });

  it("prices a board from the books by area, the line's MSF picking the tier", () => {
    const { ctx, calls } = makeCtx({ rates: { defaultWastePct: 0 } });
    // 48 × 96 = 32 sq ft; 100 ÷ 4 = 25 sheets = 0.8 MSF → $100/MSF → $3.20/sheet → $80
    // 200 ÷ 4 = 50 sheets = 1.6 MSF → $90/MSF → $2.88/sheet → $144
    const I = inputs(ctx, {
      columns: { mode: "qty", values: [100, 200] },
      board: [line({ sheetW: 96, sheetL: 48, outs: 4, board: BOARD })],
    });
    const r = customEngine.calc(I, ctx);
    expect(r.columns[0]?.values.boardCost).toBe(80);
    expect(r.columns[0]?.values["board.0.costPerSheet"]).toBe(3.2);
    expect(r.columns[0]?.values["board.0.source"]).toBe("book");
    expect(r.columns[1]?.values.boardCost).toBe(144);
    expect(r.columns[1]?.values["board.0.perMSF"]).toBe(90);
    // the sheet size goes to the books, width the shorter side
    expect(calls[0]?.spec.sheetW).toBe(48);
    expect(calls[0]?.spec.sheetL).toBe(96);
    expect(calls[0]?.msf).toBeCloseTo(0.8, 9);
    expect(r.warnings).toEqual([]);
  });

  it("adds a book's per-order set-up charge once per line", () => {
    const { ctx } = makeCtx({ rates: { defaultWastePct: 0 }, setupCharge: 50 });
    // $80 board + $50 set-up
    const I = inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      board: [line({ sheetW: 48, sheetL: 96, outs: 4, board: BOARD })],
    });
    expect(col(ctx, I, 100).values.boardCost).toBe(130);
  });

  it("a typed $/MSF replaces the books; a typed $/sheet beats both", () => {
    const { ctx } = makeCtx({ rates: { defaultWastePct: 0 } });
    // $200/MSF × 32 sq ft = $6.40/sheet × 25 = $160
    const base = line({ sheetW: 48, sheetL: 96, outs: 4, board: BOARD, msfOverride: 200 });
    let I = inputs(ctx, { columns: { mode: "qty", values: [100] }, board: [base] });
    expect(col(ctx, I, 100).values.boardCost).toBe(160);
    expect(col(ctx, I, 100).values["board.0.source"]).toBe("manual");
    I = inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      board: [{ ...base, costPerSheet: 1 }],
    });
    expect(col(ctx, I, 100).values.boardCost).toBe(25);
  });

  it("warns when the books cannot price a board and costs it at 0", () => {
    const { ctx } = makeCtx();
    const I = inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      board: [
        line({ desc: "Tray", sheetW: 48, sheetL: 96, board: { ...BOARD, grade: "ZZNONE" } }),
        line({ desc: "Insert" }),
      ],
    });
    const r = customEngine.calc(I, ctx);
    expect(r.columns[0]?.values.boardCost).toBe(0);
    // The break cannot be quoted: the server refuses to send, win or convert it.
    expect(r.columns[0]?.unpriced).toBe("Tray: ZZ book does not sell it");
    const typed = customEngine.calc(
      { ...I, board: I.board.map((l) => ({ ...l, msfOverride: 200, sheetW: 48, sheetL: 96 })) },
      ctx,
    );
    expect(typed.columns[0]?.unpriced).toBeUndefined();
    expect(
      r.warnings.some((w) => w.startsWith("Tray: no board price (ZZ book does not sell it)")),
    ).toBe(true);
    expect(r.warnings.some((w) => w.startsWith("Insert: enter the sheet size"))).toBe(true);
  });
});

describe("custom engine: operations, overhead, extras", () => {
  it("set-up + sheets ÷ run per hour at the work centre's rate", () => {
    const { ctx } = makeCtx();
    // 55 sheets: 30/60 + 55/100 = 1.05 h × $60 = $63; board $110
    // price (110 + 63) ÷ 0.8 = 216.25 → $2.163 each → $216.30
    const I = inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      board: [line({ outs: 2, costPerSheet: 2 })],
      ops: [op()],
    });
    const c = col(ctx, I, 100);
    expect(c.values["ops.0.hrs"]).toBe(1.05);
    expect(c.values.labourCost).toBe(63);
    expect(c.labourHrs).toBe(1.05);
    // standard crew of 2 → 2.1 person-hours
    expect(c.values.crewHrs).toBe(2.1);
    expect(c.pricePerPc).toBe(2.163);
    expect(c.total).toBe(216.3);
    // real margin on the rounded price: (216.30 − 173) ÷ 216.30
    expect(c.marginPct).toBe(20.02);
  });

  it("a crew override scales the rate by crew ÷ standard crew", () => {
    const { ctx } = makeCtx();
    // 3 on a 2-person machine: $60 × 1.5 = $90/h × 1.05 h = $94.50; 3.15 person-hours
    const I = inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      board: [line({ outs: 2, costPerSheet: 2 })],
      ops: [op({ crew: 3 })],
    });
    const c = col(ctx, I, 100);
    expect(c.values["ops.0.rate"]).toBe(90);
    expect(c.values.labourCost).toBe(94.5);
    expect(c.values.crewHrs).toBe(3.15);
  });

  it("counts finished units, all sheets, or one board line", () => {
    const { ctx } = makeCtx();
    // line 0: 100 ÷ 2 × 1.1 = 55 sheets; line 1: 100 ÷ 1 × 1.1 = 110 sheets
    const board = [line({ outs: 2, costPerSheet: 1 }), line({ outs: 1, costPerSheet: 1 })];
    const I = inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      board,
      ops: [
        op({ setupMin: 0, runPerHr: 100, basis: "units" }), // 100/100 = 1 h
        op({ setupMin: 0, runPerHr: 100 }), // 165/100 = 1.65 h
        op({ setupMin: 0, runPerHr: 100, boardIdx: 1 }), // 110/100 = 1.1 h
      ],
    });
    const c = col(ctx, I, 100);
    expect(c.values["ops.0.hrs"]).toBe(1);
    expect(c.values["ops.1.hrs"]).toBe(1.65);
    expect(c.values["ops.2.hrs"]).toBe(1.1);
  });

  it("overhead % on labour: the quote's, else the settings'", () => {
    const { ctx } = makeCtx({ overheadPct: 10 });
    const base = {
      columns: { mode: "qty" as const, values: [100] },
      board: [line({ outs: 2, costPerSheet: 2 })],
      ops: [op()],
    };
    // $63 labour × 10% = $6.30
    expect(col(ctx, inputs(ctx, base), 100).values.overheadCost).toBe(6.3);
    // quote override 20% = $12.60; total cost 110 + 63 + 12.60
    const c = col(ctx, inputs(ctx, { ...base, overheadPct: 20 }), 100);
    expect(c.values.overheadCost).toBe(12.6);
    expect(c.values.totalCost).toBe(185.6);
    // labour share (63 + 12.60) ÷ 185.60 = 40.73% → labour-heavy warning
    expect(c.values.labourSharePct).toBe(40.73);
    const r = customEngine.calc(inputs(ctx, { ...base, overheadPct: 20 }), ctx);
    expect(r.warnings.some((w) => w.startsWith("Labour-heavy job"))).toBe(true);
  });

  it("marked-up extras take the margin; others pass through at cost", () => {
    const { ctx } = makeCtx();
    // marked up: 0.50 × 100 = $50 → 50 ÷ 0.8 = 62.50; passed through: $40 per job
    // price 102.50 → $1.025 each; cost $90; margin (102.50 − 90) ÷ 102.50 = 12.2%
    const I = inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      extras: [
        { desc: "Label", cost: 0.5, per: "unit", markup: true },
        { desc: "Outside service", cost: 40, per: "job", markup: false },
      ],
    });
    const c = col(ctx, I, 100);
    expect(c.values.extrasCost).toBe(90);
    expect(c.total).toBe(102.5);
    expect(c.pricePerPc).toBe(1.025);
    expect(c.marginPct).toBe(12.2);
  });
});

describe("custom engine: tooling, freight, price", () => {
  const base = (ctx: QuotingContext) =>
    inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      board: [line({ outs: 1, costPerSheet: 1, piecesPerUnit: 1 })],
      wastePct: 0,
    });

  it("separate tooling is a one-time charge outside cost and price", () => {
    const { ctx } = makeCtx();
    const I = {
      ...base(ctx),
      tooling: [{ desc: "Cutting die", cost: 300, billing: "separate" as const }],
    };
    const r = customEngine.calc(I, ctx);
    // board $100 → price 125
    expect(r.columns[0]?.total).toBe(125);
    expect(r.columns[0]?.values.toolingCost).toBe(0);
    expect(r.columns[0]?.values.separate).toBe(300);
    expect(r.oneTime).toEqual([
      { key: "tooling0", label: "Cutting die", amount: 300, kind: "die" },
    ]);
  });

  it("amortized tooling goes into the price at cost; absorbed tooling only into cost", () => {
    const { ctx } = makeCtx();
    // amortize $100: cost 200, price 125 + 100 = 225
    let c = col(
      ctx,
      { ...base(ctx), tooling: [{ desc: "Plates", cost: 100, billing: "amortize" }] },
      100,
    );
    expect(c.values.totalCost).toBe(200);
    expect(c.total).toBe(225);
    // absorb $100: cost 200, price 125, margin (125 − 200) ÷ 125 = −60%
    c = col(
      ctx,
      { ...base(ctx), tooling: [{ desc: "Plates", cost: 100, billing: "absorb" }] },
      100,
    );
    expect(c.values.totalCost).toBe(200);
    expect(c.total).toBe(125);
    expect(c.marginPct).toBe(-60);
  });

  it("freight: included at cost, or billed separately per delivery", () => {
    const { ctx } = makeCtx();
    let r = customEngine.calc({ ...base(ctx), freight: { cost: 50, billing: "include" } }, ctx);
    expect(r.columns[0]?.total).toBe(175);
    expect(r.columns[0]?.values.freightCost).toBe(50);
    expect(r.oneTime).toEqual([]);
    r = customEngine.calc({ ...base(ctx), freight: { cost: 50, billing: "separate" } }, ctx);
    expect(r.columns[0]?.total).toBe(125);
    expect(r.oneTime[0]).toMatchObject({ key: "freight", amount: 50, kind: "freight" });
  });

  it("the minimum order charge lifts a small total", () => {
    const { ctx } = makeCtx({ rates: { minOrderCharge: 150 } });
    const at = (inputs: Partial<CustomInputs>) =>
      runQuote("custom", { ...base(ctx), columns: { mode: "qty", values: [100] }, ...inputs }, ctx)
        .result;
    // price 125 < 150 → $150, $1.50 each
    const c = at({}).columns[0]!;
    expect(c.total).toBe(150);
    expect(c.pricePerPc).toBe(1.5);
    expect(c.values.minApplied).toBe(1);
    // (150 − 100) ÷ 150
    expect(c.marginPct).toBe(33.33);
    expect(at({}).warnings.some((w) => w.startsWith("Minimum order"))).toBe(true);
    // A part at $0.40 and 20% margin is $0.50: 125 + 50 is over the minimum, which adds nothing.
    const part = { kind: "bought_in", label: "ZZ part", cost: 0.4, per: "piece", markup: true };
    const sold = at({ priceExtras: [part as never] });
    expect(sold.columns[0]?.total).toBeCloseTo(175, 6);
    expect(sold.columns[0]?.values.minApplied).toBeUndefined();
    expect(sold.warnings.some((w) => w.startsWith("Minimum order"))).toBe(false);
    // $0.08 is $0.10 each: 125 + 10 is still under it, so $150 in all, not $160.
    const small = at({ priceExtras: [{ ...part, cost: 0.08 } as never] }).columns[0]!;
    expect(small.total).toBe(150);
    expect(small.values.pxPrice).toBe(1.5);
  });

  it("caps the margin at 95%", () => {
    const { ctx } = makeCtx();
    // 100 ÷ 0.05 = 2000
    const c = col(ctx, { ...base(ctx), marginPct: 99 }, 100);
    expect(c.total).toBe(2000);
  });

  it("never takes a margin below 0 (a negative margin would price under cost)", () => {
    const { ctx } = makeCtx();
    const at0 = col(ctx, { ...base(ctx), marginPct: 0 }, 100);
    const negative = col(ctx, { ...base(ctx), marginPct: -50 }, 100);
    expect(negative.total).toBe(at0.total);
    expect(negative.total).toBeGreaterThanOrEqual(Number(negative.values.totalCost));
  });

  it("prices every quantity in the order typed, skipping blanks", () => {
    const { ctx } = makeCtx();
    const r = customEngine.calc(
      { ...base(ctx), columns: { mode: "qty", values: [500, 0, 100] } },
      ctx,
    );
    expect(r.columns.map((c) => c.qty)).toEqual([500, 100]);
    expect(r.columns[0]?.label).toBe("500");
  });
});

describe("custom engine: inputs, rates, describe, item", () => {
  it("defaults come from the rate table", () => {
    const { ctx } = makeCtx();
    const d = customEngine.defaults(ctx);
    expect(d.marginPct).toBe(20);
    expect(d.wastePct).toBe(10);
    expect(d.overheadPct).toBeNull();
    expect(d.board).toHaveLength(1);
    // saved rows merge over the placeholder work centres; new ones are appended
    const R = customRates(ctx);
    expect(R.workcenters.some((w) => w.key === "wc_cnc")).toBe(true);
    expect(R.workcenters.find((w) => w.key === "zz_cut")?.ratePerHr).toBe(60);
  });

  it("normalize is tolerant", () => {
    const { ctx } = makeCtx();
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
    expect(I.columns.values).toEqual([250, 1000]);
    expect(I.board[0]).toMatchObject({
      sheetW: 48,
      sheetL: 96,
      outs: 1,
      piecesPerUnit: 1,
      costPerSheet: null,
      board: null,
    });
    expect(I.ops[0]).toMatchObject({ boardIdx: 0, crew: null, basis: "sheets" });
    expect(I.extras[0]).toMatchObject({ cost: 0.05, per: "unit", markup: false });
    expect(I.tooling[0]?.billing).toBe("separate");
    expect(I.freight).toEqual({ cost: 20, billing: "include" });
    // blank margin falls back to the rate table's at calc time
    expect(I.marginPct).toBeNull();
    expect(customEngine.calc(I, ctx).columns).toHaveLength(2);
  });

  it("newCustomOp takes the work centre's defaults", () => {
    const { ctx } = makeCtx();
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
    const { ctx } = makeCtx();
    const sheetOf = (
      style: string,
      dims: CustomInputs["dims"],
      sheetW: number,
      sheetL: number,
      more = {},
    ) => {
      const sized = inputs(ctx, { style, dims, board: [line({ board: BOARD })], ...more });
      const I = { ...sized, blank: sized.blank ?? customBlankNow(sized) };
      return stockSheetOnLine(I.board[0]!, { sheetW, sheetL }, I.blank, customBlankTurns(I)).outs;
    };
    const box = { L: 18, W: 12, D: 10 };
    const slotted = (dims: object, sheetW: number, sheetL: number) => {
      const on = { auto: false, stock: true, sheetW, sheetL, up: 1 };
      const raw = { ...slottedEngine.defaults(ctx), ...dims, board: BOARD, orderSheets: [on] };
      return slottedEngine.normalize(raw, ctx).orderSheets[0]!.up;
    };
    expect(sheetOf("RSC", box, 70, 90)).toBe(3);
    expect(slotted(box, 70, 90)).toBe(3);
    const bigger = { L: 20, W: 15, D: 12 };
    expect(sheetOf("RSC", bigger, 80, 120)).toBe(2);
    expect(slotted(bigger, 80, 120)).toBe(2);
    // The blank of these is 22.375 × 61.75 too, however it is cut; with a die it may turn.
    const blank = { w: 22.375, l: 61.75 };
    for (const style of ["RSC", "HSC", "FOL", "Tray"]) {
      expect(sheetOf(style, box, 70, 90, { blank })).toBe(3);
      expect(sheetOf(style, box, 70, 90, { blank, dieRef: "ZZ1" })).toBe(4);
    }
    for (const style of ["Die-cut", "Pad", "Partition", "Display", "Custom"]) {
      expect(sheetOf(style, box, 70, 90, { blank })).toBe(4);
    }
  });

  it("warns when its blank doesn't fit on its sheet, and says nothing of one that does", () => {
    const { ctx } = makeCtx();
    const said = (style: string, sheetW: number, sheetL: number, blank: CustomInputs["blank"]) =>
      customEngine
        .calc(inputs(ctx, { style, blank, board: [line({ sheetW, sheetL, board: BOARD })] }), ctx)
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
    const { ctx } = makeCtx();
    const held = { w: 18.375, l: 45.75 };
    const quote = (
      over: Record<string, unknown>,
      sheet = { sheetW: 18.375, sheetL: 45.75, outs: 1 },
    ) =>
      inputs(ctx, {
        style: "RSC",
        dims: { L: 12, W: 10, D: 8 },
        blank: held,
        board: [line({ ...sheet, board: BOARD })],
        ...over,
      });
    const said = (I: CustomInputs) => customEngine.calc(I, ctx).warnings.filter(isOldBlank);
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

    const taken = (sheet?: { sheetW: number; sheetL: number; outs: number; stock?: true }) => {
      const now = withBlankNow(quote(small, sheet));
      expect(customOldBlank(now)).toBeNull();
      expect(now.blank).toEqual({ w: 9.375, l: 23.75 });
      const { sheetW, sheetL, outs, stock } = now.board[0]!;
      return { sheetW, sheetL, outs, stock };
    };
    // A sheet made to the old blank is made to the new one; a bigger one is kept and cut again.
    expect(taken()).toEqual({ sheetW: 9.375, sheetL: 23.75, outs: 1, stock: undefined });
    expect(taken({ sheetW: 48, sheetL: 96, outs: 5, stock: true })).toEqual({
      sheetW: 48,
      sheetL: 96,
      outs: 20,
      stock: true,
    });
    expect(taken({ sheetW: 20, sheetL: 20, outs: 1, stock: true })).toEqual({
      sheetW: 9.375,
      sheetL: 23.75,
      outs: 1,
      stock: undefined,
    });
  });

  it("describes the quote and turns a column into an item", () => {
    const { ctx } = makeCtx();
    const I = inputs(ctx, {
      style: "Display",
      dims: { L: 24, W: 12, D: 60 },
      columns: { mode: "qty", values: [100] },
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
    const d = customEngine.describe(I, ctx);
    expect(d.title).toBe("Display 24 × 12 × 60 ID");
    expect(d.dims).toEqual({ length: 24, width: 12, depth: 60 });
    expect(d.lines).toEqual([
      "Display · 24 × 12 × 60 in (inside)",
      "Material: Base: ZZ ECT32",
      "Printed",
    ]);
    expect(d.boardLabel).toBe("ZZ ECT32");

    const r = customEngine.calc(I, ctx);
    const spec = customEngine.toSpec(I, r.columns[0] as CalcColumn, ctx);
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
    });
    expect(spec.sheets[0]?.msf).toBeCloseTo(1.76, 9);
    expect(spec.board).toEqual(BOARD);
    expect(spec.numberUp).toBe(2);
    // No blank typed: half of the 48 × 96 sheet each.
    expect([spec.blankWidthIn, spec.blankLengthIn]).toEqual([48, 48]);
    expect(spec.layout).toEqual({ across: 1, along: 2, turned: false });
    expect(spec.kit).toBeUndefined();
    expect(spec.jobNotes[0]).toBe("Style: Display · inside 24 × 12 × 60 in");
    expect(spec.jobNotes[1]).toBe(
      "Board 1: Base — ZZ ECT32 48×96 · 2 out · 1 pc/unit · 55 sheets incl. waste",
    );
    expect(spec.jobNotes).toContain("Tooling: Print plates");
    expect(r.oneTime[0]?.kind).toBe("plates");
  });

  it("makes a kit of one line cut several to a unit, so the job counts every piece", () => {
    const { ctx } = makeCtx();
    const kit = (over: Partial<CustomBoardLine>) => {
      const I = inputs(ctx, {
        columns: { mode: "qty", values: [100] },
        board: [line({ desc: "Strips", sheetW: 40, sheetL: 48, outs: 4, ...over })],
        ops: [op({ desc: "Slit" }), op({ workcenterId: "zz_hand", desc: "Pack", basis: "units" })],
      });
      return customEngine.toSpec(I, col(ctx, I, 100), ctx).kit;
    };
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
    const { ctx } = makeCtx();
    const run = runQuote("custom", { board: [{ costPerSheet: 1 }], wastePct: 0 }, ctx);
    // default quantities 250 / 500 / 1000 / 2500 at $1/sheet ÷ 0.8 = $1.25
    expect(run.result.columns.map((c) => c.pricePerPc)).toEqual([1.25, 1.25, 1.25, 1.25]);
    expect(run.description.title).toBe("Custom");
  });

  it("deduplicates repeated quantities and clamps negative waste", () => {
    const { ctx } = makeCtx();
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
  const { ctx } = makeCtx({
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
  const centre = (key: string) => customRatesInUse(ctx).workcenters.find((w) => w.key === key);
  const costed = (over: Partial<CustomOp>) => {
    const I = inputs(ctx, {
      columns: { mode: "qty", values: [100] },
      board: [line({ outs: 2, costPerSheet: 2 })],
      ops: [op(over)],
    });
    const column = col(ctx, I, 100);
    return {
      values: column.values,
      warnings: customEngine.calc(I, ctx).warnings,
      step: customEngine.toSpec(I, column, ctx).route[0],
    };
  };

  it("adds the Boxes rates' machines and Setup's others, each once, to a saved table too", () => {
    const keys = customRatesInUse(ctx).workcenters.map((w) => w.key);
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
    expect(centre("wc_rotary")?.machineCode).toBe("ZZROT");
    expect(keys.filter((k) => k.startsWith("machine:"))).toEqual([
      "machine:ZZBAND",
      "machine:ZZWRAP",
    ]);
    // The rates screen still edits, and saves, the custom table's own rows alone.
    expect(customRates(ctx).workcenters.some((w) => w.key.includes(":"))).toBe(false);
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
      const rates = {
        workcenters: [
          {
            key: "zz_out",
            name: "ZZ coater",
            kind: "outside",
            active: true,
            ratePerHr: 50,
            ...centre,
          },
        ],
      };
      const out: QuotingContext = {
        settings: DEFAULT_SETTINGS,
        savedRates: (key) => (key === "custom" ? rates : undefined),
        board: fakePricer().pricer,
        today: "2026-12-12",
      };
      return customEngine
        .calc(
          { ...customEngine.defaults(out), ops: [newCustomOp(customRates(out), "zz_out")] },
          out,
        )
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
  const all = customRates({
    settings: DEFAULT_SETTINGS,
    savedRates: () => undefined,
    board: fakePricer().pricer,
    today: "2026-12-12",
  });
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
