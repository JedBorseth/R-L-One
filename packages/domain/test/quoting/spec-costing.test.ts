import { describe, expect, it } from "vitest";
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
import { contextOn, noBoard, plainItem, qty } from "./support.ts";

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

const ctx = contextOn(noBoard, { boxes: rates });

const facts = (patch: Partial<SpecCostingFacts>): SpecCostingFacts => ({
  ...plainItem,
  lengthIn: 12,
  widthIn: 10,
  depthIn: 8,
  glueFlapIn: 1.25,
  blankWidthIn: 0,
  blankLengthIn: 0,
  grade: null,
  gradeFlute: null,
  quantities: [1000],
  ...patch,
});
/** What a quote starts from on such an item; its inputs are read whatever their type. */
const seeded = (patch: Partial<SpecCostingFacts>, at: QuotingContext = ctx) => {
  const seed = seedSpecCosting(facts(patch), QUOTE_ENGINES, at);
  return { ...seed, read: seed.inputs as unknown as Readonly<Record<string, unknown>> };
};
const blankOf = (box: Parameters<typeof specBlankOf>[0]) => specBlankOf(box, QUOTE_ENGINES, ctx);

const ticked = (patch: Partial<SpecCostingFacts>) => {
  const { read, notes } = seeded(patch);
  const machines = read.machines as Readonly<Record<string, boolean>>;
  return {
    machines: Object.keys(machines)
      .filter((k) => machines[k])
      .sort(),
    notes,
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
      seeded({ printed: true, colours: 2, ...patch }).read.print;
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
  const sheetOf = (patch: Partial<SpecCostingFacts>) =>
    seeded({
      blankLayout: "die_cut",
      blankWidthIn: 12,
      blankLengthIn: 20,
      numberUp: 4,
      numberOut: [2, 2],
      sheetWidthIn: 25,
      sheetLengthIn: 41.5,
      ...patch,
    }).read.dieSheet;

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
    const withGp = contextOn(noBoard, { boxes: { ...rates, gpPct: 22.5 } });
    const gp = (patch: Partial<SpecCostingFacts>) => {
      const seed = seeded(patch, withGp);
      const quote = QUOTE_ENGINES[seed.quoteType].defaults(withGp);
      return [seed.read.gpPct, (quote as unknown as { readonly gpPct: number }).gpPct];
    };
    expect(gp({})).toEqual([22.5, 22.5]);
    expect(gp({ blankLayout: "pad" })).toEqual([22.5, 22.5]);
  });
});

describe("runSpecCosting", () => {
  it("prices a break at the minimum order value as a quote does, to 4 decimals", () => {
    const raw = { L: 6, W: 6, msfOverride: 100, columns: qty(3000, 50000) };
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
    const calc = blankOf(box);
    const seed = seeded({ lengthIn: 18, widthIn: 12, depthIn: 12, glueFlapIn: 1.625 });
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
    const a = blankOf(box);
    const b = blankOf({ ...box, lengthIn: 20, glueFlapIn: 1.5 });
    expect((b.blank?.length16ths ?? 0) - (a.blank?.length16ths ?? 0)).toBe(4 * 16 - 2);
  });

  it("keys the scores when the style says so, and the blank of a manual style", () => {
    const keyedScores = blankOf({ ...box, dimsMode: "manual_scores" });
    expect(keyedScores.blank).not.toBeNull();
    expect(keyedScores.scores).toBeNull();
    expect(blankOf({ ...box, dimsMode: "manual" })).toEqual({
      blank: null,
      scores: null,
    });
    expect(blankOf({ ...box, blankLayout: "die_cut" }).blank).toBeNull();
    expect(blankOf({ ...box, depthIn: 0 }).blank).toBeNull();
  });

  it("works out a pad, which has no depth and no scores", () => {
    const pad = { ...box, blankLayout: "pad" as const, glueFlapIn: 0 };
    const flat = blankOf({ ...pad, depthIn: 0 });
    expect([flat.blank?.width16ths, flat.blank?.length16ths].sort()).toEqual([12 * 16, 18 * 16]);
    expect(flat.scores).toBeNull();
    expect(blankOf({ ...pad, widthIn: 0 }).blank).toBeNull();
  });
});
