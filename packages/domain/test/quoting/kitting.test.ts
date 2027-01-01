import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, makeQuotingContext } from "../../src/quoting/common.ts";
import { runQuote } from "../../src/quoting/index.ts";
import {
  type KittingInputs,
  type KittingLine,
  kittingEngine,
  kittingLineCost,
  newKittingCost,
  newKittingLine,
  newKittingPart,
} from "../../src/quoting/types/kitting.ts";
import type { CalcColumn } from "../../src/quoting/types.ts";

// Made-up rates. Every expectation is worked by hand in its comment.
const ctxWith = (kitting?: unknown) =>
  makeQuotingContext(
    { settings: DEFAULT_SETTINGS, rates: kitting === undefined ? {} : { kitting }, books: [] },
    "2026-12-12",
  );
const ctx = ctxWith({ ratePerPerson: 30, marginPct: 30, columns: [600] });

const labour = (over: Partial<KittingLine> = {}): KittingLine => ({
  id: "k1",
  task: "Pack",
  people: 2,
  rate: 30,
  basis: "perHr",
  speed: 60,
  minPer: 2,
  hours: 1,
  setupMin: 15,
  ...over,
});

const quote = (over: Partial<KittingInputs> = {}): KittingInputs => ({
  columns: { mode: "qty", values: [600] },
  desc: "ZZ tray + 2 inserts",
  lines: [labour()],
  costs: [],
  marginPct: 30,
  ...over,
});
const first = (I: KittingInputs): CalcColumn => {
  const c = kittingEngine.calc(I, ctx).columns[0];
  if (!c) throw new Error("no column");
  return c;
};

describe("kitting engine", () => {
  it("kits per hour: (set-up + kits ÷ kits/hr) × people × $/hr each", () => {
    // set-up 15 min × 2 = 0.5 person-h; 600 ÷ 60 = 10 h × 2 = 20 person-h → 20.5 × $30 = $615
    // $1.025 a kit ÷ 0.7 = 1.4643 → $1.464; 600 × 1.464 = $878.40
    const c = first(quote());
    expect(c.values.l_k1).toBeCloseTo(1.025, 9);
    expect(c.costPerPc).toBeCloseTo(1.025, 9);
    expect(c.pricePerPc).toBe(1.464);
    expect(c.total).toBe(878.4);
    expect(c.labourHrs).toBeCloseTo(20.5, 9);
    // real margin on the rounded price: (1.464 − 1.025) ÷ 1.464
    expect(c.marginPct).toBeCloseTo(29.986, 3);
  });

  it("minutes per kit are labour minutes; people only shorten the time", () => {
    // 600 × 2 min = 20 person-h + 0.5 set-up = 20.5 × $30 = $615, whatever the crew
    expect(kittingLineCost(labour({ basis: "minPer" }), 600)).toEqual({
      cost: 615,
      ph: 20.5,
      elapsed: 10.25,
    });
    expect(kittingLineCost(labour({ basis: "minPer", people: 4 }), 600).cost).toBe(30 * (1 + 20));
  });

  it("fixed hours are per person, whatever the quantity", () => {
    // 3 h × 2 people + 0.5 set-up = 6.5 person-h × $30 = $195
    const l = labour({ basis: "hours", hours: 3 });
    expect(kittingLineCost(l, 600).cost).toBe(195);
    expect(kittingLineCost(l, 6000).cost).toBe(195);
  });

  it("other costs per kit or per job", () => {
    // labour $615 + 0.25 × 600 = $150 + $60 per job = $825 → $1.375 a kit
    const c = first(
      quote({
        costs: [
          { id: "x1", desc: "Bag", amount: 0.25, per: "kit" },
          { id: "x2", desc: "Labels", amount: 60, per: "job" },
        ],
      }),
    );
    expect(c.values.x_x1).toBeCloseTo(0.25, 9);
    expect(c.values.x_x2).toBeCloseTo(0.1, 9);
    expect(c.costPerPc).toBeCloseTo(1.375, 9);
    // 1.375 ÷ 0.7 = 1.9643 → $1.964
    expect(c.pricePerPc).toBe(1.964);
  });

  it("clamps the margin to 0 … 95%", () => {
    expect(first(quote({ marginPct: -10 })).pricePerPc).toBe(1.025);
    // 1.025 ÷ 0.05 = 20.50
    expect(first(quote({ marginPct: 99 })).pricePerPc).toBe(20.5);
  });

  it("prices whole, unique quantities in ascending order", () => {
    const r = kittingEngine.calc(
      quote({ columns: { mode: "qty", values: [1000, 250.4, 1000, 0] } }),
      ctx,
    );
    expect(r.columns.map((c) => c.qty)).toEqual([250, 1000]);
    expect(r.columns[0]?.label).toBe("250");
  });

  it("warns about a missing speed or an empty quote", () => {
    expect(kittingEngine.calc(quote({ lines: [labour({ speed: 0 })] }), ctx).warnings).toEqual([
      "Pack: enter kits per hour.",
    ]);
    expect(kittingEngine.calc(quote({ lines: [] }), ctx).warnings).toEqual([
      "Add a labour line to price the kitting.",
    ]);
  });

  it("rows: one per labour line and cost, then the price", () => {
    const r = kittingEngine.calc(quote({ costs: [newKittingCost([])] }), ctx);
    expect(r.rows.map((x) => x.key)).toEqual([
      "l_k1",
      "x_x1",
      "costShown",
      "marginShown",
      "sell",
      "orderTotal",
      "labourHrs",
    ]);
    expect(r.rows[0]?.label).toBe("Pack (2 × $30.00/hr)");
  });

  it("defaults and normalize read the rate table and keep ids unique", () => {
    const d = kittingEngine.defaults(ctx);
    expect(d.marginPct).toBe(30);
    expect(d.columns.values).toEqual([600]);
    expect(d.lines[0]?.rate).toBe(30);
    const I = kittingEngine.normalize(
      {
        lines: [{ id: "a", people: "2", basis: "weird" }, { id: "a" }, {}],
        costs: [{ amount: "5", per: "job" }],
        marginPct: "",
      },
      ctx,
    );
    expect(I.lines.map((l) => l.id)).toEqual(["a", "k2", "k3"]);
    expect(I.lines[0]).toMatchObject({ people: 2, basis: "perHr", rate: 30 });
    expect(I.costs[0]).toMatchObject({ id: "x1", amount: 5, per: "job" });
    expect(I.marginPct).toBe(30);
    expect(
      newKittingLine({ ratePerPerson: 30, marginPct: 30, columns: [], machineCode: null }, I.lines)
        .id,
    ).toBe("k4");
  });

  it("turns a column into job steps", () => {
    const I = quote({
      lines: [labour(), labour({ id: "k2", task: "Seal", basis: "minPer", minPer: 1, people: 3 })],
    });
    const r = kittingEngine.calc(I, ctx);
    const spec = kittingEngine.toSpec(
      I,
      r.columns[0] as CalcColumn,
      ctxWith({ machineCode: "ZZASM" }),
    );
    // minutes per kit: 600 × 1 min = 10 person-h ÷ 3 people = 3.333 h → 600 ÷ 3.333 = 180 kits/hr
    expect(spec.route).toEqual([
      {
        machineKey: "assembly",
        label: "Pack — 2 people",
        words: "Pack",
        setupMinutes: 15,
        runPerHour: 60,
        basis: "pieces",
        operators: 2,
        machineCode: "ZZASM",
      },
      {
        machineKey: "assembly",
        label: "Seal — 3 people",
        words: "Seal",
        setupMinutes: 15,
        runPerHour: 180,
        basis: "pieces",
        operators: 3,
        machineCode: "ZZASM",
      },
    ]);
    expect(spec.jobNotes).toEqual([
      "Kitting: ZZ tray + 2 inserts",
      "600 kits",
      "· Pack, 2 people",
      "· Seal, 3 people",
    ]);
    expect(kittingEngine.describe(I, ctx).lines).toEqual([
      "Kitting: ZZ tray + 2 inserts",
      "Pack",
      "Seal",
    ]);
  });

  it("asks for the parts of a new quote, and warns while its price is the labour alone", () => {
    const run = runQuote("kitting", undefined, ctxWith());
    expect(run.result.warnings).toEqual([expect.stringContaining("labour")]);
  });

  it("prices the items and bought-in parts in the kit with the labour", () => {
    const item = {
      ...newKittingPart("item", []),
      itemNo: "ZZ1001",
      name: "ZZ tray",
      per: 2,
      costs: [
        { qty: 500, cost: 0.9 },
        { qty: 1000, cost: 0.7 },
      ],
    };
    const bought = { ...newKittingPart("part", [item]), partId: 7, name: "ZZ foam", cost: 0.25 };
    const cost = (parts: KittingInputs["parts"]) =>
      kittingEngine.calc(quote({ ...(parts === undefined ? {} : { parts }) }), ctx).columns[0]!;
    // 600 kits take 1,200 trays, so each is 0.70: 2 x 0.70 + 0.25 more than the labour alone.
    const labourOnly = cost(undefined);
    expect(cost([item, bought]).costPerPc - labourOnly.costPerPc).toBeCloseTo(1.65, 3);
    expect(labourOnly.unpriced).toBeUndefined();
    // Nobody knows what this one costs, so the kit's margin can't be worked out.
    expect(cost([{ ...item, costs: [] }]).unpriced).toContain("ZZ1001");
  });

  it("costs a part at each quantity of kits, from its quote or as typed", () => {
    const quoted = {
      ...newKittingPart("quote", []),
      quoteNo: 900001,
      name: "ZZ box",
      per: 2,
      costs: [
        { qty: 500, cost: 2 },
        { qty: 5000, cost: 1.5 },
      ],
    };
    const kit = quote({
      columns: { mode: "qty", values: [250, 2500] },
      lines: [],
      parts: [quoted],
    });
    const costs = (I: KittingInputs) => kittingEngine.calc(I, ctx).columns.map((c) => c.costPerPc);
    // 250 kits take 500 boxes at $2.00 each; 2,500 take 5,000 at $1.50. Two to a kit.
    expect(costs(kit)).toEqual([4, 3]);
    // Typed for each quantity of kits instead.
    const typed = {
      ...quoted,
      costAt: [
        { kits: 250, cost: 3 },
        { kits: 2500, cost: 1 },
      ],
    };
    expect(costs({ ...kit, parts: [typed] })).toEqual([6, 2]);
    // One cost typed for all of them is used, and said to be.
    const flat = kittingEngine.calc({ ...kit, parts: [{ ...quoted, cost: 1.8 }] }, ctx);
    expect(flat.columns.map((c) => c.costPerPc)).toEqual([3.6, 3.6]);
    expect(flat.warnings.join()).toContain("$1.800 typed is used at every quantity");
    expect(flat.warnings.join()).toContain("$2.000 at 250, $1.500 at 2,500");
    // Fewer than its quote's smallest quantity is said too.
    const few = kittingEngine.calc({ ...kit, columns: { mode: "qty", values: [100] } }, ctx);
    expect(few.warnings.join()).toContain("costed from 500 up");
  });

  it("names its parts on the customer's copy when nobody wrote them out", () => {
    const part = { ...newKittingPart("quote", []), quoteNo: 900001, name: "ZZ box", per: 2 };
    const { lines } = kittingEngine.describe(quote({ desc: "", parts: [part] }), ctx);
    expect(lines.slice(0, 2)).toEqual(["Kit, packed", "2 × ZZ box"]);
  });
});
