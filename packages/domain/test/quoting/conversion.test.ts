import { describe, expect, it } from "vitest";
import type { QuoteTypeId } from "../../src/Quote.ts";
import {
  type BaseInputs,
  boxesRates,
  chargedTooling,
  closureOfJoin,
  costingInputsOf,
  makeQuotingContext,
  palletTypeOfSize,
  perPalletOfResult,
  quoteEngine,
  runQuote,
  TYPED_PALLET_TYPES,
} from "../../src/quoting/index.ts";

/** What a won quote's item takes from it (docs/quoting.md, "Won: the item"). Made-up data. */

// No books or rates: none of these depends on a price.
const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-01");
const run = (type: QuoteTypeId, patch: Record<string, unknown> = {}) =>
  runQuote(type, { ...quoteEngine(type).defaults(ctx), ...patch }, ctx);
const draftOf = (type: QuoteTypeId, patch: Record<string, unknown> = {}) => {
  const r = run(type, patch);
  return quoteEngine(type).toSpec(r.inputs, r.result.columns[0]!, ctx);
};

describe("palletTypeOfSize", () => {
  const types = [
    { code: "STD", description: "40 x 48 standard" },
    { code: "HT", description: "48 × 40 heat treated" },
    { code: "SM", description: 'Small, 36" x 36"' },
    { code: "ODD", description: "Customer's own" },
  ];
  it("finds the type with the same sides, either way round", () => {
    expect(palletTypeOfSize("48 × 40", types)).toBe("STD");
    expect(palletTypeOfSize("36x36 in", types)).toBe("SM");
  });
  it("prefers the type that says the same about the pallet", () => {
    expect(palletTypeOfSize("40 x 48 heat treated", types)).toBe("HT");
  });
  it("picks none for a size no type has, or no size", () => {
    expect(palletTypeOfSize("42 × 42", types)).toBeNull();
    expect(palletTypeOfSize("", types)).toBeNull();
  });
});

describe("closureOfJoin", () => {
  it("reads the closures an item can hold, and nothing else", () => {
    const read = (text: string) => [text, closureOfJoin(text)];
    expect(
      [
        "Glued",
        "Unglued",
        "Stitched",
        "Glued and stitched",
        "Hot melt",
        "Taped",
        "",
        "ZZ clip",
      ].map(read),
    ).toEqual([
      ["Glued", "glue"],
      ["Unglued", "none"],
      ["Stitched", "stitch"],
      ["Glued and stitched", "stitch_and_glue"],
      ["Hot melt", "hot_glue"],
      ["Taped", "tape"],
      ["", null],
      ["ZZ clip", null],
    ]);
  });
});

describe("chargedTooling", () => {
  const charged = (type: QuoteTypeId, patch: Record<string, unknown>) => {
    const r = run(type, patch);
    return chargedTooling(type, r.inputs, r.result.oneTime);
  };
  it("is what the quote prices or leaves to be confirmed", () => {
    expect(charged("slotted", {})).toEqual({ die: false, plates: false });
    expect(
      charged("slotted", { oneTimeCharges: [{ label: "Printing plates", amount: 90 }] }),
    ).toEqual({ die: false, plates: true });
    expect(charged("diecut", { die: { cost: 0, existingId: "", toConfirm: true } })).toMatchObject({
      die: true,
    });
  });
  it("counts a custom quote's die however it is billed", () => {
    for (const billing of ["separate", "amortize", "absorb"]) {
      expect(
        charged("custom", { tooling: [{ desc: "Cutting die", cost: 300, billing }] }),
        billing,
      ).toEqual({ die: true, plates: false });
    }
  });
});

describe("pieces per pallet", () => {
  it("goes on the item of every type that lays out no pallet, and changes no price", () => {
    for (const type of TYPED_PALLET_TYPES as ReadonlySet<QuoteTypeId>) {
      expect(draftOf(type, { piecesPerPallet: 640 }).palletQty, type).toBe(640);
      expect(
        run(type, { piecesPerPallet: 640 }).result.columns.map((c) => c.pricePerPc),
        type,
      ).toEqual(run(type).result.columns.map((c) => c.pricePerPc));
    }
  });
});

describe("chipboard with no price", () => {
  it("leaves the quote unpriced, whichever way the partition is laid out", () => {
    const unpriced = (chipPrices: ReadonlyArray<number>) =>
      run("partition", { material: "chip", chipPrices }).result.columns.some(
        (c) => c.unpriced !== undefined,
      );
    expect(unpriced([0, 0, 0, 0, 0])).toBe(true);
    expect(unpriced([100, 90, 80, 70, 60])).toBe(false);
  });
});

describe("pallets on the types that lay none out", () => {
  it("counts the pallets of every quantity, for a price per pallet", () => {
    for (const type of TYPED_PALLET_TYPES as ReadonlySet<QuoteTypeId>) {
      const { result } = run(type, {
        piecesPerPallet: 300,
        columns: { mode: "qty", values: [600, 601] },
      });
      expect(perPalletOfResult(JSON.parse(JSON.stringify(result))), type).toBe(300);
      expect(
        result.columns.map((c) => c.values.pallets),
        type,
      ).toEqual([2, 3]);
    }
    expect(perPalletOfResult(run("custom").result)).toBeNull();
  });
});

describe("what a quote says about the box", () => {
  const inks = [
    { name: "Black", kind: "stock" },
    { name: "ZZ red", kind: "custom" },
  ];
  it("print recorded on a partition or sheet is on the customer's copy and the item, not the price", () => {
    for (const type of ["partition", "sheeter"] as const) {
      const r = run(type, { jobPrint: { inks } });
      expect(r.description, type).toMatchObject({ colours: 2, inks });
      expect(draftOf(type, { jobPrint: { inks } }), type).toMatchObject({
        printed: true,
        colours: 2,
        inks,
      });
      expect(r.result.columns, type).toEqual(run(type).result.columns);
    }
  });

  it("a printed Custom laminated quote's outside layer carries the print; the others are plain", () => {
    const d = quoteEngine("custom_lamination").defaults(ctx) as unknown as {
      layers: ReadonlyArray<Record<string, unknown>>;
    };
    const print = { colours: 2, coverage: 10, tightRegister: false, plates: 0, inks };
    const layers = d.layers.map((l, i) =>
      i === 0 ? { ...l, machine: "jumboprint", print: { ...(l.print as object), ...print } } : l,
    );
    const pieces = draftOf("custom_lamination", { layers }).kit!.pieces;
    expect(pieces[0]!.print).toMatchObject({ colours: 2, inks });
    expect(pieces.slice(1).map((p) => p.print)).toEqual(pieces.slice(1).map(() => undefined));
  });

  it("extras on a Custom or Kitted quote go to the job, as on the other types", () => {
    expect(
      draftOf("custom", { extras: [{ desc: "ZZ tape", cost: 1, per: "unit" }] }).outsideWork,
    ).toEqual([{ kind: "extra", label: "ZZ tape" }]);
    expect(
      draftOf("kitting", { costs: [{ id: "x1", desc: "ZZ bag", amount: 1, per: "kit" }] })
        .outsideWork,
    ).toEqual([{ kind: "extra", label: "ZZ bag" }]);
    expect(draftOf("custom").outsideWork).toBeUndefined();
  });

  it("a custom quote's print and existing die are on the customer's copy and the item", () => {
    const patch = {
      print: {
        inks: [
          { name: "Black", kind: "stock" },
          { name: "", kind: "stock" },
        ],
      },
      dieRef: " ZZDIE1 ",
    };
    expect(run("custom", patch).description).toMatchObject({ colours: 2 });
    expect(draftOf("custom", patch)).toMatchObject({
      printed: true,
      colours: 2,
      dieCut: true,
      dieRef: "ZZDIE1",
    });
    // One saved before either could be typed reads the same as ever.
    expect(run("custom").description.colours).toBe(0);
    expect(draftOf("custom")).toMatchObject({ printed: false, colours: 0 });
  });

  it("hand holes go on the item, cut right out", () => {
    expect(draftOf("slotted").handHoles).toBeUndefined();
    const { extras } = run("slotted").inputs as unknown as { extras: object };
    expect(draftOf("slotted", { extras: { ...extras, handholes: true } }).handHoles).toBe(
      "full_cut",
    );
    for (const type of ["lamination", "custom"] as const) {
      expect(draftOf(type).handHoles, type).toBeUndefined();
      expect(draftOf(type, { handHoles: true }).handHoles, type).toBe("full_cut");
    }
    expect(draftOf("specialty", { extras: { handholes: true } }).handHoles).toBe("full_cut");
  });

  it("hand holes in a laminated box are cut in both pieces, at the Boxes rates", () => {
    const pieces = { machine: "jumbo" };
    const d = quoteEngine("lamination").defaults(ctx) as unknown as {
      outer: object;
      inner: object;
    };
    const on = { outer: { ...d.outer, ...pieces }, inner: { ...d.inner, ...pieces } };
    const cost = (patch: Record<string, unknown>) =>
      run("lamination", patch).result.columns[0]!.costPerPc;
    const { handholes } = boxesRates(undefined).extras;
    expect(cost({ ...on, handHoles: true }) - cost(on)).toBeGreaterThan(2 * handholes!.perPc);
  });
});

describe("costingInputsOf", () => {
  it("prices the item's own quantities, each at the margin its break had", () => {
    const inputs = {
      columns: { mode: "sqft", values: [1, 2] },
      gpByCol: { a: 30, b: 25 },
    } as unknown as BaseInputs;
    expect(
      costingInputsOf(inputs, [
        { quantity: 700, columnKey: "b" },
        { quantity: 900, columnKey: "c" },
      ]),
    ).toEqual({ columns: { mode: "qty", values: [700, 900] }, gpByCol: { q700: 25 } });
  });
});
