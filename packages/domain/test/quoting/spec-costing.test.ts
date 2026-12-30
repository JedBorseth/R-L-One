import { describe, expect, it } from "vitest";
import type { BoardPricer } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS, priceBreaks } from "../../src/quoting/common.ts";
import { QUOTE_ENGINES, runQuote } from "../../src/quoting/index.ts";
import {
  geometryOfDraft,
  runSpecCosting,
  type SpecCostingFacts,
  seedSpecCosting,
  specBlankOf,
} from "../../src/quoting/spec-costing.ts";
import { defaultBoxesRates } from "../../src/quoting/types/boxes/rates.ts";
import type { QuotingContext } from "../../src/quoting/types.ts";

/**
 * The machines a spec's starting costing inputs tick from its route. Made-up machine codes on
 * the placeholder rates: the Jumbo runs plain and printing (one machine, two rate rows), and
 * one slitter code is shared by the sheeter and the guillotine.
 */
const CODES: Readonly<Record<string, string>> = {
  jumbo: "ZZJUMB",
  jumboprint: "ZZJUMB",
  gluing: "ZZGLUE",
  aopack: "ZZAOPK",
  laminator: "ZZAOPK",
  sheeter: "ZZSLIT",
  guillotine: "ZZSLIT",
  slitter: "ZZSLIT",
  rotary: "ZZROTA",
};

const rates = {
  ...defaultBoxesRates(),
  machines: defaultBoxesRates().machines.map((m) => ({ ...m, machineCode: CODES[m.key] ?? null })),
};

const ctx: QuotingContext = {
  settings: DEFAULT_SETTINGS,
  savedRates: (key) => (key === "boxes" ? rates : undefined),
  board: {
    books: [],
    resolve: () => {
      throw new Error("not priced here");
    },
    compare: () => [],
    label: () => "",
    grades: () => [],
    flutes: () => [],
    upgrades: () => [],
  } as unknown as BoardPricer,
  today: "2026-12-15",
};

const facts = (patch: Partial<SpecCostingFacts>): SpecCostingFacts => ({
  blankLayout: "rsc",
  dimsMode: "calculated",
  lengthIn: 12,
  widthIn: 10,
  depthIn: 8,
  glueFlapIn: 1.25,
  blankWidthIn: 0,
  blankLengthIn: 0,
  fluteCode: "C",
  grade: null,
  gradeFlute: null,
  bookCode: null,
  printed: false,
  colours: 0,
  dieRef: "",
  numberUp: 1,
  sheetWidthIn: 0,
  sheetLengthIn: 0,
  routeMachineCodes: [],
  quantities: [1000],
  ...patch,
});

const ticked = (patch: Partial<SpecCostingFacts>) => {
  const seed = seedSpecCosting(facts(patch), QUOTE_ENGINES, ctx);
  const machines = (seed.inputs as unknown as { readonly machines: Record<string, boolean> })
    .machines;
  return {
    machines: Object.keys(machines)
      .filter((k) => machines[k])
      .sort(),
    notes: seed.notes,
  };
};

describe("seedSpecCosting machines", () => {
  it("ticks the Jumbo's plain row for a plain box and its printing row for a printed one", () => {
    const route = { routeMachineCodes: ["ZZJUMB", "ZZGLUE"] };
    expect(ticked(route).machines).toEqual(["gluing", "jumbo"]);
    expect(ticked({ ...route, printed: true, colours: 2 }).machines).toEqual([
      "gluing",
      "jumboprint",
    ]);
  });

  it("starts from the item's colours by name, its placeholders unnamed and all of them stock", () => {
    const print = (patch: Partial<SpecCostingFacts>) =>
      (
        seedSpecCosting(facts({ printed: true, colours: 2, ...patch }), QUOTE_ENGINES, ctx)
          .inputs as unknown as { readonly print: unknown }
      ).print;
    const count = { colours: 2, coverage: 25, plateCost: 0 };
    expect(print({})).toEqual(count);
    expect(print({ colourNames: ["Colour 1", "Colour 2"] })).toEqual(count);
    expect(print({ colourNames: ["Black", "Colour 2"] })).toEqual({
      ...count,
      inks: [
        { name: "Black", kind: "stock" },
        { name: "", kind: "stock" },
      ],
    });
  });

  it("never ticks a row the quote type does not run, and one row per shared machine", () => {
    // The laminator shares the AO pack's code, but slotted boxes do not use it.
    expect(ticked({ routeMachineCodes: ["ZZAOPK"] }).machines).toEqual(["aopack"]);
    // A pad: the guillotine and the sheeter share the slitter's code; the first is ticked.
    expect(ticked({ blankLayout: "pad", routeMachineCodes: ["ZZSLIT"] }).machines).toEqual([
      "guillotine",
    ]);
    // A box or a tray slit on it takes the slitter's own row.
    expect(ticked({ routeMachineCodes: ["ZZSLIT", "ZZGLUE"] }).machines).toEqual([
      "gluing",
      "slitter",
    ]);
    // A die-cut piece still takes its die cutter.
    expect(
      ticked({
        blankLayout: "die_cut",
        blankWidthIn: 20,
        blankLengthIn: 30,
        routeMachineCodes: ["ZZROTA"],
      }).machines,
    ).toEqual(["rotary"]);
  });

  it("says when the item has no route to tick machines from", () => {
    expect(ticked({}).notes).toContain(
      "The item has no route, so no machine is ticked: tick the machines that make it.",
    );
  });
});

describe("seedSpecCosting on a die-cut item", () => {
  const sheetOf = (patch: Partial<SpecCostingFacts>) => {
    const seed = seedSpecCosting(
      facts({
        blankLayout: "die_cut",
        blankWidthIn: 12,
        blankLengthIn: 20,
        numberUp: 4,
        numberOut: [2, 2],
        sheetWidthIn: 25,
        sheetLengthIn: 41.5,
        ...patch,
      }),
      QUOTE_ENGINES,
      ctx,
    );
    return (seed.inputs as unknown as { readonly dieSheet: unknown }).dieSheet;
  };

  it("costs it on its own number out, die and sheet: the trim is what the die leaves", () => {
    expect(sheetOf({})).toMatchObject({ across: 2, along: 2, trimW: 1, trimL: 1.5 });
    // A recorded die, its pieces nested: the finished size is the die's own.
    const dieSize = { widthIn: 23, lengthIn: 39, trimWidthIn: 1, trimLengthIn: 1 };
    expect(sheetOf({ dieSize })).toMatchObject({
      finishedW: 23,
      finishedL: 39,
      trimW: 2,
      trimL: 2.5,
    });
    // No sheet recorded: the trim it says.
    expect(sheetOf({ dieSize, sheetWidthIn: 0, sheetLengthIn: 0 })).toMatchObject({
      trimW: 1,
      trimL: 1,
    });
  });
});

describe("seedSpecCosting margin", () => {
  it("starts from the gross profit a new quote of the same type starts from", () => {
    // A made-up starting gross profit on the boxes rate table, as `pnpm import:rl-erp` stores it.
    const withGp: QuotingContext = {
      ...ctx,
      savedRates: (key) => (key === "boxes" ? { ...rates, gpPct: 22.5 } : undefined),
    };
    const gp = (patch: Partial<SpecCostingFacts>, c: QuotingContext) => {
      const seed = seedSpecCosting(facts(patch), QUOTE_ENGINES, c);
      const engine = QUOTE_ENGINES[seed.quoteType];
      return {
        spec: (seed.inputs as unknown as { readonly gpPct: number }).gpPct,
        quote: (engine.defaults(c) as unknown as { readonly gpPct: number }).gpPct,
      };
    };
    expect(gp({}, withGp)).toEqual({ spec: 22.5, quote: 22.5 });
    expect(gp({ blankLayout: "pad" }, withGp)).toEqual({ spec: 22.5, quote: 22.5 });
  });
});

describe("runSpecCosting", () => {
  it("prices a break at the minimum order value as a quote does, to 4 decimals", () => {
    const raw = {
      L: 6,
      W: 6,
      msfOverride: 100,
      columns: { mode: "qty", values: [3000, 50000] },
    };
    const withMinimum = { ...ctx, settings: { ...DEFAULT_SETTINGS, minBreakValue: 1000 } };
    const { breaks } = runSpecCosting(QUOTE_ENGINES.pad, raw, withMinimum);
    const quoted = priceBreaks(runQuote("pad", raw, withMinimum).result, {});
    expect(breaks.map((b) => b.priceEach)).toEqual(quoted.map((b) => b.unitPrice));
    expect(breaks[0]).toMatchObject({ quantity: 3000, priceEach: 0.3333 });
  });
});

describe("specBlankOf", () => {
  const box = {
    blankLayout: "rsc" as const,
    dimsMode: "calculated" as const,
    fluteCode: "C",
    lengthIn: 18,
    widthIn: 12,
    depthIn: 12,
    glueFlapIn: 1.625,
  };

  it("works out the blank and scores a quote for the same box does", () => {
    const calc = specBlankOf(box, QUOTE_ENGINES, ctx);
    const seed = seedSpecCosting(
      facts({ lengthIn: 18, widthIn: 12, depthIn: 12, glueFlapIn: 1.625 }),
      QUOTE_ENGINES,
      ctx,
    );
    const engine = QUOTE_ENGINES[seed.quoteType];
    const column = { key: "q0", qty: 1000 } as Parameters<typeof engine.toSpec>[1];
    const quoted = geometryOfDraft(engine.toSpec(seed.inputs, column, ctx));
    expect(calc.blank).toEqual({
      width16ths: quoted.blankWidth16ths,
      length16ths: quoted.blankLength16ths,
    });
    expect(calc.scores).toEqual({ mill: quoted.millScores16ths, cross: quoted.crossScores16ths });
    // C flute allowances: (12 + 3/8) + (12 + 3/16), and the glue flap plus four panels.
    expect(calc.blank?.width16ths).toBe(393);
    expect(calc.scores?.cross[0]).toBe(26);
  });

  it("recalculates when a size or the glue flap changes", () => {
    const a = specBlankOf(box, QUOTE_ENGINES, ctx);
    const b = specBlankOf({ ...box, lengthIn: 20, glueFlapIn: 1.5 }, QUOTE_ENGINES, ctx);
    expect((b.blank?.length16ths ?? 0) - (a.blank?.length16ths ?? 0)).toBe(4 * 16 - 2);
  });

  it("keys the scores when the style says so, and the blank of a manual style", () => {
    const keyedScores = specBlankOf({ ...box, dimsMode: "manual_scores" }, QUOTE_ENGINES, ctx);
    expect(keyedScores.blank).not.toBeNull();
    expect(keyedScores.scores).toBeNull();
    expect(specBlankOf({ ...box, dimsMode: "manual" }, QUOTE_ENGINES, ctx)).toEqual({
      blank: null,
      scores: null,
    });
    expect(specBlankOf({ ...box, blankLayout: "die_cut" }, QUOTE_ENGINES, ctx).blank).toBeNull();
    expect(specBlankOf({ ...box, depthIn: 0 }, QUOTE_ENGINES, ctx).blank).toBeNull();
  });

  it("works out a pad, which has no depth and no scores", () => {
    const pad = { ...box, blankLayout: "pad" as const, glueFlapIn: 0 };
    const flat = specBlankOf({ ...pad, depthIn: 0 }, QUOTE_ENGINES, ctx);
    expect([flat.blank?.width16ths, flat.blank?.length16ths].sort()).toEqual([12 * 16, 18 * 16]);
    expect(flat.scores).toBeNull();
    expect(specBlankOf({ ...pad, widthIn: 0 }, QUOTE_ENGINES, ctx).blank).toBeNull();
  });
});
