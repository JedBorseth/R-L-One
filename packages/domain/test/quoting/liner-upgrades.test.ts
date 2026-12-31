import { describe, expect, it } from "vitest";
import type { BoardSpec, IsoDate, PriceBook, PriceBookBody } from "../../src/index.ts";
import { combinationText } from "../../src/index.ts";
import {
  boardMakeText,
  boardUpgradeChips,
  boardUpgradeTable,
  combinationOfMake,
  DEFAULT_SETTINGS,
  fitLinerUpgrades,
  makeBoardPricer,
  makeQuotingContext,
  quoteEngines,
  withLinerChoice,
} from "../../src/quoting/index.ts";

/** Upgrades a supplier prices per liner. A made-up book, with invented round prices. */

const body: PriceBookBody = {
  tiers: [{ key: "t1", label: "Any", minMsf: 0 }],
  grades: [
    {
      id: "s32",
      key: "ECT32",
      label: "ZZ 32",
      wall: "SW",
      flutes: ["B", "C"],
      liner: "kraft",
      combo: "35K-23M-35K",
      mediums: 1,
      prices: [100],
    },
    {
      id: "s29",
      key: "ECT29",
      label: "ZZ 29",
      wall: "SW",
      flutes: ["C"],
      liner: "kraft",
      combo: "35K-23M-26K",
      mediums: 1,
      prices: [90],
    },
    {
      id: "s44",
      key: "ECT44",
      label: "ZZ 44",
      wall: "SW",
      flutes: ["C"],
      liner: "kraft",
      combo: "42K-23M-42K",
      mediums: 1,
      prices: [130],
    },
    {
      id: "d48",
      key: "ECT48",
      label: "ZZ 48 DW",
      wall: "DW",
      flutes: ["BC"],
      liner: "kraft",
      combo: "35K-23M-26K-23M-35K",
      mediums: 2,
      prices: [180],
    },
  ],
  adders: [
    { id: "white", label: "ZZ white #35", on: "white", perMSF: 10 },
    { id: "m33", label: "ZZ 33# medium", on: "medium33", perMSF: 5, per: "medium" },
    {
      id: "k42",
      label: "ZZ kraft 35K → 42K (per liner)",
      on: "extra",
      perMSF: 2.5,
      per: "msf",
      from: "35K",
      to: "42K",
      pos: "any",
    },
    {
      id: "k56",
      label: "ZZ kraft 35K → 56K",
      on: "extra",
      perMSF: 6,
      per: "liner",
      from: "35K",
      to: "56K",
      pos: "any",
    },
  ],
  surcharges: [],
  sizeAdders: [],
  setup: [],
};
const book = {
  code: "ZZM",
  name: "ZZ Mill",
  supplierCode: null,
  currency: "CAD",
  effectiveDate: "2026-12-01" as IsoDate,
  body,
  active: true,
  updatedAt: new Date(0),
  updatedBy: null,
} as PriceBook;

const pricer = makeBoardPricer([book], DEFAULT_SETTINGS, "2026-12-15");
const board = (x: Partial<BoardSpec> = {}): BoardSpec => ({
  wall: "SW",
  flute: "C",
  grade: "ECT32",
  liner: "kraft",
  upgrades: {},
  extras: ["k42"],
  supplier: "ZZM",
  ...x,
});
const both = { linerUpgrades: { k42: ["outside", "inside"] } } as const;
const resolve = (x: Partial<BoardSpec> = {}) => pricer.resolve(board(x), 20);
const madeOf = (x: Partial<BoardSpec>) => {
  const spec = board(x);
  return combinationText(combinationOfMake(resolve(x).make!, spec.flute));
};
const chip = (x: Partial<BoardSpec>, id = "k42") =>
  boardUpgradeChips(pricer, board(x), resolve(x)).find((c) => c.key === `ex:${id}`)!;

it("says the make-up of a white liner or a heavier medium with no liner upgrade", () => {
  const says = (x: Partial<BoardSpec>) => {
    const { make } = resolve({ extras: [], ...x });
    return make && boardMakeText(make);
  };
  expect(says({})).toBeUndefined();
  expect(says({ liner: "white" })).toBe("35W-23M-35K");
  expect(says({ upgrades: { medium33: true } })).toBe("35K-33M-35K");
});

describe("an upgrade priced per liner", () => {
  it("on a quote saved before it was asked is one liner, at the price and in the words it had", () => {
    expect(resolve()).toMatchObject({
      ok: true,
      perMSF: 102.5,
      warnings: [],
      label: "ZZ Mill Any: $100.00 + 2.50 ZZ kraft 35K → 42K (per liner) = $102.50/MSF",
      specLabel: "C flute 32 ECT · ZZ kraft 35K → 42K (per liner)",
    });
    // Nothing says which liner it is, so nothing the mill reads guesses.
    expect(madeOf({})).toBe(
      "35 lb kraft / 23 lb medium, C flute / 35 lb kraft · one 35K liner upgraded to 42K",
    );
  });

  it("is priced for each liner it goes on, and named once with its count", () => {
    expect(resolve(both)).toMatchObject({
      perMSF: 105,
      warnings: [],
      label: "ZZ Mill Any: $100.00 + 5.00 ZZ kraft 35K → 42K, both liners (2 × 2.50) = $105.00/MSF",
      specLabel: "C flute 32 ECT · ZZ kraft 35K → 42K, both liners",
    });
    expect(madeOf(both)).toBe("42 lb kraft / 23 lb medium, C flute / 42 lb kraft");
    const inside = { linerUpgrades: { k42: ["inside"] } } as const;
    expect(resolve(inside).perMSF).toBe(102.5);
    expect(madeOf({ ...inside, upgrades: { medium33: true } })).toBe(
      "35 lb kraft / 33 lb medium, C flute / 42 lb kraft",
    );
  });

  it("can differ on the two sides, one upgrade to a liner", () => {
    const x: Partial<BoardSpec> = {
      extras: ["k42", "k56"],
      linerUpgrades: { k42: ["outside"], k56: ["inside"] },
    };
    expect(resolve(x)).toMatchObject({ perMSF: 108.5, warnings: [] });
    expect(madeOf(x)).toBe("42 lb kraft / 23 lb medium, C flute / 56 lb kraft");
    // The inside liner is the other upgrade's: this one stays where it is.
    expect(chip(x).liners).toEqual({
      value: "outside",
      choices: [{ value: "outside", label: "Outside liner" }],
    });
  });

  it("goes only on the liners that are the one it replaces", () => {
    expect(chip({}).liners?.choices.map((c) => c.label)).toEqual([
      "One liner",
      "Outside liner",
      "Inside liner",
      "Both liners",
    ]);
    expect(chip(both)).toMatchObject({ price: "+$5.00/MSF", liners: { value: "outside+inside" } });
    // ECT29's inside liner is 26K, and double wall's centre liner is.
    expect(chip({ grade: "ECT29" }).liners?.choices).toEqual([
      { value: "", label: "Outside liner" },
    ]);
    const double = { grade: "ECT48", wall: "DW", flute: "BC" } as const;
    expect(chip(double).liners?.choices.map((c) => c.value)).toEqual([
      "",
      "outside",
      "inside",
      "outside+inside",
    ]);
    expect(resolve({ ...double, ...both }).perMSF).toBe(185);
    expect(madeOf({ ...double, ...both })).toBe(
      "42 lb kraft / 23 lb medium, B flute / 26 lb kraft / 23 lb medium, C flute / 42 lb kraft",
    );
  });

  it("leaves a white outside liner alone: one kraft liner to upgrade, not two", () => {
    const white = { ...both, liner: "white" } as const;
    const r = resolve(white);
    expect(r.perMSF).toBe(112.5);
    expect(r.warnings).toEqual([
      "ZZ kraft 35K → 42K (per liner): only the inside liner can be upgraded on this board, so it is priced on one liner.",
    ]);
    expect(madeOf(white)).toBe("35 lb white / 23 lb medium, C flute / 42 lb kraft");
  });

  it("is lowered or taken off when a change leaves it fewer liners, and says so", () => {
    const fit = (next: Partial<BoardSpec>) =>
      fitLinerUpgrades(pricer, board(both), board({ ...both, ...next }));
    const lowered = fit({ liner: "white" });
    expect(lowered.spec.linerUpgrades).toEqual({ k42: ["inside"] });
    expect(lowered.changes).toEqual([
      "ZZ kraft 35K → 42K (per liner) is now on the inside liner only.",
    ]);
    const gone = fit({ grade: "ECT44" });
    expect(gone.spec.extras).toEqual([]);
    expect(gone.spec).not.toHaveProperty("linerUpgrades");
    expect(gone.changes).toHaveLength(1);
    // Other changes leave it alone.
    expect(fit({ upgrades: { medium33: true }, flute: "B" }).changes).toEqual([]);
  });

  it("keeps the choice through every quote type's stored board, and none reads as before", () => {
    const chosen = withLinerChoice(board(), "k42", "outside+inside");
    expect(chosen).toEqual(board(both));
    expect(withLinerChoice(chosen, "k42", "")).toEqual(board());
    const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [book] }, "2026-12-15");
    for (const engine of quoteEngines()) {
      let boards = 0;
      const swap = (v: unknown, to: BoardSpec): unknown => {
        if (Array.isArray(v)) return v.map((x) => swap(x, to));
        if (typeof v !== "object" || v === null) return v;
        if ("grade" in v && "wall" in v && "liner" in v && "supplier" in v) {
          boards += 1;
          return to;
        }
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x, to)]));
      };
      const inputs = engine.defaults(ctx);
      const text = (to: BoardSpec) => JSON.stringify(engine.normalize(swap(inputs, to), ctx));
      const [withChoice, without] = [text(chosen), text(board())];
      if (boards === 0) continue;
      expect(withChoice, engine.id).toContain('"linerUpgrades":{"k42":["outside","inside"]}');
      expect(without, engine.id).not.toContain("linerUpgrades");
    }
  });

  it("is one liner's price in the Board prices panel, whatever the quote has", () => {
    const row = boardUpgradeTable(pricer, board(both), 20).rows.find((r) => r.key === "ex:ZZM:k42");
    expect(row?.cells[0]?.perMSF).toBeCloseTo(2.5, 9);
    expect(row?.on).toBe(true);
  });

  it("starts from the grade's own combination where the book lists none", () => {
    const plain = makeBoardPricer(
      [
        {
          ...book,
          body: {
            ...body,
            grades: body.grades.map(({ combo: _combo, ...g }) => g),
            adders: body.adders.map(({ from: _from, pos: _pos, ...a }) => a),
          },
        } as PriceBook,
      ],
      DEFAULT_SETTINGS,
    );
    const { make } = plain.resolve(board(both), 20);
    const grade = {
      wall: "single",
      plies: [
        { weightLbs: 35, paper: "kraft", flute: null },
        { weightLbs: 23, paper: "semi_chem", flute: "C" },
        { weightLbs: 35, paper: "kraft", flute: null },
      ],
      note: "ZZ note",
    } as const;
    expect(combinationText(combinationOfMake(make!, "C", grade))).toBe(
      "42 lb kraft / 23 lb semi-chem medium, C flute / 42 lb kraft · ZZ note",
    );
  });
});
