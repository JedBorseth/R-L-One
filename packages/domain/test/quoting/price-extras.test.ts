import { describe, expect, it } from "vitest";
import {
  type LaminationInputs,
  makeQuotingContext,
  priceBreaks,
  quoteEngine,
  quoteEngines,
  runQuote,
} from "../../src/quoting/index.ts";

// No books or rates: every engine's placeholder rates, with a typed board price where it needs one.
const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-01");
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
    // A custom quote has its own extras, a kitted one its other costs.
    const types = quoteEngines().filter((e) => e.id !== "custom" && e.id !== "kitting");
    expect(types.length).toBe(10);
    for (const e of types) {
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
      { kind: "outside", label: "ZZ coating" },
      { kind: "bought_in", label: "Bought-in part" },
    ]);
  });
});

describe("die cutting a laminated quote", () => {
  const dieCut = (machine: string, die: Record<string, unknown>) => ({
    machine,
    stripDiff: 2,
    die: { cost: 0, existingId: "", ...die },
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
          dieCut: dieCut("rotary", { cost: 400, existingId: "ZZ-9" }),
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
