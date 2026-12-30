import { describe, expect, it } from "vitest";
import type { BoardSpec, IsoDate, PriceBook, QuoteTypeId } from "../../src/index.ts";
import {
  defaultPartitionRates,
  makeQuotingContext,
  QUOTE_ENGINES,
  runQuote,
} from "../../src/quoting/index.ts";
import type { CalcColumn } from "../../src/quoting/types.ts";

/**
 * Randomized quoting test (rl-erp CONTRACT-10 round 24). Every quote type gets random sizes,
 * boards, flutes, liners, upgrades, machines, printing, die and sheet options and 1-5
 * quantities from 50 to 100,000, priced against a made-up price book and the engines'
 * made-up default rates, and every result must hold up: no engine errors, no NaN or
 * undefined, price ≥ cost, total = unit × qty, the unit price never rising with quantity,
 * and a description and spec that read properly.
 *
 * Seeded, so a failure repeats. CI runs 60 of each type; `QUOTE_FUZZ_N=1000 pnpm --filter
 * @rl-one/domain test fuzz` runs a large batch (rl-erp's owner test ran 1,000 of each).
 */

// The domain package has no Node types: read the environment through globalThis.
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const N = Math.max(1, Number(env?.QUOTE_FUZZ_N ?? 60) || 60);
const SEED = 20261212;

// A made-up book (invented round prices): three MSF tiers, SW and DW grades, white and 33#
// medium adders, a small-order set-up.
const BOOK: PriceBook = {
  code: "ZZFUZZ",
  name: "ZZ Fuzz Board",
  supplierCode: null,
  currency: "CAD",
  effectiveDate: "2026-11-01" as IsoDate,
  active: true,
  updatedAt: new Date(0),
  updatedBy: null,
  body: {
    tiers: [
      { key: "t1", label: "0-10 MSF", minMsf: 0 },
      { key: "t2", label: "10-50 MSF", minMsf: 10 },
      { key: "t3", label: "50+ MSF", minMsf: 50 },
    ],
    grades: [
      {
        id: "g32",
        key: "ECT32",
        label: "ZZ 32",
        wall: "SW",
        flutes: ["B", "C", "E"],
        liner: "kraft",
        top: "35",
        mediums: 1,
        prices: [100, 90, 80],
      },
      {
        id: "g44",
        key: "ECT44",
        label: "ZZ 44",
        wall: "SW",
        flutes: ["C"],
        liner: "kraft",
        top: "42",
        mediums: 1,
        prices: [120, 110, 100],
      },
      {
        id: "g200",
        key: "B200",
        label: "ZZ 200#",
        wall: "SW",
        flutes: ["C"],
        liner: "kraft",
        top: "42",
        mediums: 1,
        prices: [115, 105, 95],
      },
      {
        id: "g48",
        key: "ECT48",
        label: "ZZ 48 DW",
        wall: "DW",
        flutes: ["BC"],
        liner: "kraft",
        top: "42",
        mediums: 2,
        prices: [180, 170, 160],
      },
      {
        id: "g61",
        key: "ECT61",
        label: "ZZ 61 DW",
        wall: "DW",
        flutes: ["BC"],
        liner: "kraft",
        top: "56",
        mediums: 2,
        prices: [220, 210, 200],
      },
    ],
    adders: [
      { id: "wh", label: "ZZ white", on: "white", perMSF: 12 },
      { id: "m33", label: "ZZ 33# medium", on: "medium33", perMSF: 5, per: "medium" },
    ],
    surcharges: [],
    sizeAdders: [{ label: "Under 16 wide", dim: "width", under: 16, SW: 5, DW: 7 }],
    setup: [{ label: "Small order", amount: 40, tiers: ["t1"] }],
  },
};

const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [BOOK] } as never, "2026-12-14");

// rl-erp's generator: the same LCG, picks and ranges.
const rng = (seed: number) => {
  let s = seed;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  const pick = <T>(a: ReadonlyArray<T>): T => a[Math.floor(rnd() * a.length)] as T;
  const rr = (a: number, b: number, step?: number) => {
    const v = a + rnd() * (b - a);
    return step ? Math.round(v / step) * step : v;
  };
  return { rnd, pick, rr };
};
type Rng = ReturnType<typeof rng>;

const BOARDS: ReadonlyArray<Omit<BoardSpec, "upgrades" | "supplier">> = [
  { wall: "SW", flute: "C", grade: "ECT32", liner: "kraft" },
  { wall: "SW", flute: "B", grade: "ECT32", liner: "kraft" },
  { wall: "SW", flute: "C", grade: "ECT44", liner: "kraft" },
  { wall: "SW", flute: "E", grade: "ECT32", liner: "white" },
  { wall: "SW", flute: "C", grade: "ECT32", liner: "white" },
  { wall: "SW", flute: "B", grade: "ECT32", liner: "white" },
  { wall: "DW", flute: "BC", grade: "ECT48", liner: "kraft" },
  { wall: "DW", flute: "BC", grade: "ECT61", liner: "kraft" },
  { wall: "SW", flute: "C", grade: "B200", liner: "kraft" },
];
const QTYS = [50, 100, 250, 500, 750, 1000, 1500, 2500, 5000, 7500, 10000, 25000, 50000, 100000];

type Inputs = Record<string, unknown>;
const gen = (r: Rng) => {
  const { rnd, pick, rr } = r;
  const board = (): BoardSpec => ({
    ...pick(BOARDS),
    upgrades: rnd() < 0.15 ? { medium33: true } : {},
    supplier: "auto",
  });
  const qtys = () => {
    const n = 1 + Math.floor(rnd() * 5);
    const set = new Set<number>();
    while (set.size < n) set.add(pick(QTYS));
    return { mode: "qty", values: [...set].sort((a, b) => a - b) };
  };
  const print = () => ({
    colours: 1 + Math.floor(rnd() * 4),
    coverage: rr(5, 100, 5),
    plateCost: pick([0, 0, 250, 400]),
  });
  const box3 = () => ({ L: rr(4, 40, 0.0625), W: rr(3, 30, 0.0625), D: rr(2, 30, 0.0625) });
  /** A die's number out, trim and now and then a finished size typed over, or none (an old quote). */
  const dieSheet = () =>
    rnd() < 0.2
      ? undefined
      : {
          across: pick([1, 1, 2, 3]),
          along: pick([1, 2, 4]),
          ...(rnd() < 0.3 ? { turned: true } : {}),
          finishedW: rnd() < 0.1 ? rr(10, 80, 0.125) : null,
          finishedL: null,
          trimW: pick([1, 1, 0, 0.5]),
          trimL: pick([1, 1, 2]),
        };
  const laminatedDie = () =>
    rnd() < 0.5
      ? {}
      : {
          dieCut: {
            machine: pick(["rotary", "flatbed"]),
            stripDiff: pick([0, 2]),
            die: { cost: pick([0, 300]), number: "" },
            sheet: dieSheet(),
          },
        };
  const oneOf3 = (keys: ReadonlyArray<string>) => {
    const m = pick(keys);
    return Object.fromEntries(keys.map((k) => [k, k === m]));
  };
  const GEN: Record<QuoteTypeId, (i: Inputs) => Inputs> = {
    slotted: (i) => ({
      ...i,
      ...box3(),
      flaps: pick(["RSC", "RSC", "HSC", "FOL", "SLEEVE"]),
      board: board(),
      glueTab: pick([1.625, 1.625, 2, 3, 4]),
      dimsAre: pick(["ID", "ID", "ID", "OD"]),
      print: print(),
      columns: qtys(),
      machines: { ...oneOf3(["aopack", "jumbo", "jumboprint"]), gluing: rnd() < 0.85 },
      extras: { handholes: rnd() < 0.2 },
    }),
    pad: (i) => {
      const m = pick(["guillotine", "aopack", "sheeter", "jumboprint"]);
      return {
        ...i,
        L: rr(4, 60, 0.125),
        W: rr(4, 48, 0.125),
        board: board(),
        columns: qtys(),
        band: rnd() < 0.3,
        padSheet: {
          mode: pick(["stock", "stock", "custom", "manual"]),
          stockW: pick([48, 60, 40, 36]),
          stockL: pick([80, 96, 72, 60]),
        },
        machines: oneOf3(["guillotine", "aopack", "sheeter", "jumboprint"]),
        ...(rnd() < 0.3
          ? {
              rollStock: {
                material: pick(["40pt chip", "ZZ liner"]),
                costPerTon: pick([800, 1200]),
                weightPerMSF: pick([50, 110]),
                cut: pick(["sheeted", "die"]),
                rollW: pick([null, null, 48]),
                numberOut: pick([null, null, 4]),
              },
              dcMachine: pick(["rotary", "flatbed"]),
            }
          : {}),
        ...(m === "jumboprint" ? { print: print() } : {}),
      };
    },
    tray: (i) => ({
      ...i,
      L: rr(4, 30, 0.0625),
      W: rr(3, 24, 0.0625),
      D: rr(1, 8, 0.0625),
      board: board(),
      columns: qtys(),
      machines: oneOf3(["aopack", "jumbo", "jumboprint"]),
      print: print(),
    }),
    wrap: (i) => ({
      ...i,
      L: rr(4, 30, 0.0625),
      W: rr(3, 24, 0.0625),
      D: rr(1, 20, 0.0625),
      board: board(),
      columns: qtys(),
      machines: oneOf3(["aopack", "jumbo", "jumboprint"]),
      print: print(),
    }),
    specialty: (i) => ({
      ...i,
      ...box3(),
      boxType: pick(["two-piece", "dw-fol-rsc", "manual"]),
      board: board(),
      columns: qtys(),
    }),
    diecut: (i) => ({
      ...i,
      L: rr(4, 30, 0.0625),
      W: rr(3, 24, 0.0625),
      D: rr(1, 8, 0.0625),
      board: board(),
      columns: qtys(),
      dcMachine: pick(["rotary", "jumbo", "flatbed"]),
      dcShape: pick(["flat", "mailer", "rotray"]),
      stripDiff: pick([1, 2, 3]),
      dcPrinted: rnd() < 0.3,
      print: print(),
      die: { cost: pick([0, 350, 900]), number: "" },
      padSheet: {
        mode: pick(["stock", "custom", "manual"]),
        stockW: pick([48, 60]),
        stockL: pick([80, 96]),
      },
      machines: { gluing: rnd() < 0.3 },
      dieSheet: dieSheet(),
    }),
    partition: (i) => ({
      ...i,
      cellType: pick(defaultPartitionRates().cells.map((c) => c.name)),
      L: rr(6, 24, 0.0625),
      W: rr(5, 18, 0.0625),
      H: rr(3, 16, 0.0625),
      material: pick(["chip", "chip", "board"]),
      board: board(),
      sheeter: rnd() < 0.5,
      guillotine: rnd() < 0.7,
      slotter: rnd() < 0.5,
      diecut: rnd() < 0.5,
      dcMachine: pick(["rotary", "flatbed"]),
      strip: rnd() < 0.4,
      stripDiff: pick([1, 2, 3]),
      assembly: rnd() < 0.8,
      dieCost: pick([0, 0, 500]),
      wastePct: pick([10, 10, 5, 15]),
      columns: qtys(),
      sheet: {
        mode: pick(["stock", "stock", "custom", "manual"]),
        stockW: pick([48, 60]),
        stockL: pick([80, 96]),
        rollW: pick([0, 0, 36, 42, 48]),
        maxL: pick([80, 80, 60, 96]),
        layout: pick(["sets", "sets", "pieces"]),
        sets: pick([0, 0, 0, 2]),
      },
      pallet: { perPallet: pick([0, 0, 500]), bundleQty: pick([null, 10, 25]) },
      // Card 121's cutting, or none (a quote saved before it).
      cutting:
        rnd() < 0.25
          ? undefined
          : {
              method: pick(["slotted", "diecut"]),
              together: rnd() < 0.5,
              dieTrim: pick([0.5, 0.5, 0, 1]),
              dies: {
                long: { out: pick([0, 0, 4, 6]), w: 0, l: 0 },
                short: { out: pick([0, 0, 6, 8]), w: 0, l: 0 },
              },
              die2Cost: pick([0, 300]),
            },
    }),
    sheeter: (i) => ({
      ...i,
      costPerTon: rr(500, 1500, 10),
      weightPerMSF: rr(60, 160, 1),
      sheetW: rr(12, 60, 0.125),
      sheetL: rr(12, 96, 0.125),
      addTransport: rnd() < 0.5,
      markupPct: pick([20, 30, 40]),
      laminate: rnd() < 0.3,
      columns: qtys(),
    }),
    lamination: (i) => {
      const L = rr(4, 40, 0.0625);
      const W = rr(3, 30, 0.0625);
      const D = rr(2, 30, 0.0625);
      const piece = (w: "outer" | "inner") => {
        const typed = w === "outer" && rnd() < 0.8;
        return {
          ...(i[w] as Inputs),
          flaps: pick(["RSC", "HSC", "FOL", "SLEEVE"]),
          board: board(),
          machine: pick(w === "outer" ? ["aopack", "jumbo", "jumboprint"] : ["aopack", "jumbo"]),
          glueTab: pick([1.625, 2]),
          print: print(),
          ...(typed ? { L: L + 0.5, W: W + 0.5, D: D + 0.25 } : {}),
          // Some inners have a size of their own: a little smaller, or a blank of their own.
          ...(w === "inner" && D > 10
            ? {
                ownSize: true,
                L: L - 0.25,
                W: W - 0.25,
                D: D - 0.125,
                blankW: Math.max(1, W - 1),
                blankL: 2 * (L + W),
              }
            : {}),
        };
      };
      const byBlank = rnd() < 0.3;
      return {
        ...i,
        L,
        W,
        D,
        ...(byBlank
          ? { sizeBy: "blank", blankW: rr(10, 60, 0.0625), blankL: rr(20, 110, 0.0625) }
          : {}),
        marginPct: pick([35, 35, 30, 45]),
        columns: qtys(),
        outer: piece("outer"),
        inner: piece("inner"),
        ...laminatedDie(),
      };
    },
    custom_lamination: (i) => ({
      ...i,
      blankW: rr(10, 60, 0.0625),
      blankL: rr(20, 110, 0.0625),
      marginPct: pick([35, 30, 45]),
      columns: qtys(),
      layers: Array.from({ length: 2 + Math.floor(rnd() * 4) }, (_, k) => ({
        board: board(),
        machine: pick(k === 0 ? ["none", "aopack", "jumbo", "jumboprint"] : ["none", "jumbo"]),
        print: print(),
        msfOverride: rnd() < 0.2 ? rr(200, 900, 1) : null,
      })),
      ...laminatedDie(),
    }),
    kitting: (i) => ({
      ...i,
      lines: Array.from({ length: 1 + Math.floor(rnd() * 4) }, (_, k) => ({
        id: `k${k}`,
        task: `Task ${k}`,
        people: 1 + Math.floor(rnd() * 5),
        rate: rr(20, 70, 1),
        basis: pick(["perHr", "minPer", "hours"]),
        speed: rr(10, 300, 1),
        minPer: rr(0.2, 10, 0.1),
        hours: rr(0.5, 8, 0.5),
        setupMin: pick([0, 10, 30]),
      })),
      costs:
        rnd() < 0.5
          ? [
              { id: "x1", desc: "Labels", amount: rr(0.01, 1, 0.01), per: "kit" },
              { id: "x2", desc: "Wrap", amount: rr(10, 200, 1), per: "job" },
            ]
          : [],
      marginPct: pick([35, 30, 45]),
      columns: qtys(),
    }),
    custom: (i) => {
      const wcs = ["wc_cnc", "wc_flatbed", "wc_rotary", "wc_ffg", "wc_glue", "wc_pack"];
      return {
        ...i,
        style: pick(["RSC", "Display", "Insert", "Custom", "Die-cut"]),
        blank: pick([null, { w: rr(6, 30, 0.125), l: rr(6, 40, 0.125) }]),
        dims: box3(),
        board: Array.from({ length: 1 + Math.floor(rnd() * 2) }, (_, k) => ({
          desc: k === 0 ? "Box" : "Insert",
          sheetW: rr(12, 60, 0.125),
          sheetL: rr(12, 96, 0.125),
          outs: pick([1, 1, 2, 4]),
          piecesPerUnit: pick([1, 1, 2]),
          costPerSheet: rnd() < 0.2 ? rr(0.2, 5, 0.01) : null,
          board: board(),
          msfOverride: null,
          ...(k === 0 ? { dieSheet: dieSheet() } : {}),
        })),
        ops: Array.from({ length: Math.floor(rnd() * 4) }, () => ({
          workcenterId: pick(wcs),
          desc: "",
          setupMin: pick([0, 10, 30]),
          runPerHr: rr(50, 2000, 10),
          basis: pick(["sheets", "units"]),
          boardIdx: null,
          crew: null,
        })),
        extras:
          rnd() < 0.4
            ? [{ desc: "Labels", cost: rr(0.01, 1, 0.01), per: "unit", markup: true }]
            : [],
        tooling:
          rnd() < 0.4
            ? [
                {
                  desc: "Die",
                  cost: pick([300, 900]),
                  billing: pick(["separate", "amortize", "absorb"]),
                },
              ]
            : [],
        freight: { cost: pick([0, 0, 150]), billing: pick(["separate", "include"]) },
        marginPct: pick([25, 30, 40]),
        columns: qtys(),
      };
    },
  };
  return GEN;
};

const BAD_TEXT = /\bNaN\b|undefined|Infinity|\[object Object\]/;

/** Every string and number anywhere in `v`: non-finite numbers and bad text, with their paths. */
const badValues = (v: unknown, path = "", out: Array<string> = []): Array<string> => {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) out.push(`${path} = ${v}`);
  } else if (typeof v === "string") {
    if (BAD_TEXT.test(v)) out.push(`${path} = ${JSON.stringify(v.slice(0, 120))}`);
  } else if (Array.isArray(v)) {
    for (const [i, x] of v.entries()) badValues(x, `${path}[${i}]`, out);
  } else if (typeof v === "object" && v !== null && !(v instanceof Date)) {
    for (const [k, x] of Object.entries(v)) badValues(x, path ? `${path}.${k}` : k, out);
  }
  return out;
};

/** Custom quotes: tooling R&L absorbs, per unit (counted in cost, never in the price). */
const absorbedPerPc = (id: QuoteTypeId, inputs: unknown, qty: number) => {
  if (id !== "custom" || !(qty > 0)) return 0;
  const tooling = (inputs as { tooling: ReadonlyArray<{ cost: number; billing: string }> }).tooling;
  return tooling.filter((t) => t.billing === "absorb").reduce((a, t) => a + t.cost, 0) / qty;
};

const ENGINE_ERROR = /^Could not (price this quote|read the quote's inputs)/;

interface Issue {
  readonly kind: string;
  readonly n: number;
  readonly detail: unknown;
}

/** Runs N random quotes of one type and lists what went wrong. */
const fuzzType = (id: QuoteTypeId): ReadonlyArray<Issue> => {
  const engine = QUOTE_ENGINES[id];
  const r = rng(SEED + id.length * 7919 + id.charCodeAt(0));
  const GEN = gen(r);
  const issues: Array<Issue> = [];
  for (let n = 0; n < N; n++) {
    const raw = GEN[id](JSON.parse(JSON.stringify(engine.defaults(ctx))) as Inputs);
    const note = (kind: string, detail: unknown) =>
      issues.push({ kind, n, detail: { ...(detail as object), raw } });
    let run: ReturnType<typeof runQuote>;
    try {
      run = runQuote(id, raw, ctx);
    } catch (e) {
      note("runQuote throws", { e: String(e) });
      continue;
    }
    const { result, description, inputs } = run;
    const errors = result.warnings.filter((w) => ENGINE_ERROR.test(w));
    if (errors.length) note("engine error", { errors });
    const bad = badValues({ result, description });
    if (bad.length) note("NaN / undefined in the result", { bad: bad.slice(0, 5) });

    const cols = result.columns
      .filter((c) => c.key !== "small" && c.qty > 0)
      .slice()
      .sort((a, b) => a.qty - b.qty);
    const want = new Set(
      ((inputs as { columns: { values: ReadonlyArray<number> } }).columns.values ?? [])
        .map((x) => Math.round(x))
        .filter((x) => x > 0),
    );
    if (cols.length !== want.size && result.warnings.length === 0)
      note("column count differs", { want: [...want], got: cols.map((c) => c.qty) });
    let prev: CalcColumn | null = null;
    for (const c of cols) {
      const p = c.pricePerPc;
      const cost = c.costPerPc;
      if (p <= 0 && result.warnings.length === 0) note("zero price, no warning", { qty: c.qty });
      if (p < 0 || cost < 0) note("negative price or cost", { qty: c.qty, p, cost });
      // Custom tooling "We absorb it" is cost the price never recovers (rl-erp calc.js).
      if (p + 1e-9 < cost - absorbedPerPc(id, inputs, c.qty))
        note("price below cost", { qty: c.qty, p, cost });
      if (Math.abs(c.total - p * c.qty) > Math.max(0.02, p * c.qty * 1e-6))
        note("total is not unit × qty", { qty: c.qty, p, total: c.total });
      if (prev && prev.pricePerPc > 0 && p > prev.pricePerPc * 1.005)
        note("unit price rises with quantity", {
          from: [prev.qty, prev.pricePerPc],
          to: [c.qty, p],
        });
      prev = c;
    }

    if (!description.title.trim()) note("no title", {});
    const first = cols[0];
    if (first) {
      try {
        const spec = engine.toSpec(inputs, first, ctx);
        const badSpec = badValues(spec);
        if (badSpec.length) note("NaN / undefined in the item", { bad: badSpec.slice(0, 5) });
        if (!spec.description.trim()) note("item without a description", {});
        for (const step of spec.route) {
          if (!(step.runPerHour > 0)) note("route step speed not positive", { step });
          if (!(step.setupMinutes >= 0)) note("route step set-up not a number", { step });
        }
        for (const s of spec.sheets) {
          if (!(s.sheets >= 0)) note("sheets to order not a number", { s });
        }
      } catch (e) {
        note("toSpec throws", { e: String(e) });
      }
    }
  }
  return issues;
};

describe(`randomized quotes (${N} of each type, seeded)`, () => {
  for (const id of Object.keys(QUOTE_ENGINES) as Array<QuoteTypeId>) {
    it(`${id}: every random quote prices, describes and makes an item`, () => {
      const issues = fuzzType(id);
      const byKind: Record<string, number> = {};
      for (const i of issues) byKind[i.kind] = (byKind[i.kind] ?? 0) + 1;
      const examples = Object.fromEntries(
        Object.keys(byKind).map((k) => [k, issues.find((i) => i.kind === k)]),
      );
      expect(byKind, JSON.stringify(examples, null, 1).slice(0, 4000)).toEqual({});
    });
  }
});
