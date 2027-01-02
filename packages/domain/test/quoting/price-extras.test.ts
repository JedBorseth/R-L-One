import { describe, expect, it } from "vitest";
import {
  boxesRates,
  boxMachineCost,
  extraTicks,
  outsideProcessOf,
  priceBreaks,
  quoteEngine,
  quoteEngines,
  runQuote,
  typedSteps,
  withExtraTick,
} from "../../src/quoting/index.ts";
import {
  contextWith,
  LAMINATED,
  priceBook,
  priceGrade,
  QUOTE_TYPES,
  qty,
  quotesOn,
} from "./support.ts";

// No books or rates: every engine's placeholder rates, with a typed board price where it needs one.
const ctx = contextWith();
/** Without Custom's minimum order charge, which is on the price with the extras in it. */
const noMinimum = contextWith({ rates: { custom: { minOrderCharge: 0 } } });
const { run, first, draft } = quotesOn(ctx);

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
  it.each(QUOTE_TYPES)(
    "add their cost to the break, marked up at its gross profit or passed on at cost: %s",
    (type) => {
      const { run } = quotesOn(noMinimum);
      const plain = run(type).result.columns;
      run(type, { priceExtras: [coating, handles] }).result.columns.forEach((c, i) => {
        const was = plain[i]!;
        expect(c.costPerPc).toBeCloseTo(was.costPerPc + 0.2 + 50 / c.qty, 8);
        expect(c.pricePerPc).toBeCloseTo(
          was.pricePerPc + 0.2 / (1 - was.gpPct / 100) + 50 / c.qty,
          8,
        );
        expect(c.total).toBeCloseTo(c.pricePerPc * c.qty, 6);
      });
    },
  );

  it("keep the near-break and sheet suggestions at the price the quote would then have", () => {
    const book = contextWith({
      settings: { nearBreakPct: 50 },
      books: [
        priceBook({
          tiers: [
            { key: "a", label: "small", minMsf: 0 },
            { key: "b", label: "large", minMsf: 10 },
          ],
          grades: [priceGrade([120, 80], { flutes: ["B", "C", "E"], top: "35" })],
        }),
      ],
    });
    const at = (pieces: number) =>
      quotesOn(book).run("pad", {
        columns: qty(pieces),
        L: 24,
        W: 24,
        priceExtras: [coating, handles],
      }).result;
    const asked = at(2000);
    const tip = asked.nearBreaks[0];
    expect(tip).toBeDefined();
    const there = at(tip!.qty).columns[0]!;
    expect(tip!.pricePerPc).toBeCloseTo(there.pricePerPc, 8);
    const [then, now] = tip!.note.match(/\$[\d,]+\.\d{3}/g) ?? [];
    expect(Number(then?.slice(1))).toBeCloseTo(there.pricePerPc, 2);
    expect(Number(now?.slice(1))).toBeCloseTo(asked.columns[0]!.pricePerPc, 2);
  });

  it("with no cost typed yet are said to be left out of the price", () => {
    const tape = { ...coating, kind: "bought_in", label: "ZZ tape", cost: 0 };
    const warned = (priceExtras: ReadonlyArray<unknown>) =>
      run("pad", { priceExtras }).result.warnings.join();
    expect(warned([tape])).toContain("ZZ tape: no cost is entered");
    expect(warned([coating, tape])).toContain("ZZ tape: no cost is entered");
    expect(warned([{ ...tape, cost: 0.05 }])).not.toContain("no cost is entered");
  });

  it("reach the customer's copy only when ticked, and name a Custom quote for a part we resell", () => {
    const lines = (extra: object) => run("slotted", { priceExtras: [extra] }).description.lines;
    expect(lines(coating).join()).not.toContain("ZZ coating");
    expect(lines({ ...coating, printed: true })).toContain("Includes: ZZ coating");

    const tape = { ...handles, label: "ZZ tape", printed: true };
    const resold = run("custom", { style: "Custom", board: [], priceExtras: [tape] }).description;
    expect(resold.title).toBe("ZZ tape");
    expect(resold.lines.join()).not.toMatch(/Custom|Includes/);
  });

  it("leave a quote with none exactly as it was saved, and go to the job when there are some", () => {
    for (const e of quoteEngines()) {
      expect(JSON.stringify(e.normalize(e.defaults(ctx), ctx)), e.id).not.toMatch(
        /priceExtras|dieCut"/,
      );
    }
    expect(draft("slotted", { priceExtras: [coating, handles] }).outsideWork).toEqual([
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
  const offered = ["handholes", "band"];

  it.each(QUOTE_TYPES)("are the same: priced, put on the copy, and taken off again: %s", (type) => {
    const ctx = noMinimum;
    const d = quoteEngine(type).defaults(ctx);
    // Handholes are cut on the Jumbo's own run on a box that has the choice of machine.
    const { machines } = d as { readonly machines?: object };
    const inputs = (machines ? { ...d, machines: { ...machines, jumbo: true } } : d) as typeof d;
    const price = (from: unknown) => runQuote(type, from, ctx).result.columns[0]!.pricePerPc;
    const plain = price(inputs);
    expect(extraTicks(type, inputs, ctx).map((t) => [t.key, t.on, t.needs])).toEqual(
      offered.map((key) => [key, false, undefined]),
    );
    for (const key of offered) {
      const run = runQuote(type, withExtraTick(type, inputs, key, true), ctx);
      const isOn = extraTicks(type, run.inputs, ctx).filter((t) => t.on);
      expect(isOn.map((t) => t.key)).toEqual([key]);
      expect(run.result.columns[0]!.pricePerPc, key).toBeGreaterThan(plain);
      expect(run.description.lines.join(), key).toMatch(
        key === "band" ? /Counted and banded/ : /With hand ?holes/,
      );
      expect(price(withExtraTick(type, run.inputs, key, false)), key).toBeCloseTo(plain, 8);
    }
  });

  it("an extra the item has no field for, and board the customer sends, are notes for the floor", () => {
    const rates = boxesRates(undefined);
    const extras = { ...rates.extras, zz: { label: "ZZ corner cut", perPc: 1, setupMin: 0 } };
    const own = contextWith({ rates: { boxes: { ...rates, extras } } });
    for (const type of ["slotted", "pad", "sheeter"] as const) {
      const ticked = withExtraTick(type, quoteEngine(type).defaults(own), "zz", true);
      expect(quotesOn(own).draft(type, ticked).floorNotes, type).toContain("ZZ corner cut");
    }
    for (const type of ["slotted", "pad", "partition"] as const) {
      const { floorNotes } = draft(type, { material: "board", boardSupplied: true });
      expect(floorNotes?.join("\n"), type).toContain("supplied by the customer");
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
    const [was, now] = [[], ["handholes"]].map((rateExtras) => first("pad", { rateExtras }));
    // Placeholder rates: $0.05 a piece, and 10 min at the Jumbo's burdened wage.
    const wage = boxMachineCost(
      boxesRates(undefined).machines.find((m) => m.key === "jumbo")!,
      ctx.settings,
    ).totalWages;
    const added = 0.05 + ((10 / 60) * wage) / was!.qty;
    expect(now!.costPerPc - was!.costPerPc).toBeCloseTo(added, 8);
    expect(now!.pricePerPc - was!.pricePerPc).toBeCloseTo(added / (1 - was!.gpPct / 100), 8);
  });

  it("never change a quote saved before its type had them", () => {
    // Fields those types always stored and never priced.
    for (const type of ["pad", "diecut"] as const) {
      const stale = run(type, { extras: { handholes: true } });
      expect(stale.result.columns).toEqual(run(type).result.columns);
    }
    // Hand holes only noted on a Custom quote stay out of its price until ticked again.
    const d = quoteEngine("custom").defaults(ctx);
    const noted = { ...d, handHoles: true };
    expect(run("custom", noted).result.columns).toEqual(run("custom").result.columns);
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

  it.each(LAMINATED)(
    "prices the cutter and stripping at the margin, and bills the die once: %s",
    (type) => {
      const plain = run(type).result;
      const cut = run(type, { dieCut: dieCut("flatbed", { cost: 400 }) });
      const [was, now] = [plain.columns[1]!, cut.result.columns[1]!];
      expect(now.qty).toBe(1000);
      // Placeholder flatbed: $75/hr, 0.5 h set-up, 400/hr at double-wall speed; stripping
      // $0.04 a level. 1,050 made for 1,000 good at 5% spoilage.
      const added = 37.5 / 1000 + (75 / 400) * 1.05 + 0.08 * 1.05;
      expect(now.costPerPc - was.costPerPc).toBeCloseTo(added, 8);
      expect(now.pricePerPc - was.pricePerPc).toBeCloseTo(added / 0.7, 8);
      expect(now.labourHrs - was.labourHrs).toBeCloseTo(0.5 + 1050 / 400, 8);
      expect(cut.result.oneTime.at(-1)).toMatchObject({ kind: "die", amount: 400 });
      // The breakdown's own totals agree with the price.
      expect(now.values.sell).toBeCloseTo(now.pricePerPc, 8);
      expect(priceBreaks(cut.result, {})[1]!.unitCost).toBeCloseTo(now.costPerPc, 3);
    },
  );

  it.each(LAMINATED)(
    "cuts as many to a stroke as the die has out; the set-up and stripping stay: %s",
    (type) => {
      const costOf = (out: object = {}) =>
        run(type, { dieCut: { ...dieCut("flatbed", {}), ...out } }).result.columns[1]!.costPerPc;
      // The $75/hr cutter at 400 strokes/hr, for 1,050 made: 2 out takes half the strokes.
      expect(costOf() - costOf({ numberOut: 2 })).toBeCloseTo((75 / 400) * 1.05 * 0.5, 8);
    },
  );

  it.each(LAMINATED)(
    "puts the cutting after the laminator on the job, with the die it already has: %s",
    (type) => {
      const cut = { gluing: undefined, dieCut: dieCut("rotary", { number: "ZZ-9" }) };
      expect(run(type, cut).result.oneTime.filter((c) => c.kind === "die")).toEqual([]);
      const won = draft(type, cut);
      expect(won).toMatchObject({ dieCut: true, dieRef: "ZZ-9" });
      const unit = won.kit?.route ?? won.route;
      expect(unit.slice(-2).map((r) => r.machineKey)).toEqual(["laminator", "rotary"]);
      expect(won.kit === undefined || won.kit.dieCut === true).toBe(true);
    },
  );
});
