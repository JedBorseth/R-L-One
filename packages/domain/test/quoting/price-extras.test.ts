import { describe, expect, it } from "vitest";
import {
  boxesRates,
  boxMachineCost,
  extraTicks,
  type LaminationInputs,
  makeQuotingContext,
  outsideProcessOf,
  priceBreaks,
  quoteEngine,
  quoteEngines,
  runQuote,
  typedSteps,
  withExtraTick,
} from "../../src/quoting/index.ts";

// No books or rates: every engine's placeholder rates, with a typed board price where it needs one.
const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-01");
/** Without Custom's minimum order charge, which is on the price with the extras in it. */
const noMinimum = makeQuotingContext(
  { settings: {}, rates: { custom: { minOrderCharge: 0 } }, books: [] },
  "2026-12-01",
);
const coating = {
  kind: "outside",
  label: "ZZ coating",
  cost: 0.2,
  per: "piece",
  markup: true,
} as const;
const handles = {
  kind: "bought_in",
  label: "",
  cost: 50,
  per: "order",
  markup: false,
} as const;

describe("outside work and bought-in parts", () => {
  it("add their cost to every type's break, marked up at its gross profit or passed on at cost", () => {
    const ctx = noMinimum;
    for (const e of quoteEngines()) {
      const inputs = e.defaults(ctx);
      const plain = runQuote(e.id, inputs, ctx);
      const run = runQuote(e.id, { ...inputs, priceExtras: [coating, handles] }, ctx);
      run.result.columns.forEach((c, i) => {
        const was = plain.result.columns[i]!;
        expect(c.costPerPc, e.id).toBeCloseTo(was.costPerPc + 0.2 + 50 / c.qty, 8);
        expect(c.pricePerPc, e.id).toBeCloseTo(
          was.pricePerPc + 0.2 / (1 - was.gpPct / 100) + 50 / c.qty,
          8,
        );
        expect(c.total, e.id).toBeCloseTo(c.pricePerPc * c.qty, 6);
      });
    }
  });

  it("keep the near-break and sheet suggestions at the price the quote would then have", () => {
    const pad = quoteEngine("pad");
    const at = (qty: number, extras: ReadonlyArray<unknown>) =>
      runQuote(
        "pad",
        {
          ...pad.defaults(book),
          columns: { mode: "qty", values: [qty] },
          L: 24,
          W: 24,
          priceExtras: extras,
        },
        book,
      ).result;
    const book = makeQuotingContext(
      {
        settings: { nearBreakPct: 50 },
        rates: {},
        books: [
          {
            code: "zz",
            name: "ZZ book",
            supplierCode: null,
            currency: "CAD",
            effectiveDate: null,
            active: true,
            body: {
              source: "ZZ",
              tiers: [
                { key: "a", label: "small", minMsf: 0 },
                { key: "b", label: "large", minMsf: 10 },
              ],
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
                  prices: [120, 80],
                },
              ],
              adders: [],
              surcharges: [],
              sizeAdders: [],
              setup: [],
            },
          } as never,
        ],
      },
      "2026-12-01",
    );
    const run = at(2000, [coating, handles]);
    const near = run.nearBreaks[0];
    expect(near).toBeDefined();
    const there = at(near!.qty, [coating, handles]).columns[0]!;
    expect(near!.pricePerPc).toBeCloseTo(there.pricePerPc, 8);
    const [then, now] = near!.note.match(/\$[\d,]+\.\d{3}/g) ?? [];
    expect(Number(then?.slice(1))).toBeCloseTo(there.pricePerPc, 2);
    expect(Number(now?.slice(1))).toBeCloseTo(run.columns[0]!.pricePerPc, 2);
  });

  it("with no cost typed yet are said to be left out of the price", () => {
    const pad = quoteEngine("pad").defaults(ctx);
    const tape = { ...coating, kind: "bought_in", label: "ZZ tape", cost: 0 };
    const warned = (extras: ReadonlyArray<unknown>) =>
      runQuote("pad", { ...pad, priceExtras: extras }, ctx).result.warnings.join();
    expect(warned([tape])).toContain("ZZ tape: no cost is entered");
    expect(warned([coating, tape])).toContain("ZZ tape: no cost is entered");
    expect(warned([{ ...tape, cost: 0.05 }])).not.toContain("no cost is entered");
  });

  it("reach the customer's copy only when ticked, and name a Custom quote for a part we resell", () => {
    const slotted = quoteEngine("slotted");
    const lines = (extra: object) =>
      runQuote("slotted", { ...slotted.defaults(ctx), priceExtras: [extra] }, ctx).description
        .lines;
    expect(lines(coating).join()).not.toContain("ZZ coating");
    expect(lines({ ...coating, printed: true })).toContain("Includes: ZZ coating");

    const custom = quoteEngine("custom");
    const tape = { ...handles, label: "ZZ tape", printed: true };
    const resold = runQuote(
      "custom",
      { ...custom.defaults(ctx), style: "Custom", board: [], priceExtras: [tape] },
      ctx,
    ).description;
    expect(resold.title).toBe("ZZ tape");
    expect(resold.lines.join()).not.toMatch(/Custom|Includes/);
  });

  it("leave a quote with none exactly as it was saved, and go to the job when there are some", () => {
    for (const e of quoteEngines()) {
      expect(JSON.stringify(e.normalize(e.defaults(ctx), ctx)), e.id).not.toMatch(
        /priceExtras|dieCut"/,
      );
    }
    const slotted = quoteEngine("slotted");
    const run = runQuote(
      "slotted",
      { ...slotted.defaults(ctx), priceExtras: [coating, handles] },
      ctx,
    );
    expect(slotted.toSpec(run.inputs, run.result.columns[0]!, ctx).outsideWork).toEqual([
      {
        kind: "outside",
        label: "ZZ coating",
        step: expect.objectContaining({ process: "OTHER", label: "ZZ coating" }),
      },
      { kind: "bought_in", label: "Bought-in part" },
    ]);
  });

  it("read the outside process from the label, unless one is picked", () => {
    expect(
      ["ZZ litho print 4c", "Laminating", "Steel rule die-cutting", "Freight in", "ZZ coating"].map(
        (label) => outsideProcessOf({ kind: "outside", label }),
      ),
    ).toEqual(["PRINT", "LAMINATE", "DIECUT", "", "OTHER"]);
    expect(outsideProcessOf({ ...coating, label: "ZZ litho print", process: "GLUE" })).toBe("GLUE");
    expect(outsideProcessOf({ ...coating, label: "ZZ litho print", process: "" })).toBe("");
  });
});

describe("the extras with a rate", () => {
  it("are the same on every type: priced, put on the copy, and taken off again", () => {
    const ctx = noMinimum;
    const offered = extraTicks("slotted", quoteEngine("slotted").defaults(ctx), ctx);
    expect(offered.map((t) => t.key)).toEqual(["handholes", "band"]);
    for (const e of quoteEngines()) {
      const d = e.defaults(ctx);
      // Handholes are cut on the Jumbo's own run on a box that has the choice of machine.
      const { machines } = d as { readonly machines?: object };
      const inputs = (machines ? { ...d, machines: { ...machines, jumbo: true } } : d) as typeof d;
      const first = (from: unknown) => runQuote(e.id, from, ctx).result.columns[0]!;
      const plain = first(inputs);
      const ticks = extraTicks(e.id, inputs, ctx);
      expect(
        ticks.map((t) => [t.key, t.on, t.needs]),
        e.id,
      ).toEqual(offered.map((t) => [t.key, false, undefined]));
      for (const { key } of ticks) {
        const run = runQuote(e.id, withExtraTick(e.id, inputs, key, true), ctx);
        const isOn = extraTicks(e.id, run.inputs, ctx).filter((t) => t.on);
        expect(
          isOn.map((t) => t.key),
          e.id,
        ).toEqual([key]);
        expect(run.result.columns[0]!.pricePerPc, `${e.id} ${key}`).toBeGreaterThan(
          plain.pricePerPc,
        );
        expect(run.description.lines.join(), `${e.id} ${key}`).toMatch(
          key === "band" ? /Counted and banded/ : /With hand ?holes/,
        );
        expect(first(withExtraTick(e.id, run.inputs, key, false)).pricePerPc, e.id).toBeCloseTo(
          plain.pricePerPc,
          8,
        );
      }
    }
  });

  it("an extra the item has no field for, and board the customer sends, are notes for the floor", () => {
    const rates = boxesRates(undefined);
    const extras = { ...rates.extras, zz: { label: "ZZ corner cut", perPc: 1, setupMin: 0 } };
    const own = makeQuotingContext(
      { settings: {}, rates: { boxes: { ...rates, extras } }, books: [] },
      "2026-12-01",
    );
    for (const type of ["slotted", "pad", "sheeter"] as const) {
      const e = quoteEngine(type);
      const run = runQuote(type, withExtraTick(type, e.defaults(own), "zz", true), own);
      const spec = e.toSpec(run.inputs, run.result.columns[0]!, own);
      expect(spec.floorNotes, type).toContain("ZZ corner cut");
    }
    for (const type of ["slotted", "pad", "partition"] as const) {
      const e = quoteEngine(type);
      const inputs = { ...e.defaults(ctx), material: "board", boardSupplied: true };
      const run = runQuote(type, inputs, ctx);
      const spec = e.toSpec(run.inputs, run.result.columns[0]!, ctx);
      expect(spec.floorNotes?.join("\n"), type).toContain("supplied by the customer");
    }
  });

  it("a step somebody named says so once, without the money typed in it", () => {
    expect(
      typedSteps([
        { machineCode: "ZZ1", words: "Pack 12 to a carton at $0.10 each" },
        { machineCode: "ZZ2", words: "Fold" },
        { machineCode: "ZZ2", words: "Glue" },
        { machineCode: "ZZ3" },
      ]),
    ).toEqual(["ZZ1: Pack 12 to a carton"]);
  });

  it("charge a pad what they charge a box, with the set-up spread over the run", () => {
    const at = (rateExtras: ReadonlyArray<string>) =>
      runQuote("pad", { ...quoteEngine("pad").defaults(ctx), rateExtras }, ctx);
    const [was, now] = [at([]).result.columns[0]!, at(["handholes"]).result.columns[0]!];
    // Placeholder rates: $0.05 a piece, and 10 min at the Jumbo's burdened wage.
    const wage = boxMachineCost(
      boxesRates(undefined).machines.find((m) => m.key === "jumbo")!,
      ctx.settings,
    ).totalWages;
    const added = 0.05 + ((10 / 60) * wage) / was.qty;
    expect(now.costPerPc - was.costPerPc).toBeCloseTo(added, 8);
    expect(now.pricePerPc - was.pricePerPc).toBeCloseTo(added / (1 - was.gpPct / 100), 8);
  });

  it("never change a quote saved before its type had them", () => {
    // Fields those types always stored and never priced.
    for (const type of ["pad", "diecut"] as const) {
      const d = quoteEngine(type).defaults(ctx);
      const stale = { ...d, extras: { handholes: true } };
      expect(runQuote(type, stale, ctx).result.columns).toEqual(
        runQuote(type, d, ctx).result.columns,
      );
    }
    // Hand holes only noted on a Custom quote stay out of its price until ticked again.
    const d = quoteEngine("custom").defaults(ctx);
    const noted = { ...d, handHoles: true };
    expect(runQuote("custom", noted, ctx).result.columns).toEqual(
      runQuote("custom", d, ctx).result.columns,
    );
    expect(extraTicks("custom", noted, ctx)[0]).toMatchObject({ on: true, unpriced: true });
    expect(withExtraTick("custom", noted, "handholes", false)).not.toHaveProperty("handHoles");
  });
});

describe("die cutting a laminated quote", () => {
  const dieCut = (machine: string, die: Record<string, unknown>) => ({
    machine,
    stripDiff: 2,
    die: { cost: 0, number: "", ...die },
  });

  it("prices the cutter and stripping at the margin, and bills the die once", () => {
    for (const type of ["lamination", "custom_lamination"] as const) {
      const inputs = quoteEngine(type).defaults(ctx) as LaminationInputs;
      const plain = runQuote(type, inputs, ctx).result;
      const cut = runQuote(type, { ...inputs, dieCut: dieCut("flatbed", { cost: 400 }) }, ctx);
      const [was, now] = [plain.columns[1]!, cut.result.columns[1]!];
      expect(now.qty).toBe(1000);
      // Placeholder flatbed: $75/hr, 0.5 h set-up, 400/hr at double-wall speed; stripping
      // $0.04 a level. 1,050 made for 1,000 good at 5% spoilage.
      const added = 37.5 / 1000 + (75 / 400) * 1.05 + 0.08 * 1.05;
      expect(now.costPerPc - was.costPerPc, type).toBeCloseTo(added, 8);
      expect(now.pricePerPc - was.pricePerPc, type).toBeCloseTo(added / 0.7, 8);
      expect(now.labourHrs - was.labourHrs, type).toBeCloseTo(0.5 + 1050 / 400, 8);
      expect(cut.result.oneTime.at(-1), type).toMatchObject({ kind: "die", amount: 400 });
      // The breakdown's own totals agree with the price.
      expect(now.values.sell, type).toBeCloseTo(now.pricePerPc, 8);
      expect(priceBreaks(cut.result, {})[1]!.unitCost).toBeCloseTo(now.costPerPc, 3);
    }
  });

  it("cuts as many to a stroke as the die has out; the set-up and stripping stay", () => {
    for (const type of ["lamination", "custom_lamination"] as const) {
      const inputs = quoteEngine(type).defaults(ctx) as LaminationInputs;
      const costOf = (numberOut?: number) =>
        runQuote(
          type,
          {
            ...inputs,
            dieCut: { ...dieCut("flatbed", {}), ...(numberOut ? { numberOut } : {}) },
          },
          ctx,
        ).result.columns[1]!.costPerPc;
      // The $75/hr cutter at 400 strokes/hr, for 1,050 made: 2 out takes half the strokes.
      expect(costOf() - costOf(2), type).toBeCloseTo((75 / 400) * 1.05 * 0.5, 8);
    }
  });

  it("puts the cutting after the laminator on the job, with the die it already has", () => {
    for (const type of ["lamination", "custom_lamination"] as const) {
      const engine = quoteEngine(type);
      const run = runQuote(
        type,
        {
          ...(engine.defaults(ctx) as LaminationInputs),
          gluing: undefined,
          dieCut: dieCut("rotary", { number: "ZZ-9" }),
        },
        ctx,
      );
      expect(run.result.oneTime.filter((c) => c.kind === "die")).toEqual([]);
      const draft = engine.toSpec(run.inputs, run.result.columns[0]!, ctx);
      expect(draft).toMatchObject({ dieCut: true, dieRef: "ZZ-9" });
      const unit = draft.kit?.route ?? draft.route;
      expect(unit.slice(-2).map((r) => r.machineKey)).toEqual(["laminator", "rotary"]);
      expect(draft.kit === undefined || draft.kit.dieCut === true).toBe(true);
    }
  });
});
