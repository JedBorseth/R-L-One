import { describe, expect, it } from "vitest";
import type { BoardSpec, IsoDate, PriceBook, PriceBookBody } from "../../src/index.ts";
import { makeBoardPricer } from "../../src/quoting/board.ts";
import {
  boardLadder,
  boardOrderBreaks,
  boardUpgradeTable,
  columnBoardOrder,
} from "../../src/quoting/board-breaks.ts";
import { DEFAULT_SETTINGS } from "../../src/quoting/common.ts";
import type { CalcColumn, OrderSheet } from "../../src/quoting/types.ts";

/**
 * Board prices by supplier: made-up books with invented round prices; every expectation is
 * worked by hand in the comment beside it.
 */

const book = (
  code: string,
  name: string,
  currency: "CAD" | "USD",
  body: PriceBookBody,
  active = true,
) =>
  ({
    code,
    name,
    supplierCode: null,
    currency,
    effectiveDate: "2026-12-01" as IsoDate,
    body,
    active,
    updatedAt: new Date(0),
    updatedBy: null,
  }) as PriceBook;

const grade32 = (prices: ReadonlyArray<number | null>) => ({
  id: "g32",
  key: "ECT32",
  label: "ZZ 32",
  wall: "SW" as const,
  flutes: ["C"],
  liner: "kraft" as const,
  mediums: 1,
  prices: [...prices],
});

const plain = { adders: [], surcharges: [], sizeAdders: [], setup: [] };

/** CAD, four tiers. */
const ZZBOARD = book("ZZBOARD", "ZZ Board", "CAD", {
  ...plain,
  tiers: [
    { key: "t1", label: "0–10 MSF", minMsf: 0 },
    { key: "t2", label: "10–20 MSF", minMsf: 10 },
    { key: "t3", label: "20–50 MSF", minMsf: 20 },
    { key: "t4", label: "50+ MSF", minMsf: 50 },
  ],
  grades: [grade32([110, 105, 98, 90])],
});

/** USD: US$80 / US$72, × 1.25 = $100 / $90 CAD. */
const ZZUSD = book("ZZUSD", "ZZ US Board", "USD", {
  ...plain,
  tiers: [
    { key: "u1", label: "0–25 MSF", minMsf: 0 },
    { key: "u2", label: "25+ MSF", minMsf: 25 },
  ],
  grades: [grade32([80, 72])],
});

/** A $40 set-up on its lowest tier only, which starts at 1 MSF. */
const ZZSET = book("ZZSET", "ZZ Setup Board", "CAD", {
  ...plain,
  tiers: [
    { key: "s1", label: "1–5 MSF", minMsf: 1 },
    { key: "s2", label: "5+ MSF", minMsf: 5 },
  ],
  grades: [grade32([100, 92])],
  setup: [{ label: "Small order", amount: 40, wall: "SW", tiers: ["s1"] }],
});

/** Double wall only: cannot make the single-wall board. */
const ZZDW = book("ZZDW", "ZZ DW Board", "CAD", {
  ...plain,
  tiers: [{ key: "d1", label: "All", minMsf: 0 }],
  grades: [{ ...grade32([150]), id: "g48", key: "ECT48", wall: "DW", flutes: ["BC"] }],
});

const ZZOFF = book("ZZOFF", "ZZ Inactive", "CAD", { ...ZZBOARD.body }, false);

const settings = { ...DEFAULT_SETTINGS, fxUSDCAD: 1.25 };

const spec = (over: Partial<BoardSpec> = {}): BoardSpec => ({
  wall: "SW",
  flute: "C",
  grade: "ECT32",
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
  ...over,
});

const sheet = (sheets: number, w: number, l: number, key = "blank"): OrderSheet => ({
  key,
  label: key,
  sheetW: w,
  sheetL: l,
  up: 1,
  piecesPerUnit: 1,
  oversPct: 0,
  sheetsNet: sheets,
  sheets,
  msf: (sheets * w * l) / 144 / 1000,
  boardLabel: "",
  yieldPct: null,
});

describe("boardOrderBreaks", () => {
  it("Luke's case: 1,000 sheets with a break 10 sheets away is cheaper in total", () => {
    const pricer = makeBoardPricer([ZZBOARD], settings);
    // 39.62 × 72 in = 19.81 sq ft a sheet; 1,000 sheets = 19.81 MSF, in the 10–20 tier ($105).
    const out = boardOrderBreaks(
      pricer,
      spec({ supplier: "ZZBOARD" }),
      { msf: 19.81, lines: [sheet(1000, 39.62, 72)] },
      { nearBreakPct: settings.nearBreakPct },
    );
    expect(out.sheets).toBe(1000);
    expect(out.quotedBook).toBe("ZZBOARD");
    // 19.81 × $105 = $2,080.05
    expect(out.quotedCost).toBeCloseTo(2080.05, 6);
    const zz = out.suppliers[0]!;
    expect(zz).toMatchObject({ bookCode: "ZZBOARD", ok: true, quoted: true, cheapest: true });
    expect(zz.now?.tier.label).toBe("10–20 MSF");
    expect(zz.breaks.map((b) => b.tier.label)).toEqual(["20–50 MSF", "50+ MSF"]);
    const [b20, b50] = zz.breaks;
    // ⌈20,000 ÷ 19.81⌉ = ⌈1,009.59⌉ = 1,010 sheets (+10) = 20.0081 MSF × $98 = $1,960.7938
    expect(b20).toMatchObject({
      sheets: 1010,
      extraSheets: 10,
      perMSFCAD: 98,
      cheaper: true,
      worthIt: true,
      close: true,
    });
    expect(b20!.msf).toBeCloseTo(20.0081, 9);
    expect(b20!.cost).toBeCloseTo(1960.7938, 6);
    expect(b20!.saves).toBeCloseTo(119.2562, 6);
    expect(b20!.savesVsQuote).toBeCloseTo(119.2562, 6);
    // ⌈50,000 ÷ 19.81⌉ = 2,524 sheets = 50.00044 MSF × $90 = $4,500.0396: dearer, and far away.
    expect(b50).toMatchObject({ sheets: 2524, extraSheets: 1524, cheaper: false, close: false });
    expect(b50!.cost).toBeCloseTo(4500.0396, 6);
    expect(b50!.saves).toBeCloseTo(2080.05 - 4500.0396, 6);
  });

  it("prices a USD book in CAD at the settings' rate", () => {
    const pricer = makeBoardPricer([ZZUSD], settings);
    // No sheet lines: work in MSF. 24 MSF × US$80 × 1.25 = $2,400; 25 MSF × US$72 × 1.25 = $2,250.
    const out = boardOrderBreaks(pricer, spec(), { msf: 24, lines: [] });
    const usd = out.suppliers[0]!;
    expect(usd).toMatchObject({ currency: "USD", ok: true, quoted: true });
    expect(usd.now).toMatchObject({ perMSF: 80, perMSFCAD: 100, cost: 2400 });
    expect(usd.breaks).toHaveLength(1);
    expect(usd.breaks[0]).toMatchObject({
      msf: 25,
      extraMsf: 1,
      sheets: null,
      extraSheets: null,
      perMSF: 72,
      perMSFCAD: 90,
      cost: 2250,
      saves: 150,
      cheaper: true,
      close: true,
    });
  });

  it("counts a set-up charge the higher tier drops", () => {
    const pricer = makeBoardPricer([ZZSET], settings);
    // 48 × 30 in = 10 sq ft; 450 sheets = 4.5 MSF: 4.5 × $100 + $40 set-up = $490.
    // 500 sheets = 5 MSF × $92, no set-up = $460: $30 less for 50 more sheets.
    const out = boardOrderBreaks(pricer, spec(), { msf: 4.5, lines: [sheet(450, 48, 30)] });
    const s = out.suppliers[0]!;
    expect(s.now).toMatchObject({ setupCharge: 40, cost: 490, belowMin: false });
    expect(s.breaks[0]).toMatchObject({
      sheets: 500,
      extraSheets: 50,
      setupCharge: 0,
      cost: 460,
      saves: 30,
      worthIt: true,
      close: true,
    });
  });

  it("an order below the lowest tier is priced at that tier; only higher tiers are breaks", () => {
    const pricer = makeBoardPricer([ZZSET], settings);
    // 50 sheets = 0.5 MSF: 0.5 × $100 + $40 = $90. 5 MSF = $460: $370 more, 90% away.
    const out = boardOrderBreaks(pricer, spec(), { msf: 0.5, lines: [sheet(50, 48, 30)] });
    const s = out.suppliers[0]!;
    expect(s.now).toMatchObject({ belowMin: true, cost: 90 });
    expect(s.now?.tier.label).toBe("1–5 MSF");
    expect(s.breaks).toHaveLength(1);
    expect(s.breaks[0]).toMatchObject({ sheets: 500, cost: 460, saves: -370, cheaper: false });
    expect(s.breaks[0]!.close).toBe(false);
  });

  it("a board no supplier lists has no breaks, and says why for each book", () => {
    const pricer = makeBoardPricer([ZZBOARD, ZZUSD], settings);
    const out = boardOrderBreaks(pricer, spec({ grade: "ECT99" }), {
      msf: 10,
      lines: [sheet(1000, 48, 30)],
    });
    expect(out.quotedBook).toBeNull();
    expect(out.quotedCost).toBeNull();
    expect(out.suppliers).toHaveLength(2);
    for (const s of out.suppliers) {
      expect(s.ok).toBe(false);
      expect(s.reason).toMatch(/doesn’t list 99 ECT single wall/);
      expect(s.breaks).toEqual([]);
    }
  });

  it("an order already in the top tier has no breaks", () => {
    const pricer = makeBoardPricer([ZZBOARD], settings);
    const out = boardOrderBreaks(pricer, spec(), { msf: 60, lines: [sheet(6000, 48, 30)] });
    expect(out.suppliers[0]?.now?.tier.label).toBe("50+ MSF");
    expect(out.suppliers[0]?.breaks).toEqual([]);
  });

  it("reaches a break exactly at the tier's minimum, never one sheet short", () => {
    const pricer = makeBoardPricer([ZZBOARD], settings);
    // 990 sheets of 10 sq ft = 9.9 MSF; 10 MSF is exactly 1,000 sheets.
    const out = boardOrderBreaks(pricer, spec(), { msf: 9.9, lines: [sheet(990, 48, 30)] });
    expect(out.suppliers[0]?.breaks[0]).toMatchObject({ sheets: 1000, extraSheets: 10 });
    // Odd sheet sizes: the count reaches the tier and one sheet fewer does not.
    for (const [w, l] of [
      [11.3, 17.75],
      [23.1, 41.0625],
      [39.62, 72],
      [33.3333, 66.6667],
      [16.9, 54.15],
    ] as const) {
      const sq = (w * l) / 144;
      const n = Math.floor(9000 / sq);
      const o = boardOrderBreaks(pricer, spec(), {
        msf: (n * sq) / 1000,
        lines: [sheet(n, w, l)],
      });
      for (const b of o.suppliers[0]!.breaks) {
        const min = b.tier.minMsf;
        expect((b.sheets! * sq) / 1000).toBeGreaterThanOrEqual(min - 1e-9);
        expect(((b.sheets! - 1) * sq) / 1000).toBeLessThan(min - 1e-9);
        expect(pricer.resolve(spec({ supplier: "ZZBOARD" }), b.msf).tier?.minMsf).toBe(min);
      }
    }
  });

  it("several sheet lines scale in proportion, rounded up, and give no single sheet count", () => {
    const pricer = makeBoardPricer([ZZBOARD], settings);
    // 600 long + 300 short sheets of 10 sq ft = 9 MSF × $110 = $990. To reach 10 MSF:
    // ×10/9 → ⌈666.7⌉ = 667 and ⌈333.3⌉ = 334 = 10.01 MSF × $105 = $1,051.05 ($61.05 more).
    const out = boardOrderBreaks(pricer, spec(), {
      msf: 9,
      lines: [sheet(600, 48, 30, "long"), sheet(300, 30, 48, "short")],
    });
    expect(out.sheets).toBeNull();
    expect(out.lineCount).toBe(2);
    const b = out.suppliers[0]!.breaks[0]!;
    expect(b.sheets).toBeNull();
    expect(b.lines).toEqual([
      { key: "long", label: "long", sheets: 667, extraSheets: 67 },
      { key: "short", label: "short", sheets: 334, extraSheets: 34 },
    ]);
    expect(b.msf).toBeCloseTo(10.01, 9);
    expect(b.cost).toBeCloseTo(1051.05, 6);
    expect(b).toMatchObject({ cheaper: false, close: true });
  });

  it("another book's break is worth ordering only when it beats the quote's board too", () => {
    const pricer = makeBoardPricer([ZZBOARD, ZZUSD], settings);
    // Quote on ZZBOARD at 24 MSF: 24 × $98 = $2,352. ZZUSD now: 24 × $100 = $2,400;
    // at 25 MSF: 25 × $90 = $2,250, cheaper than both.
    const out = boardOrderBreaks(pricer, spec({ supplier: "ZZBOARD" }), { msf: 24, lines: [] });
    expect(out.quotedCost).toBeCloseTo(2352, 9);
    const usd = out.suppliers.find((s) => s.bookCode === "ZZUSD")!;
    expect(usd.quoted).toBe(false);
    expect(usd.breaks[0]).toMatchObject({ cost: 2250, saves: 150, worthIt: true });
    expect(usd.breaks[0]!.savesVsQuote).toBeCloseTo(102, 9);
  });

  it("columnBoardOrder takes the ordered sheets' MSF, else the column's", () => {
    const col = (msf: number | null, sheets: ReadonlyArray<OrderSheet>) =>
      ({ msf, orderSheets: sheets }) as unknown as CalcColumn;
    expect(columnBoardOrder(col(9.5, [sheet(990, 48, 30)])).msf).toBeCloseTo(9.9, 9);
    expect(columnBoardOrder(col(9.5, [])).msf).toBe(9.5);
    expect(columnBoardOrder(col(null, [sheet(0, 48, 30)]))).toEqual({ msf: 0, lines: [] });
  });
});

describe("boardLadder", () => {
  const pricer = makeBoardPricer([ZZBOARD, ZZUSD, ZZSET, ZZDW, ZZOFF], settings);

  it("prices every tier of every active book, cheapest first, and marks where orders land", () => {
    // At 4.5 MSF ($/MSF + set-up ÷ MSF): ZZUSD $100, ZZSET $100 + 40/4.5 = $108.89, ZZBOARD $110.
    // At 19.81: ZZSET $92 < ZZUSD $100 < ZZBOARD $105. At 30: ZZUSD $90 < ZZSET $92 < ZZBOARD $98.
    const lad = boardLadder(pricer, spec(), [4.5, 19.81, 30]);
    expect(lad.books.map((b) => b.bookCode)).toEqual(["ZZUSD", "ZZSET", "ZZBOARD", "ZZDW"]);
    expect(lad.cheapest).toEqual(["ZZUSD", "ZZSET", "ZZUSD"]);
    const by = Object.fromEntries(lad.books.map((b) => [b.bookCode, b]));
    expect(by.ZZBOARD!.steps.map((s) => s.perMSFCAD)).toEqual([110, 105, 98, 90]);
    expect(by.ZZBOARD!.landsIn).toEqual([0, 1, 2]);
    expect(by.ZZSET!.landsIn).toEqual([0, 1, 1]);
    expect(by.ZZUSD!.landsIn).toEqual([0, 0, 1]);
    expect(by.ZZUSD).toMatchObject({ currency: "USD", fx: 1.25 });
    expect(by.ZZUSD!.steps.map((s) => [s.perMSF, s.perMSFCAD])).toEqual([
      [80, 100],
      [72, 90],
    ]);
    expect(by.ZZSET!.steps.map((s) => s.setupCharge)).toEqual([40, 0]);
    expect(by.ZZSET!.steps[0]!.tier).toMatchObject({ label: "1–5 MSF", minMsf: 1, index: 0 });
    expect(by.ZZSET!.belowMin).toEqual([false, false, false]);
    expect(by.ZZDW).toMatchObject({ ok: false, steps: [], landsIn: [null, null, null] });
    expect(by.ZZDW!.reason).toMatch(/doesn’t list 32 ECT single wall/);
  });

  it("says when a tier has no price of its own", () => {
    const gap = book("ZZGAP", "ZZ Gap", "CAD", {
      ...plain,
      tiers: ZZBOARD.body.tiers,
      grades: [grade32([110, null, 98, 90])],
    });
    const lad = boardLadder(makeBoardPricer([gap], settings), spec(), [0.5]);
    const steps = lad.books[0]!.steps;
    expect(steps[1]).toMatchObject({ ok: true, perMSFCAD: 110, pricedAs: "0–10 MSF" });
    expect(steps[2]!.pricedAs).toBeNull();
    expect(lad.books[0]!.belowMin).toEqual([false]);
  });

  it("works with a pricer that has no priceTiers (resolves each tier)", () => {
    const { priceTiers: _drop, ...bare } = makeBoardPricer([ZZBOARD], settings);
    const lad = boardLadder(bare, spec(), [12]);
    expect(lad.books[0]!.steps.map((s) => s.perMSFCAD)).toEqual([110, 105, 98, 90]);
    expect(lad.books[0]!.landsIn).toEqual([1]);
  });
});

/** CAD $100: white +$10, 33# medium +$3 a medium, WRA +$4, and its own extra +$6. */
const ZZUPA = book("ZZUPA", "ZZ Upgrade A", "CAD", {
  ...plain,
  tiers: [{ key: "a1", label: "All", minMsf: 0 }],
  grades: [grade32([100])],
  adders: [
    { id: "a-white", label: "ZZ white top", on: "white", perMSF: 10 },
    { id: "a-med", label: "ZZ 33# medium", on: "medium33", perMSF: 3, per: "medium" },
    { id: "a-wra", label: "ZZ WRA", on: "wra", perMSF: 4 },
    { id: "a-coat", label: "ZZ special coat", on: "extra", perMSF: 6 },
    { id: "a-dw", label: "ZZ double wall only", on: "extra", perMSF: 9, wall: "DW" },
  ],
});

/** USD US$80 with a 10% surcharge: white +US$8, non-skid on the flaps +US$2 and a $20 set-up. */
const ZZUPB = book("ZZUPB", "ZZ Upgrade B", "USD", {
  ...plain,
  tiers: [{ key: "b1", label: "Any", minMsf: 0 }],
  grades: [grade32([80])],
  adders: [
    { id: "b-white", label: "ZZ white", on: "white", perMSF: 8 },
    {
      id: "b-ns",
      label: "ZZ non-skid flaps",
      on: "nonskid",
      perMSF: 2,
      variant: "flaps",
      setup: 20,
    },
  ],
  surcharges: [{ id: "b-fuel", label: "ZZ fuel", pct: 10 }],
});

describe("boardUpgradeTable", () => {
  const pricer = makeBoardPricer([ZZUPA, ZZUPB, ZZDW], settings);

  it("prices every option over the plain board at every book", () => {
    const t = boardUpgradeTable(pricer, spec(), 5);
    // Plain board: A $100; B US$80 × 1.10 = US$88 × 1.25 = $110. The DW book cannot make it.
    expect(t.books.map((b) => [b.bookCode, b.ok, b.perMSFCAD])).toEqual([
      ["ZZUPA", true, 100],
      ["ZZUPB", true, 110],
      ["ZZDW", false, 0],
    ]);
    expect(t.books[1]).toMatchObject({ currency: "USD", perMSF: 88, tierLabel: "Any" });
    expect(t.rows.map((r) => r.key)).toEqual([
      "liner:white",
      "up:medium33",
      "up:wra",
      "up:nonskid:flaps",
      "ex:ZZUPA:a-coat",
    ]);
    const row = (key: string) => t.rows.find((r) => r.key === key)!;

    // White: A +$10. B +US$8 × 1.10 = US$8.80, × 1.25 = $11.
    const white = row("liner:white");
    expect(white.label).toBe("White top");
    expect(white.cells[0]).toMatchObject({ ok: true, perMSF: 10, perMSFCAD: 10 });
    expect(white.cells[1]?.ok).toBe(true);
    expect(white.cells[1]?.perMSF).toBeCloseTo(8.8, 9);
    expect(white.cells[1]?.perMSFCAD).toBeCloseTo(11, 9);
    expect(white.cells[2]).toMatchObject({ ok: false });

    // 33# medium: single wall has one medium, so +$3 at A; B does not list it.
    expect(row("up:medium33").cells[0]).toMatchObject({ ok: true, perMSFCAD: 3 });
    expect(row("up:medium33").cells[1]).toMatchObject({ ok: false });
    expect(row("up:medium33").cells[1]?.reason).toContain("ZZ Upgrade B");
    expect(row("up:wra").cells[0]).toMatchObject({ ok: true, perMSFCAD: 4 });

    // Non-skid on the flaps: only B. +US$2 × 1.10 = US$2.20, × 1.25 = $2.75; set-up US$20 = $25.
    const ns = row("up:nonskid:flaps");
    expect(ns.label).toBe("Non-skid, flaps only");
    expect(ns.cells[0]).toMatchObject({ ok: false });
    expect(ns.cells[1]?.perMSFCAD).toBeCloseTo(2.75, 9);
    expect(ns.cells[1]?.setupCharge).toBeCloseTo(25, 9);

    // A's own extra: priced at A only. Its double-wall extra is not for this board.
    const coat = row("ex:ZZUPA:a-coat");
    expect(coat).toMatchObject({ kind: "extra", label: "ZZ special coat" });
    expect(coat.cells[0]).toMatchObject({ ok: true, perMSFCAD: 6 });
    expect(coat.cells[1]).toBeNull();
  });

  it("marks what the quote has, and gives the board with each option added", () => {
    const quote = spec({ liner: "white", upgrades: { wra: true } });
    const t = boardUpgradeTable(pricer, quote, 5);
    const row = (key: string) => t.rows.find((r) => r.key === key)!;
    expect(t.rows.filter((r) => r.on).map((r) => r.key)).toEqual(["liner:white", "up:wra"]);
    // The prices are still over the plain board, whatever the quote has ticked.
    expect(row("up:medium33").cells[0]).toMatchObject({ ok: true, perMSFCAD: 3 });
    expect(row("up:medium33").add).toEqual({
      ...quote,
      upgrades: { wra: true, medium33: true },
    });
    expect(row("up:nonskid:flaps").add.upgrades).toEqual({ wra: true, nonskid: "flaps" });
    // A book's own extra picks that book when the supplier is Auto, and keeps a chosen one.
    expect(row("ex:ZZUPA:a-coat").add).toMatchObject({ supplier: "ZZUPA", extras: ["a-coat"] });
    const chosen = boardUpgradeTable(pricer, spec({ supplier: "ZZUPB" }), 5);
    expect(chosen.rows.find((r) => r.key === "ex:ZZUPA:a-coat")?.add.supplier).toBe("ZZUPB");
  });

  it("keeps an option the quote has even when no book prices it", () => {
    const t = boardUpgradeTable(makeBoardPricer([ZZBOARD], settings), spec({ liner: "coated" }), 5);
    expect(t.rows.map((r) => [r.key, r.on, r.cells[0]?.ok])).toEqual([
      ["liner:coated", true, false],
    ]);
  });
});
