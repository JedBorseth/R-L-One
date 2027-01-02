import { describe, expect, it } from "vitest";
import type { PriceBook, PriceBookBody, QuoteTypeId } from "../../src/Quote.ts";
import {
  customRates,
  otherWayBreak,
  otherWayRun,
  perPalletOfResult,
  priceBreaks,
  quoteBoards,
  quoteEngine,
  roundUnitPrice,
  runQuote,
  unpricedBoardMessage,
} from "../../src/quoting/index.ts";
import {
  boardSpec,
  contextWith,
  LAMINATED,
  priceBook,
  priceGrade,
  QUOTE_TYPES,
  qty,
} from "./support.ts";

/** Options a quote type takes that the others take too (made-up books and rates). */

const book = (
  tiers: ReadonlyArray<{ key: string; label: string; minMsf: number }>,
  over: Partial<PriceBookBody> = {},
  named: object = {},
) =>
  priceBook(
    {
      tiers,
      grades: [
        priceGrade(
          tiers.map((_, i) => 200 - 20 * i),
          { flutes: ["B", "C", "E"], top: "35" },
        ),
      ],
      setup: tiers[0]?.minMsf === 0 ? [{ label: "Small order", amount: 90 }] : [],
      ...over,
    },
    named,
  );
const FROM_5 = [{ key: "b", label: "5+", minMsf: 5 }];
const ANY_SIZE = [{ key: "a", label: "all", minMsf: 0 }];
const boxRates = {
  machines: [
    { key: "rotary", wages: 120, setupHrs: 0.5, pcsPerHr: 1000 },
    { key: "flatbed", wages: 60, setupHrs: 0.25, pcsPerHr: 200 },
    { key: "handfed", wages: 40, setupHrs: 0.25, pcsPerHr: 100 },
    { key: "gluing", wages: 60, setupHrs: 0.5, pcsPerHr: 1000 },
  ],
};
const contextOf = (books: ReadonlyArray<PriceBook>, settings = {}) =>
  contextWith({ settings, rates: { boxes: boxRates }, books });
const ctx = contextOf([
  book([
    { key: "a", label: "<5", minMsf: 0 },
    { key: "b", label: "5+", minMsf: 5 },
    { key: "c", label: "25+", minMsf: 25 },
  ]),
]);
const board = boardSpec();

// biome-ignore lint/suspicious/noExplicitAny: reads into each type's own inputs.
type AnyInputs = any;
/** Each type at `pieces`, bought on the made-up board where it buys any. */
const job = (type: QuoteTypeId, pieces: ReadonlyArray<number>, at = ctx): AnyInputs => {
  const d = quoteEngine(type).defaults(at) as AnyInputs;
  const common = { ...d, columns: qty(...pieces) };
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
const col = (type: QuoteTypeId, inputs: AnyInputs, at = ctx, i = 0) =>
  runQuote(type, inputs, at).result.columns[i]!;

/** Every type that buys board. */
const buys = [
  "slotted",
  "pad",
  "tray",
  "wrap",
  "specialty",
  "diecut",
  "partition",
  "lamination",
  "custom_lamination",
  "custom",
] as const;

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
    const from5 = contextOf([book(FROM_5)]);
    const v = pad(from5);
    expect(v.perMSF).toBeCloseTo(240, 9);
    expect(v.boardRule).toMatch(/× 1\.2/);
  });
  it("never raises a $/MSF somebody typed", () => {
    expect(pad(ctx, { msfOverride: 300 }).perMSF).toBe(300);
  });
});

describe("the supplier's insert charge", () => {
  const charging = (currency = "CAD", insertCharge = { pct: 5, min: 25 }, tiers = ANY_SIZE) =>
    contextOf([book(tiers, { setup: [], insertCharge }, { currency })], {
      fxAuto: false,
      fxUSDCAD: 1.5,
    });
  /** The inputs with the tick on every board they buy. */
  const ticked = (v: AnyInputs): AnyInputs =>
    Array.isArray(v)
      ? v.map(ticked)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v).map(([k, x]) => [
              k,
              k === "board" && !Array.isArray(x)
                ? { ...(x as object), insertCharge: true }
                : ticked(x),
            ]),
          )
        : v;
  /** Every insert charge row, for the whole order. */
  const charged = (type: QuoteTypeId, c: ReturnType<typeof col>) =>
    Object.entries(c.values)
      .filter(([k]) => /insert/i.test(k))
      .map(([, v]) => Number(v) * (type === "custom" ? 1 : c.qty));

  it.each(buys)("is added once an order for each board that ticks it: %s", (type) => {
    const at = charging("CAD", { pct: 0, min: 40 });
    const off = job(type, [2000], at);
    const run = runQuote(type, ticked(off), at);
    const [plain, on] = [col(type, off, at), run.result.columns[0]!];
    const each = charged(type, on);
    expect(charged(type, plain)).toEqual([]);
    expect(each.length).toBe(quoteBoards(type, run.inputs).length);
    for (const c of each) expect(c).toBeCloseTo(40, 6);
    // Custom rounds its cost a unit to four places.
    expect((on.costPerPc - plain.costPerPc) * 2000).toBeCloseTo(40 * each.length, 0);
    expect(on.pricePerPc).toBeGreaterThan(plain.pricePerPc);
    const labels = run.result.rows.filter((r) => /insert charge/i.test(r.label));
    expect(labels.length).toBe(each.length);
    for (const r of labels) expect(on.values[r.key]).toBeGreaterThan(0);
  });
  it("is the book's % of the board's cost, or its minimum when that is more", () => {
    const at = charging();
    const pads = (qty: number) => col("pad", ticked(job("pad", [qty], at)), at);
    const big = pads(20000);
    const board = Number(big.values.material) - Number(big.values.boardSetup);
    expect(board * 20000 * 0.05).toBeGreaterThan(25);
    expect(Number(big.values.insertCharge)).toBeCloseTo(board * 0.05, 9);
    expect(Number(pads(10).values.insertCharge) * 10).toBeCloseTo(25, 9);
  });
  it("is in the book's currency", () => {
    const at = charging("USD", { pct: 0, min: 20 });
    const c = col("pad", ticked(job("pad", [2000], at)), at);
    expect(Number(c.values.insertCharge) * 2000).toBeCloseTo(30, 6);
  });
  it("is not added to a typed $/MSF, and does not stand in for a small-order price", () => {
    const at = charging();
    const typed = ticked({ ...job("pad", [2000], at), msfOverride: 300 });
    expect(col("pad", typed, at).values.insertCharge).toBeUndefined();
    const from5 = charging("CAD", { pct: 5, min: 25 }, FROM_5);
    const small = col("pad", { ...ticked(job("pad", [100], from5)), L: 24, W: 24 }, from5).values;
    expect(small.boardRule).toMatch(/× 1\.2/);
  });
  it("counts when Auto picks a supplier", () => {
    const at = contextOf([
      book(ANY_SIZE, { setup: [], insertCharge: { pct: 0, min: 5000 } }, { code: "zc" }),
      book(
        ANY_SIZE,
        { setup: [], grades: [priceGrade([210], { flutes: ["B", "C", "E"], top: "35" })] },
        { code: "zd" },
      ),
    ]);
    expect(at.board.resolve(board, 10).bookCode).toBe("zc");
    expect(at.board.resolve({ ...board, insertCharge: true }, 10).bookCode).toBe("zd");
  });
});

describe("the customer supplies the board", () => {
  const supplied = (type: QuoteTypeId, i: AnyInputs): AnyInputs => {
    if (type === "lamination")
      return {
        ...i,
        outer: { ...i.outer, boardSupplied: true },
        inner: { ...i.inner, boardSupplied: true },
      };
    if (type === "custom_lamination")
      return { ...i, layers: i.layers.map((l: AnyInputs) => ({ ...l, boardSupplied: true })) };
    return { ...i, boardSupplied: true };
  };
  it.each(buys.filter((type) => type !== "custom"))(
    "leaves the board out of the price, and off the item: %s",
    (type) => {
      const none = contextOf([]);
      const bought = job(type, [2000]);
      const theirs = col(type, supplied(type, bought)).pricePerPc;
      expect(theirs).toBeLessThan(col(type, bought).pricePerPc);
      expect(theirs).toBeGreaterThan(0);
      // No book prices the board here, and none has to.
      const run = runQuote(type, supplied(type, job(type, [2000], none)), none);
      expect(unpricedBoardMessage(run.result)).toBeNull();
      expect(quoteEngine(type).toSpec(run.inputs, run.result.columns[0]!, none).board).toBeNull();
    },
  );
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
  it.each(["lamination", "custom_lamination", "custom"] as const)(
    "take the bands from Setup, and enough units to reach each: %s",
    (id) => {
      const at = contextOf([book(ANY_SIZE)], { msfBands: [30, 8] });
      const run = runQuote(id, { ...job(id, [1], at), columns: { mode: "sqft" } }, at);
      const bands = run.result.columns.filter((c) => c.key !== "small");
      expect(bands.map((c) => c.sqft)).toEqual([8000, 30000]);
      for (const c of bands) {
        const [least, fewer] = [c.qty, c.qty - 1].map((pieces) => {
          const i = { ...run.inputs, columns: qty(pieces) };
          const x = col(id, i, at);
          const boards = Object.entries(x.values).flatMap(([k, v]) =>
            /Msf$/.test(k) ? [Number(v)] : [],
          );
          return Math.max(...boards, Number(x.msf)) * 1000;
        });
        expect(least, c.label).toBeGreaterThanOrEqual(c.sqft! - 0.01);
        expect(fewer, c.label).toBeLessThan(c.sqft!);
      }
    },
  );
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
    die: { cost: 900, number: "" },
  };
  const die = { cost: 300, number: "" };
  const laminated = { dieCut: { machine: "flatbed", stripDiff: 2, die } };
  const dieCut: ReadonlyArray<readonly [QuoteTypeId, object]> = [
    ["diecut", { dcMachine: "flatbed", stripDiff: 2, die }],
    ["lamination", laminated],
    ["custom_lamination", laminated],
    ["partition", { dcMachine: "flatbed", strip: true, stripDiff: 2, dieCost: 300 }],
  ];
  it.each(dieCut)("prices each break as the whole quote on its process: %s", (type, on) => {
    const own = { ...job(type, [1000, 10000]), ...on };
    const run = runQuote(type, { ...own, dieProcesses: [rotary] }, ctx);
    const [low, high] = run.result.columns;
    expect(low!.pricePerPc).toBeCloseTo(col(type, own).pricePerPc, 9);
    expect(high!.pricePerPc).not.toBeCloseTo(col(type, own, ctx, 1).pricePerPc, 4);
    expect(run.result.columns.map((c) => c.values.dieProcess)).toEqual(["Quote's own", "Rotary"]);
    // Each process's die is charged to the breaks that take it.
    expect(run.result.oneTime.map((c) => [c.amount, c.quantities])).toEqual([
      [300, [1000]],
      [900, [10000]],
    ]);
    // Every row of the table has a value on the breaks it is for.
    for (const r of run.result.rows) {
      expect(
        run.result.columns.some((c) => c.values[r.key] != null),
        r.key,
      ).toBe(true);
    }
    const engine = quoteEngine(type);
    const steps = (i: 0 | 1) =>
      engine
        .toSpec(run.inputs, run.result.columns[i]!, ctx)
        .route.map((s) => s.machineKey)
        .filter((k) => k === "flatbed" || k === "rotary");
    expect(new Set(steps(0))).toEqual(new Set(["flatbed"]));
    expect(new Set(steps(1))).toEqual(new Set(["rotary"]));
  });
});

describe("gluing the joint of a laminated quote", () => {
  it.each(LAMINATED)("costs the gluer at its difficulty, and puts it on the route: %s", (type) => {
    const plain = { ...job(type, [1000]), gluing: undefined };
    const glued = { ...plain, gluing: { difficulty: 2 } };
    const [a, b] = [col(type, plain), col(type, glued)];
    const made = Number(a.values.made);
    // Two passes' worth at the gluer's $ a piece, and its set-up once.
    expect(b.costPerPc - a.costPerPc).toBeCloseTo(
      Number(b.values.glueSetup) + Number(b.values.glueRun),
      9,
    );
    expect(b.labourHrs - a.labourHrs).toBeCloseTo(0.5 + (made * 2) / 1000, 6);
    const draft = quoteEngine(type).toSpec(glued, b, ctx);
    expect(draft.closure).toBe("glue");
    expect(draft.route.at(-1)?.machineKey).toBe("gluing");
  });
});

describe("a target $ an hour", () => {
  it.each(QUOTE_TYPES)("shows what it earns an hour, and prices to a target: %s", (id) => {
    const inputs = job(id, [2000]);
    const was = col(id, inputs);
    const rate = Number(was.values.perHour);
    expect(rate).toBeGreaterThan(0);
    // Priced at the rate it already earns, the price does not move.
    expect(col(id, { ...inputs, targetHourly: rate }).pricePerPc).toBeCloseTo(was.pricePerPc, 6);
    const more = col(id, { ...inputs, targetHourly: rate + 60 });
    expect((more.pricePerPc - was.pricePerPc) * 2000).toBeCloseTo(60 * was.labourHrs, 3);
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
    // Both to the 3 decimals they are sold at.
    const [ownPrice, otherPrice] = [run.result.columns[0]!, flat].map((c) =>
      roundUnitPrice(c.pricePerPc),
    );
    expect(ownPrice! + add).toBeCloseTo(otherPrice!, 9);

    // Sold unassembled: its price, its total and what it costs, from the same quote.
    const way = otherWayRun("partition", both, ctx)!;
    expect(way.addsToCost(2000)).toBeCloseTo(flat.costPerPc - run.result.columns[0]!.costPerPc, 9);
    expect(way.run.description.lines).toContain("Shipped knocked down (unassembled)");
    const [own] = priceBreaks(run.result, {});
    const sold = otherWayBreak(run.result.otherPrice!, own!)!;
    expect(sold.unitPrice).toBeCloseTo(flat.pricePerPc, 2);
    expect(sold.total).toBeCloseTo((sold.unitPrice ?? 0) * 2000, 2);
    expect(otherWayRun("slotted", job("slotted", [2000]), ctx)).toBeNull();
  });
});

describe("freight from the zone rate card", () => {
  const zoneFreight = {
    zoneCode: "ZZN",
    zoneName: "ZZ north",
    service: "standard",
    ratePer: "pallet",
    minimum: 90,
    fuelPct: 10,
    rates: [
      { fromPallets: 1, standard: 40, heavy: null, rush: null },
      { fromPallets: 4, standard: 30, heavy: null, rush: null },
    ],
  };
  it.each(QUOTE_TYPES)("gives a delivered price and leaves the unit price alone: %s", (id) => {
    const base = { ...job(id, [1000]), piecesPerPallet: 500 };
    const was = runQuote(id, base, ctx).result;
    const { result, inputs } = runQuote(id, { ...base, zoneFreight }, ctx);
    const perPallet = perPalletOfResult(result);
    expect(perPallet).toBeGreaterThan(0);
    const pallets = Math.ceil(1000 / perPallet!);
    const freight = Math.max(90, pallets * (pallets >= 4 ? 30 : 40)) * 1.1;
    expect(result.columns[0]!.pricePerPc).toBe(was.columns[0]!.pricePerPc);
    expect(result.columns[0]!.values.zoneFreight).toBeCloseTo(freight, 2);
    const [b] = priceBreaks(result, {});
    expect(b!.deliveredUnitPrice! - b!.unitPrice!).toBeCloseTo(freight / 1000, 2);
    // Reads back as it was saved.
    expect(runQuote(id, inputs, ctx).inputs).toEqual(inputs);
  });
  it("gives way to freight typed on the quote, and says what it needs", () => {
    const box = job("slotted", [1000]) as AnyInputs & { freight: object };
    const typed = { ...box, freight: { ...box.freight, truck: 500 } };
    const withZone = runQuote("slotted", { ...typed, zoneFreight }, ctx).result;
    expect(withZone.columns).toEqual(runQuote("slotted", typed, ctx).result.columns);
    expect(withZone.warnings.join()).toContain("freight typed on this quote is used");
    const kit = runQuote("kitting", { ...job("kitting", [1000]), zoneFreight }, ctx).result;
    expect(kit.columns[0]!.values.freightPc).toBeUndefined();
    expect(kit.warnings.join()).toContain("pieces per pallet");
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
