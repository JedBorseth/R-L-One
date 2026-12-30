import { describe, expect, it } from "vitest";
import type { QuoteTypeId } from "../../src/Quote.ts";
import {
  customRates,
  makeQuotingContext,
  quoteEngine,
  quoteEngines,
  runQuote,
  unpricedBoardMessage,
} from "../../src/quoting/index.ts";

/** Options a quote type takes that the others take too (made-up books and rates). */

const book = (tiers: ReadonlyArray<{ key: string; label: string; minMsf: number }>) => ({
  code: "zz",
  name: "ZZ book",
  supplierCode: null,
  currency: "CAD",
  effectiveDate: null,
  active: true,
  body: {
    source: "ZZ",
    tiers,
    grades: [
      {
        id: "g",
        key: "ECT32",
        label: "ECT32",
        wall: "SW",
        flutes: ["B", "C", "E"],
        liner: "kraft",
        top: "35",
        mediums: 1,
        prices: tiers.map((_, i) => 200 - 20 * i),
      },
    ],
    adders: [],
    surcharges: [],
    sizeAdders: [],
    setup: tiers[0]?.minMsf === 0 ? [{ maxMsf: 5, amount: 90 }] : [],
  },
});
const boxRates = {
  machines: [
    { key: "rotary", wages: 120, setupHrs: 0.5, pcsPerHr: 1000 },
    { key: "flatbed", wages: 60, setupHrs: 0.25, pcsPerHr: 200 },
    { key: "handfed", wages: 40, setupHrs: 0.25, pcsPerHr: 100 },
    { key: "gluing", wages: 60, setupHrs: 0.5, pcsPerHr: 1000 },
  ],
};
const contextOf = (books: ReadonlyArray<unknown>, settings: object = {}) =>
  makeQuotingContext({ settings, rates: { boxes: boxRates }, books: books as never }, "2026-12-01");
const ctx = contextOf([
  book([
    { key: "a", label: "<5", minMsf: 0 },
    { key: "b", label: "5+", minMsf: 5 },
    { key: "c", label: "25+", minMsf: 25 },
  ]),
]);
const board = {
  wall: "SW",
  flute: "C",
  grade: "ECT32",
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
} as const;

// biome-ignore lint/suspicious/noExplicitAny: reads into each type's own inputs.
type AnyInputs = any;
/** Each type at `qty`, bought on the made-up board where it buys any. */
const job = (type: QuoteTypeId, qty: ReadonlyArray<number>, at = ctx): AnyInputs => {
  const d = quoteEngine(type).defaults(at) as AnyInputs;
  const common = { ...d, columns: { mode: "qty", values: qty } };
  switch (type) {
    case "lamination":
      return { ...common, outer: { ...d.outer, board }, inner: { ...d.inner, board } };
    case "custom_lamination":
      return { ...common, layers: d.layers.map((l: AnyInputs) => ({ ...l, board })) };
    case "custom":
      return {
        ...common,
        board: [{ ...d.board[0], sheetW: 24, sheetL: 48, board }],
        ops: [{ workcenterId: customRates(ctx).workcenters[0]!.key, setupMin: 30, runPerHr: 500 }],
      };
    case "partition":
      return { ...common, material: "board", board };
    case "kitting":
    case "sheeter":
      return common;
    default:
      return { ...common, board };
  }
};
const col = (type: QuoteTypeId, inputs: AnyInputs, at = ctx, i = 0) => {
  const run = runQuote(type, inputs, at);
  return run.result.columns[i]!;
};

describe("a small run's board price", () => {
  const pad = (at = ctx, more: object = {}) =>
    col("pad", { ...job("pad", [100], at), L: 24, W: 24, ...more }, at).values;

  it("is the supplier's own small-order price and set-up when its book has them", () => {
    // 400 sq ft: the "<5" band at $200 and its $90 set-up, over 100 pads.
    const v = pad();
    expect(v.perMSF).toBe(200);
    expect(Number(v.boardSetup)).toBeCloseTo(
      0.9 + Number(pad(ctx, { msfOverride: 200 }).boardSetup),
      9,
    );
    expect(v.boardRule).toMatch(/small-order price \+ \$90\.00 set-up/);
  });
  it("is the 5 MSF price raised by the rates' percentage when the book has none", () => {
    const from5 = contextOf([book([{ key: "b", label: "5+", minMsf: 5 }])]);
    const v = pad(from5);
    expect(v.perMSF).toBeCloseTo(240, 9);
    expect(v.boardRule).toMatch(/× 1\.2/);
  });
  it("never raises a $/MSF somebody typed", () => {
    expect(pad(ctx, { msfOverride: 300 }).perMSF).toBe(300);
  });
});

describe("the customer supplies the board", () => {
  it("leaves the board out of the price on every type that buys it, and off the item", () => {
    const cases: ReadonlyArray<readonly [QuoteTypeId, (i: AnyInputs) => AnyInputs]> = [
      ...(["slotted", "pad", "tray", "wrap", "specialty", "diecut", "partition"] as const).map(
        (t) => [t, (i: AnyInputs) => ({ ...i, boardSupplied: true })] as const,
      ),
      [
        "lamination",
        (i) => ({
          ...i,
          outer: { ...i.outer, boardSupplied: true },
          inner: { ...i.inner, boardSupplied: true },
        }),
      ],
      [
        "custom_lamination",
        (i) => ({ ...i, layers: i.layers.map((l: AnyInputs) => ({ ...l, boardSupplied: true })) }),
      ],
    ];
    const none = contextOf([]);
    for (const [type, supplied] of cases) {
      const bought = job(type, [2000]);
      const theirs = supplied(bought);
      expect(col(type, theirs).pricePerPc, type).toBeLessThan(col(type, bought).pricePerPc);
      expect(col(type, theirs).pricePerPc, type).toBeGreaterThan(0);
      // No book prices the board here, and none has to.
      const run = runQuote(type, supplied(job(type, [2000], none)), none);
      expect(unpricedBoardMessage(run.result), type).toBeNull();
      expect(
        quoteEngine(type).toSpec(run.inputs, run.result.columns[0]!, none).board,
        type,
      ).toBeNull();
    }
  });
  it("prices a partition at its labour-only price: the full price less the material", () => {
    const full = col("partition", job("partition", [2000]));
    const labour = col("partition", { ...job("partition", [2000]), boardSupplied: true });
    expect(labour.pricePerPc).toBeCloseTo(
      full.pricePerPc - Number(full.values.matPart) - Number(full.values.boardSetupPart),
      9,
    );
    expect(labour.pricePerPc).toBeCloseTo(Number(full.values.labourOnly), 9);
  });
});

describe("a product joined from two sheets", () => {
  it("buys and runs two of each paired board, and the item says so", () => {
    const one = job("lamination", [2000]);
    const two = {
      ...one,
      outer: { ...one.outer, twoSheets: true },
      inner: { ...one.inner, twoSheets: true },
    };
    const sheets = (i: AnyInputs) => col("lamination", i).orderSheets.map((s) => s.sheets * s.up);
    expect(sheets(two)).toEqual(sheets(one).map((n) => n * 2));
    const draft = quoteEngine("lamination").toSpec(two, col("lamination", two), ctx);
    expect(draft).toMatchObject({ piecesPerUnit: 2, innerPieces: 2 });
  });
});

describe("breaks by MSF", () => {
  it("take the bands from Setup on the types of several boards, and enough units to reach each", () => {
    const at = contextOf([book([{ key: "a", label: "all", minMsf: 0 }])], { msfBands: [30, 8] });
    for (const id of ["lamination", "custom_lamination", "custom"] as const) {
      const run = runQuote(id, { ...job(id, [1], at), columns: { mode: "sqft" } }, at);
      const bands = run.result.columns.filter((c) => c.key !== "small");
      expect(
        bands.map((c) => c.sqft),
        id,
      ).toEqual([8000, 30000]);
      for (const c of bands) {
        const [least, fewer] = [c.qty, c.qty - 1].map((qty) => {
          const i = { ...run.inputs, columns: { mode: "qty", values: [qty] } };
          const x = col(id, i, at);
          const boards = Object.entries(x.values).flatMap(([k, v]) =>
            /Msf$/.test(k) ? [Number(v)] : [],
          );
          return Math.max(...boards, Number(x.msf)) * 1000;
        });
        expect(least, `${id} ${c.label}`).toBeGreaterThanOrEqual(c.sqft! - 0.01);
        expect(fewer, `${id} ${c.label}`).toBeLessThan(c.sqft!);
      }
    }
  });
  it("start at the company's bands on a quote that is priced by them", () => {
    const run = runQuote("specialty", quoteEngine("specialty").defaults(ctx), ctx);
    expect(run.result.columns.map((c) => c.key)).toEqual([
      "small",
      "s5000",
      "s10000",
      "s25000",
      "s50000",
      "s100000",
    ]);
  });
  it("keep a band's own gross profit, and its price is the quantity's", () => {
    const i = { ...job("lamination", [1]), columns: { mode: "sqft", values: [10000, 25000] } };
    const run = runQuote("lamination", { ...i, gpByCol: { s25000: 55 } }, ctx);
    expect(run.result.columns.map((c) => c.gpPct).at(-1)).toBeCloseTo(55, 9);
    const ten = run.result.columns.find((c) => c.key === "s10000")!;
    expect(ten.pricePerPc).toBeCloseTo(
      col("lamination", job("lamination", [ten.qty])).pricePerPc,
      9,
    );
  });
  it("ask a kit how much board is in it", () => {
    const kit = { ...job("kitting", [1]), columns: { mode: "sqft", values: [10000] } };
    expect(runQuote("kitting", kit, ctx).result.warnings.join()).toMatch(/sq ft of board in a kit/);
    expect(runQuote("kitting", { ...kit, boardSqft: 3 }, ctx).result.columns.at(-1)?.qty).toBe(
      3334,
    );
  });
});

describe("a die cutting process for each break", () => {
  const rotary = {
    fromQty: 5000,
    machine: "rotary",
    stripDiff: 0,
    up: 2,
    die: { cost: 900, existingId: "" },
  };
  const dieCut: ReadonlyArray<readonly [QuoteTypeId, (i: AnyInputs) => AnyInputs, string]> = [
    [
      "diecut",
      (i) => ({ ...i, dcMachine: "flatbed", stripDiff: 2, die: { cost: 300, existingId: "" } }),
      "m_flatbed",
    ],
    [
      "lamination",
      (i) => ({
        ...i,
        dieCut: { machine: "flatbed", stripDiff: 2, die: { cost: 300, existingId: "" } },
      }),
      "dcRun",
    ],
    [
      "custom_lamination",
      (i) => ({
        ...i,
        dieCut: { machine: "flatbed", stripDiff: 2, die: { cost: 300, existingId: "" } },
      }),
      "dcRun",
    ],
    [
      "partition",
      (i) => ({ ...i, dcMachine: "flatbed", strip: true, stripDiff: 2, dieCost: 300 }),
      "diecutPc",
    ],
  ];
  it("prices each break as the whole quote on its process, on every die cut type", () => {
    for (const [type, on] of dieCut) {
      const own = on(job(type, [1000, 10000]));
      const run = runQuote(type, { ...own, dieProcesses: [rotary] }, ctx);
      const [low, high] = run.result.columns;
      expect(low!.pricePerPc, type).toBeCloseTo(col(type, own).pricePerPc, 9);
      expect(high!.pricePerPc, type).not.toBeCloseTo(col(type, own, ctx, 1).pricePerPc, 4);
      expect(
        run.result.columns.map((c) => c.values.dieProcess),
        type,
      ).toEqual(["Quote's own", "Rotary"]);
      // Each process's die is charged to the breaks that take it.
      expect(
        run.result.oneTime.map((c) => [c.amount, c.quantities]),
        type,
      ).toEqual([
        [300, [1000]],
        [900, [10000]],
      ]);
      // Every row of the table has a value on the breaks it is for.
      for (const r of run.result.rows) {
        expect(
          run.result.columns.some((c) => c.values[r.key] != null),
          `${type} ${r.key}`,
        ).toBe(true);
      }
      const engine = quoteEngine(type);
      const steps = (i: 0 | 1) =>
        engine
          .toSpec(run.inputs, run.result.columns[i]!, ctx)
          .route.map((s) => s.machineKey)
          .filter((k) => k === "flatbed" || k === "rotary");
      expect(new Set(steps(0)), type).toEqual(new Set(["flatbed"]));
      expect(new Set(steps(1)), type).toEqual(new Set(["rotary"]));
    }
  });
});

describe("gluing the joint of a laminated quote", () => {
  it("costs the gluer at its difficulty, and puts it on the route", () => {
    for (const type of ["lamination", "custom_lamination"] as const) {
      const plain = job(type, [1000]);
      const glued = { ...plain, gluing: { difficulty: 2 } };
      const [a, b] = [col(type, plain), col(type, glued)];
      const made = Number(a.values.made);
      // Two passes' worth at the gluer's $ a piece, and its set-up once.
      expect(b.costPerPc - a.costPerPc, type).toBeCloseTo(
        Number(b.values.glueSetup) + Number(b.values.glueRun),
        9,
      );
      expect(b.labourHrs - a.labourHrs, type).toBeCloseTo(0.5 + (made * 2) / 1000, 6);
      const draft = quoteEngine(type).toSpec(glued, b, ctx);
      expect(draft.closure, type).toBe("glue");
      expect(draft.route.at(-1)?.machineKey, type).toBe("gluing");
    }
  });
});

describe("a target $ an hour", () => {
  it("shows what every type earns an hour, and prices to a target", () => {
    for (const { id } of quoteEngines()) {
      const inputs = job(id, [2000]);
      const was = col(id, inputs);
      const rate = Number(was.values.perHour);
      expect(rate, id).toBeGreaterThan(0);
      // Priced at the rate it already earns, the price does not move.
      expect(col(id, { ...inputs, targetHourly: rate }).pricePerPc, id).toBeCloseTo(
        was.pricePerPc,
        6,
      );
      const more = col(id, { ...inputs, targetHourly: rate + 60 });
      expect((more.pricePerPc - was.pricePerPc) * 2000, id).toBeCloseTo(60 * was.labourHrs, 3);
    }
  });
});

describe("a partition's options", () => {
  it("air cells add a piece at each end and side, and narrow the cells", () => {
    const plain = job("partition", [2000]);
    const air = { ...plain, airCells: { ends: true, sides: true, width: 0.5 } };
    const pieces = (i: AnyInputs) =>
      quoteEngine("partition")
        .toSpec(i, col("partition", i), ctx)
        .partition?.pieces.map((p) => p.perUnit);
    expect(pieces(air)).toEqual(pieces(plain)?.map((n) => n + 2));
    expect(col("partition", air).pricePerPc).toBeGreaterThan(col("partition", plain).pricePerPc);
    expect(runQuote("partition", air, ctx).description.lines.join()).toMatch(/air cells 0\.5"/);
  });
  it("gives the price assembled and unassembled on one quote", () => {
    const both = { ...job("partition", [2000]), assembly: true, bothWays: true };
    const run = runQuote("partition", both, ctx);
    const flat = col("partition", { ...both, bothWays: false, assembly: false });
    const add = run.result.otherPrice?.addByQty["2000"] ?? 0;
    expect(run.result.otherPrice).toMatchObject({
      label: "Shipped unassembled",
      ownLabel: "Assembled",
    });
    expect(run.result.columns[0]!.pricePerPc + add).toBeCloseTo(flat.pricePerPc, 9);
  });
});

describe("a bought-in line", () => {
  it("converts US$ at the quote's rate, spreads its shipping and takes its own gross profit", () => {
    const foam = {
      kind: "bought_in",
      label: "ZZ foam",
      supplier: "ZZ Supply",
      currency: "USD",
      cost: 2,
      per: "piece",
      shipping: 100,
      markup: true,
      gpPct: 20,
    };
    const inputs = job("slotted", [1000]);
    const add =
      col("slotted", { ...inputs, priceExtras: [foam] }).pricePerPc -
      col("slotted", inputs).pricePerPc;
    expect(add).toBeCloseTo(((2 + 100 / 1000) * ctx.settings.fxUSDCAD) / 0.8, 9);
  });
});
