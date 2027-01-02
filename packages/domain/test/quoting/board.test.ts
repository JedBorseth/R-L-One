import { describe, expect, it } from "vitest";
import type {
  BoardSpec,
  BoardSupplierPreference,
  PriceBook,
  PriceBookBody,
} from "../../src/index.ts";
import {
  type BoardResolution,
  boardUpgradeChips,
  boardUpgradeMenu,
  makeBoardPricer,
  normalizeBoardSpec,
} from "../../src/quoting/board.ts";
import {
  bufferedFxRate,
  DEFAULT_SETTINGS,
  forCustomer,
  ratesOfQuote,
  withQuoteRates,
} from "../../src/quoting/common.ts";
import { boardSpec, contextWith, near, priceBook, priceGrade } from "./support.ts";

/**
 * Made-up books with invented round prices; every expectation below is worked by hand.
 * The port was also checked against rl-erp's board.js on rl-erp's real books (outside the repo).
 */

const book = (
  code: string,
  name: string,
  body: Parameters<typeof priceBook>[0],
  over: Parameters<typeof priceBook>[1] = {},
) => priceBook(body, { code, name, ...over });

const ZZA = book("ZZA", "ZZ Board A", {
  tiers: [
    { key: "t1", label: "0–10 MSF", minMsf: 0 },
    { key: "t2", label: "10–50 MSF", minMsf: 10 },
    { key: "t3", label: "50+ MSF", minMsf: 50 },
  ],
  grades: [
    priceGrade([100, 90, 80], { id: "a32", flutes: ["B", "C"], top: "35", combo: "35-26-35" }),
    priceGrade([120, null, 100], { id: "a44", key: "ECT44", label: "ZZ 44", top: "42" }),
    priceGrade([180, 170, 160], {
      id: "a48",
      key: "ECT48",
      also: ["200#"],
      label: "ZZ 48 DW",
      wall: "DW",
      flutes: ["BC"],
      top: "42",
      mediums: 2,
    }),
  ],
  adders: [
    { id: "wl", label: "ZZ white (light)", on: "white", perMSF: 10, topMax: 38 },
    { id: "wh", label: "ZZ white (heavy)", on: "white", perMSF: 14, topMin: 39 },
    { id: "ct", label: "ZZ coated", on: "coated", perMSF: 20 },
    { id: "m33", label: "ZZ 33# medium", on: "medium33", perMSF: 5, per: "medium" },
    { id: "wra", label: "ZZ WRA", on: "wra", perMSF: 3 },
    { id: "zzprint", label: "ZZ print", on: "extra", perMSF: 2 },
  ],
  surcharges: [{ id: "cw", label: "C white", pct: 10, flutes: ["C"], liners: ["white"] }],
  sizeAdders: [{ label: "Under 16 wide", dim: "width", under: 16, SW: 5, DW: 7 }],
});

const ZZB = book(
  "ZZB",
  "ZZ Board B",
  {
    tiers: [
      { key: "t0", label: "0–5 MSF", minMsf: 1 },
      { key: "t1", label: "5+ MSF", minMsf: 5 },
    ],
    grades: [priceGrade([60, 55], { id: "b32", label: "ZZB 32", flutes: null })],
    adders: [
      { id: "bwra", label: "ZZB WRA", on: "wra", perMSF: 2 },
      { id: "wax", label: "Wax medium", on: "waxMedium", perMSF: 4, requires: "vinamyl" },
      { id: "vin", label: "Vinamyl", on: "vinamyl", perMSF: 1.5 },
      { id: "nsf", label: "Non-skid flaps", on: "nonskid", perMSF: 3, variant: "flaps" },
      { id: "nsa", label: "Non-skid full", on: "nonskid", perMSF: 6, variant: "full" },
      {
        id: "tape",
        label: "ZZ tape",
        on: "extra",
        perMSF: 0,
        unit: "1000lf",
        per1000lf: 25,
        setup: 50,
      },
    ],
    setup: [{ label: "Small order", amount: 40, wall: "SW", tiers: ["t0"] }],
  },
  { currency: "USD", effectiveDate: "2026-06-01" },
);

const ZZOLD = book(
  "ZZOLD",
  "ZZ Old",
  { ...ZZA.body, grades: ZZA.body.grades.map((g) => ({ ...g, prices: g.prices.map(() => 1) })) },
  { active: false },
);

const settings = { ...DEFAULT_SETTINGS, fxUSDCAD: 1.25 };
const pricerFor = (...books: ReadonlyArray<PriceBook>) =>
  makeBoardPricer(books, settings, "2026-12-12");
const pricer = pricerFor(ZZA, ZZB, ZZOLD);
const spec = boardSpec;
/** What each adder put on the price. */
const added = (r: BoardResolution) => r.adders.map((a) => [a.label, a.perMSF]);

describe("resolve", () => {
  it("auto picks the cheapest book in CAD and warns about a stale list", () => {
    const r = pricer.resolve(spec(), 30);
    // ZZA t2 = $90; ZZB t1 = US$55 × 1.25 = $68.75 CAD
    expect(r).toMatchObject({
      ok: true,
      auto: true,
      candidates: 2,
      bookCode: "ZZB",
      currency: "USD",
      tier: { key: "t1", label: "5+ MSF", minMsf: 5 },
      basePerMSF: 55,
      perMSF: 55,
      perMSFCAD: 68.75,
      setupCharge: 0,
      nextTier: null,
    });
    expect(r.warnings).toEqual([
      "ZZ Board B prices are 194 days old (effective 2026-06-01) — check for a newer list.",
    ]);
    expect(r.label).toBe("ZZ Board B 5+ MSF: US$55.00 = US$55.00/MSF ≈ $68.75 CAD");
    expect(pricer.compare(spec(), 30).map((x) => [x.bookCode, x.perMSFCAD])).toEqual([
      ["ZZB", 68.75],
      ["ZZA", 90],
    ]);
  });

  it("adds the white liner by outside-liner weight, upgrades and the % surcharge", () => {
    const r = pricer.resolve(
      spec({ supplier: "ZZA", liner: "white", upgrades: { medium33: true, wra: true } }),
      5,
    );
    // 100 + 10 white (35# top ≤ 38) + 5 medium × 1 + 3 WRA = 118; C + white +10% = 129.80
    expect(added(r)).toEqual([
      ["ZZ white (light)", 10],
      ["ZZ 33# medium", 5],
      ["ZZ WRA", 3],
    ]);
    expect(r).toMatchObject({
      ok: true,
      surchargePct: 10,
      ...near({ perMSF: 129.8, perMSFCAD: 129.8 }),
      label:
        "ZZ Board A 0–10 MSF: $100.00 + 10.00 white + 5.00 33# medium + 3.00 WRA + 10% = $129.80/MSF",
      // next tier (10 MSF): (90 + 18) × 1.1 = 118.80
      nextTier: { key: "t2", minMsf: 10, ...near({ perMSFCAD: 118.8 }) },
    });
  });

  it("prices double wall per medium, matches `also` keys and adds small-sheet adders", () => {
    const r = pricer.resolve(
      spec({ wall: "DW", flute: "BC", grade: "200#", upgrades: { medium33: true }, sheetW: 12 }),
      60,
    );
    // t3 160 + 5 × 2 mediums = 170, + 7 DW small-sheet adder (after the surcharge) = 177
    expect(r).toMatchObject({
      ok: true,
      bookCode: "ZZA",
      tier: { key: "t3" },
      perMSF: 177,
      grade: { id: "a48" },
    });
    expect(r.adders.map((a) => [a.label, a.perMSF, a.size ?? false])).toEqual([
      ["ZZ 33# medium ×2", 10, false],
      ["Under 16 wide", 7, true],
    ]);
  });

  it("warns when the sheet is under the grade's minimum width or length (PCKm011)", () => {
    const limited = book("ZZL", "ZZ Board L", {
      ...ZZA.body,
      grades: ZZA.body.grades.map((g) =>
        g.id === "a32" ? { ...g, limits: { minDeckle: 20, minChop: 30, maxScores: 4 } } : g,
      ),
    });
    const p = pricerFor(limited);
    const small = p.resolve(spec({ supplier: "ZZL", sheetW: 18.5, sheetL: 25 }), 5);
    expect(small).toMatchObject({ ok: true, perMSF: 100 });
    expect(small.warnings).toEqual([
      "ZZ Board L: the ZZ 32 sheet is 18.5″ wide, under its minimum width of 20″.",
      "ZZ Board L: the ZZ 32 sheet is 25″ long, under its minimum length of 30″.",
    ]);
    expect(p.resolve(spec({ supplier: "ZZL", sheetW: 20, sheetL: 40 }), 5).warnings).toEqual([]);
    // Without a sheet size there is nothing to check.
    expect(p.resolve(spec({ supplier: "ZZL" }), 5).warnings).toEqual([]);
  });

  it("falls back to the nearest lower listed tier with a warning", () => {
    const r = pricer.resolve(spec({ grade: "ECT44" }), 20);
    expect(r).toMatchObject({ ok: true, bookCode: "ZZA", tier: { key: "t1" }, perMSF: 120 });
    expect(r.warnings).toContain("No 10–50 MSF price listed for ZZ 44 — using the 0–10 MSF price.");
  });

  it("adds required adders and notes per-1000-lineal-ft extras", () => {
    const r = pricer.resolve(
      spec({ supplier: "ZZB", upgrades: { waxMedium: true }, extras: ["tape"] }),
      10,
    );
    // 55 + 4 wax + 1.5 Vinamyl = 60.50; the tape's set-up US$50 → $62.50
    expect(r).toMatchObject({ perMSF: 60.5, setupCharge: 62.5 });
    expect(r.warnings).toEqual(
      expect.arrayContaining([
        "Wax medium requires Vinamyl — added.",
        "ZZ tape: US$25.00 per 1000 lineal ft — add to the quote separately, or enter the sheet's size.",
      ]),
    );
  });

  it("adds the required adder the book lists for the board's wall", () => {
    const vinamyl = (wall: "SW" | "DW", perMSF: number) => ({
      id: `v${wall}`,
      label: `ZZ Vinamyl ${wall}`,
      on: "vinamyl",
      perMSF,
      wall,
    });
    const priced = (adders: PriceBookBody["adders"]) =>
      pricerFor(
        book("ZZW", "ZZ Board W", {
          ...ZZA.body,
          adders: [
            { id: "wax", label: "ZZ wax", on: "waxMedium", perMSF: 20, requires: "vinamyl" },
            ...adders,
          ],
        }),
      ).resolve(
        spec({ wall: "DW", flute: "BC", grade: "ECT48", upgrades: { waxMedium: true } }),
        5,
      );
    // 180 + 20 wax + 12 Vinamyl on double wall.
    const r = priced([vinamyl("SW", 5), vinamyl("DW", 12)]);
    expect(r.perMSF).toBe(212);
    expect(r.warnings).toContain("ZZ wax requires ZZ Vinamyl DW — added.");
    // Single wall's price is not double wall's.
    expect(priced([vinamyl("SW", 5)])).toMatchObject({ ok: false });
  });

  it("prices below the lowest tier with its set-up charge, and ranks it after books that cover the order", () => {
    const r = pricer.resolve(spec({ supplier: "ZZB" }), 0.5);
    expect(r).toMatchObject({ ok: true, belowMin: true, perMSF: 60, setupCharge: 50 });
    expect(r.warnings[0]).toBe(
      "Order is 0.50 MSF — below ZZ Board B’s lowest tier (0–5 MSF); priced at that tier plus US$40.00 setup.",
    );
    expect(r.nextTier).toMatchObject({ key: "t0", minMsf: 1, perMSFCAD: 75 });
    // ZZB ($75 + set-up) is below its minimum, so auto prefers ZZA's $100
    expect(pricer.resolve(spec(), 0.5).bookCode).toBe("ZZA");
  });

  it("picks non-skid by coverage", () => {
    expect(pricer.resolve(spec({ upgrades: { nonskid: "flaps" } }), 10).perMSF).toBe(58);
    expect(pricer.resolve(spec({ upgrades: { nonskid: true } }), 10).perMSF).toBe(61);
  });

  it("explains why a board cannot be priced", () => {
    expect(pricer.resolve(spec({ supplier: "ZZB", grade: "ECT44" }), 10)).toMatchObject({
      ok: false,
      reason: "ZZ Board B doesn’t list 44 ECT single wall.",
    });
    expect(pricer.resolve(spec({ supplier: "ZZA", upgrades: { nonskid: true } }), 10).reason).toBe(
      "ZZ Board A doesn’t list non-skid (full).",
    );
    const none = pricer.resolve(spec({ wall: "DW", flute: null, grade: "ECT61" }), 10);
    expect(none).toMatchObject({ ok: false, bookCode: null, auto: true });
    // Books lacking the same thing are one sentence, however many suppliers are on file.
    expect(none.reason).toBe(
      "No supplier lists this board. 2 price books don’t list 61 ECT double wall.",
    );
    expect(makeBoardPricer([], settings).resolve(spec(), 10).reason).toBe("No board price books.");
  });

  it("prices every flute of a wall from the book's wall price, with no flute warning", () => {
    // ZZA lists 32 ECT "in B/C flute"; ZZB names no flutes. Both price by wall.
    for (const flute of ["B", "C", "E", "F"])
      for (const [supplier, perMSF] of [
        ["ZZA", 90],
        ["ZZB", 55],
      ] as const) {
        const r = pricer.resolve(spec({ supplier, flute }), 10);
        expect(r, `${supplier} ${flute}`).toMatchObject({ ok: true, perMSF });
        expect(r.warnings.filter((w) => /flute/i.test(w))).toEqual([]);
      }
    expect(pricer.resolve(spec({ wall: "DW", flute: "EB", grade: "ECT48" }), 10)).toMatchObject({
      ok: true,
      bookCode: "ZZA",
      perMSF: 170,
    });
    // An old board saved with no flute still prices.
    expect(pricer.resolve(spec({ supplier: "ZZA", flute: null }), 10).perMSF).toBe(90);
  });

  it("prices a flute from its own row when the book lists one", () => {
    const [a32] = ZZA.body.grades;
    const zz = book("ZZF", "ZZ Flutes", {
      ...ZZA.body,
      grades: [
        { ...a32!, id: "bc", flutes: ["B", "C"], prices: [100, 90, 80] },
        { ...a32!, id: "e", flutes: ["E"], prices: [110, 99, 88] },
      ],
      surcharges: [],
    });
    const p = pricerFor(zz);
    expect(p.resolve(spec({ flute: "E" }), 10).perMSF).toBe(99);
    expect(p.resolve(spec({ flute: "C" }), 10).perMSF).toBe(90);
    // A flute no row names takes the cheapest wall price.
    expect(p.resolve(spec({ flute: "F" }), 10).perMSF).toBe(90);
  });

  it("adds a flute upcharge only to boards in its flutes", () => {
    const zz = book("ZZU", "ZZ Upcharge", {
      ...ZZA.body,
      adders: [
        ...ZZA.body.adders,
        { id: "eup", label: "ZZ E flute", on: "flute", perMSF: 6, flutes: ["E"] },
        { id: "fwra", label: "ZZ F WRA", on: "wra", perMSF: 9, flutes: ["F"] },
      ],
      surcharges: [],
    });
    const p = pricerFor(zz);
    const e = p.resolve(spec({ flute: "E" }), 10);
    expect(e).toMatchObject({ ok: true, basePerMSF: 90, perMSF: 96 });
    expect(e.adders).toEqual([expect.objectContaining({ id: "eup", perMSF: 6 })]);
    for (const flute of ["B", "C", null]) {
      const r = p.resolve(spec({ flute }), 10);
      expect(r).toMatchObject({ ok: true, perMSF: 90, adders: [] });
    }
    // An upgrade adder named for a flute is offered only on that flute.
    expect(p.resolve(spec({ flute: "C", upgrades: { wra: true } }), 10).perMSF).toBe(93);
    expect(p.resolve(spec({ flute: "F", upgrades: { wra: true } }), 10).perMSF).toBe(93);
    expect(p.upgrades().some((u) => u.key === "eup" || u.key === "flute")).toBe(false);
  });

  it("never takes a $0 price from a book as the board's price", () => {
    const zero = book("ZZZ", "ZZ Zero", {
      ...ZZA.body,
      grades: ZZA.body.grades.map((g) =>
        g.id === "a32"
          ? { ...g, prices: [0, 90, 0] }
          : g.id === "a44"
            ? { ...g, prices: [0, 0, 0] }
            : g,
      ),
      adders: [
        { id: "w0", label: "ZZ white (no price)", on: "white", perMSF: 0 },
        { id: "w40", label: "ZZ white", on: "white", perMSF: 40 },
        { id: "wra0", label: "ZZ WRA (no price)", on: "wra", perMSF: 0 },
        {
          id: "nslf",
          label: "ZZ non-skid lf",
          on: "nonskid",
          perMSF: 0,
          unit: "1000lf",
          per1000lf: 9,
        },
        { id: "ns8", label: "ZZ non-skid", on: "nonskid", perMSF: 8 },
      ],
      surcharges: [],
      sizeAdders: [],
    });
    const p = pricerFor(zero);
    // A $0 tier is a blank cell: the 0–10 MSF order takes the next listed tier ($90), not $0.
    expect(p.resolve(spec({ supplier: "ZZZ" }), 5)).toMatchObject({ ok: true, perMSF: 90 });
    // A grade listed only at $0 is price on request.
    expect(p.resolve(spec({ supplier: "ZZZ", grade: "ECT44" }), 5)).toMatchObject({ ok: false });
    // White top: the $40 option, never the $0 one.
    const white = p.resolve(spec({ supplier: "ZZZ", liner: "white" }), 20);
    expect(added(white)).toEqual([["ZZ white", 40]]);
    expect(white.perMSF).toBe(130);
    // An upgrade listed only at $0 cannot be priced.
    const wra = p.resolve(spec({ supplier: "ZZZ", upgrades: { wra: true } }), 20);
    expect(wra).toMatchObject({
      ok: false,
      reason:
        "Price on request — ZZ Zero lists water-resistant adhesive (WRA) for ZZ 32 without a price.",
    });
    // A $/MSF non-skid is costed; the per-1000-lineal-ft row (quoted separately) does not win.
    const ns = p.resolve(spec({ supplier: "ZZZ", upgrades: { nonskid: true } }), 20);
    expect(added(ns)).toEqual([["ZZ non-skid", 8]]);
    expect(ns.perMSF).toBe(98);
  });

  it("leaves inactive books out of auto but prices them when chosen", () => {
    expect(pricer.compare(spec(), 30).map((r) => r.bookCode)).not.toContain("ZZOLD");
    const r = pricer.resolve(spec({ supplier: "ZZOLD" }), 30);
    expect(r).toMatchObject({ ok: true, perMSF: 1 });
    expect(r.warnings[0]).toBe("ZZ Old price list is inactive.");
    const missing = pricer.resolve(spec({ supplier: "ZZGONE" }), 30);
    expect(missing).toMatchObject({ ok: true, bookCode: "ZZB", auto: true });
    expect(missing.warnings[0]).toBe(
      "The chosen supplier price list is missing — using the cheapest (ZZ Board B).",
    );
  });
});

describe("catalogue", () => {
  it("labels an item", () => {
    expect(
      pricer.label(
        spec({
          liner: "white",
          upgrades: { medium33: true, nonskid: "flaps" },
          extras: ["zzprint"],
        }),
      ),
    ).toBe("C flute 32 ECT · white top · 33# medium · non-skid (flaps only) · ZZ print");
    expect(pricer.label(spec({ wall: "DW", flute: null, grade: "200#" }))).toBe("200# test DW");
  });

  it("lists grades, flutes and every upgrade the active books offer", () => {
    expect(pricer.grades("SW").map((g) => g.label)).toEqual(["32 ECT", "44 ECT"]);
    expect(pricer.grades("DW").map((g) => g.key)).toEqual(["ECT48", "200#"]);
    expect(pricer.flutes("SW")).toEqual(["B", "C"]);
    expect(pricer.upgrades().map((u) => [u.kind, u.key, u.books.join()])).toEqual([
      ["upgrade", "medium33", "ZZA"],
      ["upgrade", "wra", "ZZA,ZZB"],
      ["upgrade", "waxMedium", "ZZB"],
      ["upgrade", "nonskid", "ZZB"],
      ["extra", "zzprint", "ZZA"],
      ["extra", "vin", "ZZB"],
      ["extra", "tape", "ZZB"],
    ]);
    expect(pricer.upgrades().find((u) => u.key === "nonskid")?.variants).toEqual(["flaps", "full"]);
  });

  it("builds the upgrade dropdown and chips", () => {
    const menu = boardUpgradeMenu(pricer, spec());
    expect(menu.map((g) => g.label)).toEqual([
      "Common upgrades",
      "Any supplier",
      "ZZ Board A only",
      "ZZ Board B only",
    ]);
    expect(menu[0]?.options.find((o) => o.k === "wra")?.text).toBe(
      "Water-resistant adhesive (WRA) — ZZ Board A +$3.00/MSF · ZZ Board B +US$2.00/MSF",
    );
    const atA = boardUpgradeMenu(pricer, spec({ supplier: "ZZA", upgrades: { wra: true } }));
    expect(atA.map((g) => [g.label, g.options.map((o) => o.text)])).toEqual([
      ["Common upgrades", ["ZZ 33# medium — +$5.00/MSF"]],
      ["More ZZ Board A options", ["ZZ print — +$2.00/MSF"]],
    ]);
    const s = spec({ supplier: "ZZA", upgrades: { wra: true, nonskid: "flaps" } });
    expect(boardUpgradeChips(pricer, s, pricer.resolve(s, 10))).toEqual([
      { key: "up:wra", label: "ZZ WRA", price: "+$3.00/MSF", warn: "", nonskid: null },
      {
        key: "up:nonskid",
        label: "Non-skid",
        price: "",
        warn: "not at ZZ Board A",
        nonskid: "flaps",
      },
    ]);
  });

  it("puts the common upgrades first, in bold, and not again below", () => {
    // White tops by weight: one book names it in the label, the other in `to`.
    const ZZW = book("ZZW", "ZZ White", {
      ...ZZA.body,
      adders: [
        { id: "w35", label: "ZZ white top #35", on: "white", perMSF: 9, topMax: 35 },
        { id: "w56", label: "ZZ white top #56", on: "white", perMSF: 15, topMin: 43 },
        { id: "m33", label: "ZZ 33# medium", on: "medium33", perMSF: 5, per: "medium" },
        { id: "wra", label: "ZZ WRA", on: "wra", perMSF: 3 },
        { id: "wax", label: "ZZ wax medium", on: "waxMedium", perMSF: 4 },
      ],
    });
    const ZZT = book("ZZT", "ZZ To", {
      ...ZZA.body,
      adders: [
        { id: "t35", label: "ZZ white 35K to 35W", on: "white", perMSF: 11, from: "35", to: "35W" },
      ],
    });
    const p = pricerFor(ZZW, ZZT);
    const menu = boardUpgradeMenu(p, spec());
    expect(menu.map((g) => [g.label, g.common ?? false])).toEqual([
      ["Common upgrades", true],
      ["Any supplier", false],
    ]);
    expect(menu[0]?.options.map((o) => o.text)).toEqual([
      "Water-resistant adhesive (WRA) — ZZ White +$3.00/MSF",
      "33# medium — ZZ White +$5.00/MSF",
      "35# white top — ZZ White +$9.00/MSF · ZZ To +$11.00/MSF",
    ]);
    // 56# white is for heavier outside liners: not on this 35 top grade.
    expect(menu[1]?.options.map((o) => o.k)).toEqual(["waxMedium"]);
    expect(menu[0]?.options[2]).toMatchObject({ kind: "white", to: "35W" });

    // One supplier: the same order, its own prices.
    const atT = boardUpgradeMenu(p, spec({ supplier: "ZZT" }));
    expect(atT.map((g) => [g.label, g.options.map((o) => o.text)])).toEqual([
      ["Common upgrades", ["35# white top — +$11.00/MSF"]],
    ]);

    // Picked: the white top is a chip and leaves the list; the price uses the weight's adder.
    const picked = spec({
      supplier: "ZZW",
      liner: "white",
      whiteTo: "35W",
      upgrades: { wra: true },
    });
    expect(boardUpgradeMenu(p, picked)[0]?.options.map((o) => o.text)).toEqual([
      "ZZ 33# medium — +$5.00/MSF",
    ]);
    const r = p.resolve(picked, 10);
    expect(r.adders[0]).toMatchObject({ id: "w35", short: "35# white", perMSF: 9 });
    expect(boardUpgradeChips(p, picked, r)[0]).toEqual({
      key: "white",
      label: "35# white top",
      price: "+$9.00/MSF",
      warn: "",
      nonskid: null,
    });
    // A heavier grade has no 35# white there: the chip says so.
    const heavy = { ...picked, grade: "ECT44" };
    expect(boardUpgradeChips(p, heavy, p.resolve(heavy, 10))[0]?.warn).toBe(
      "not for this grade at ZZ White",
    );
  });

  it("reads a stored item tolerantly", () => {
    expect(normalizeBoardSpec({ wall: "XX", liner: "pink", flute: "" })).toEqual({
      wall: "SW",
      flute: null,
      grade: "",
      liner: "kraft",
      upgrades: {},
      extras: [],
      supplier: "auto",
    });
  });
});

describe("exchange rates", () => {
  it("keeps the bank's rate as it is when Setup's buffer is zero", () => {
    expect(bufferedFxRate(1.44491, 0)).toBe(1.44491);
  });

  it("prices a quote's US$ books at its own buying rate, and keeps Setup's otherwise", () => {
    const ctx = contextWith({ settings, books: [ZZA, ZZB] }, "2026-12-12");
    const cad = (on: typeof ctx, supplier: string) =>
      on.board.resolve(spec({ supplier }), 30).perMSFCAD;
    expect(cad(ctx, "ZZB")).toBe(68.75);

    const own = withQuoteRates(ctx, { fxUSDCAD: 1.7, usdSell: 1.3 });
    expect(own.settings).toMatchObject({ fxUSDCAD: 1.7, usdSell: 1.3 });
    // US$55 × 1.7 = $93.50 CAD; a CA$ book is unchanged.
    expect(cad(own, "ZZB")).toBeCloseTo(93.5, 6);
    expect(cad(own, "ZZA")).toBe(cad(ctx, "ZZA"));
    // At 1.7, ZZA's $90 is now the cheaper.
    expect(own.board.resolve(spec(), 30).bookCode).toBe("ZZA");

    // Setup's own rates, or none saved: the same context.
    expect(withQuoteRates(ctx, { fxUSDCAD: 1.25, usdSell: settings.usdSell })).toBe(ctx);
    expect(withQuoteRates(ctx, null)).toBe(ctx);
    // A quote from before quotes kept their rates takes Setup's.
    expect(ratesOfQuote({ fxUSDCAD: null, usdSell: null }, settings)).toEqual({
      fxUSDCAD: 1.25,
      usdSell: settings.usdSell,
    });
  });
});

describe("preferred suppliers", () => {
  const rule = (patch: Partial<BoardSupplierPreference>): BoardSupplierPreference => ({
    grade: "ECT32",
    fluteCode: "C",
    supplierCode: "ZZSUPA" as never,
    minWidth16ths: null,
    maxWidth16ths: null,
    minLength16ths: null,
    maxLength16ths: null,
    minMsf: null,
    maxMsf: null,
    customerCode: null,
    ...patch,
  });
  const books = [
    { ...ZZA, supplierCode: "ZZSUPA" },
    { ...ZZB, supplierCode: "ZZSUPB" },
  ] as ReadonlyArray<PriceBook>;
  const takes = (
    rules: ReadonlyArray<BoardSupplierPreference>,
    msf: number,
    customerCode: string | null = null,
    over: Partial<BoardSpec> = {},
  ) => {
    const ctx = contextWith(
      { settings: { fxUSDCAD: 1.25 }, books, supplierRules: rules },
      "2026-12-12",
    );
    return forCustomer(ctx, customerCode).board.resolve(spec(over), msf);
  };

  it("starts Auto at the rule's supplier and says when another is cheaper", () => {
    // ZZA charges $90 for 30 MSF where ZZB charges $68.75.
    expect(takes([], 30).bookCode).toBe("ZZB");
    expect(takes([rule({})], 30)).toMatchObject({
      bookCode: "ZZA",
      preferred: true,
      cheaper: { supplier: "ZZ Board B", perMSFCAD: 68.75 },
    });
    // Staff still pick any supplier by hand.
    expect(takes([rule({})], 30, null, { supplier: "ZZB" }).bookCode).toBe("ZZB");
  });

  it("goes by the order's MSF, and first by the customer's own rule", () => {
    const rules = [
      rule({ minMsf: 20 }),
      rule({ supplierCode: "ZZSUPB" as never, customerCode: "ZZCUST" as never }),
    ];
    expect(takes(rules, 30).bookCode).toBe("ZZA");
    expect(takes(rules, 10)).toMatchObject({ bookCode: "ZZB" });
    expect(takes(rules, 10).preferred).toBeUndefined();
    expect(takes(rules, 30, "ZZCUST")).toMatchObject({ bookCode: "ZZB", preferred: true });
  });

  it("falls back to the cheapest when the preferred supplier can't make the board", () => {
    // ZZB doesn't list ECT44.
    const only = rule({ grade: "ECT44", supplierCode: "ZZSUPB" as never });
    expect(takes([only], 30, null, { grade: "ECT44" })).toMatchObject({ bookCode: "ZZA" });
  });
});
