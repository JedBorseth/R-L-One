import { NO_ORDERING, type Quote, QuoteBreak, QuoteCopy, QuoteSet } from "@rl-one/domain";
import { makeQuotingContext, quoteEngine, runQuote } from "@rl-one/domain/quoting";
import { describe, expect, it } from "vitest";
import { formatBreakTotalIn } from "../src/components/quotes/break-total.ts";
import { describeQuote } from "../src/components/quotes/pdf/describe-quote.ts";
import {
  groupedBySet,
  type PdfDocItem,
  termsOf,
} from "../src/components/quotes/pdf/quote-pdf-data.ts";
import { type QuoteTextInput, quotesText, quoteText } from "../src/components/quotes/quote-text.ts";

const copy = {
  ourRef: "",
  yourRef: "",
  join: "",
  printed: "",
  priceUnit: "each",
  shipToAddressId: null,
  hiddenQuantities: [],
  showDelivered: false,
  prices: "both",
  note: "",
  attention: "",
  specialInstructions: "",
  palletPrice: null,
  palletSize: "",
  approvedBy: "",
};

const text = (
  quote: Partial<Quote>,
  copyPatch: object = {},
  rest: Partial<Omit<QuoteTextInput, "item">> & Partial<QuoteTextInput["item"]> = {},
) => {
  const { oneTime = [], perPallet = null, otherPrice = null, freight, ...input } = rest;
  return quoteText({
    item: {
      description: null,
      oneTime,
      perPallet,
      otherPrice,
      freight,
      quote: {
        quoteType: "slotted",
        quoteNo: 1,
        reference: "ZZA1001",
        customerName: "ZZ Boxes",
        title: "ZZ shipper",
        description: "SW RSC 12 × 9 × 6",
        validUntil: "2027-01-29",
        customerNotes: "",
        fxUSDCAD: 1.4,
        usdSell: 1.25,
        status: "draft",
        ordering: NO_ORDERING,
        set: null,
        breaks: [
          { seq: 1, quantity: 500, unitPrice: 1.25, total: 625, deliveredUnitPrice: 1.5 },
          { seq: 2, quantity: 1000, unitPrice: 1, total: 1000, deliveredUnitPrice: null },
        ],
        ...quote,
        copy: new QuoteCopy({ ...copy, ...copyPatch } as ConstructorParameters<
          typeof QuoteCopy
        >[0]),
      } as unknown as QuoteTextInput["item"]["quote"],
    },
    settings: {
      terms: "",
      closing: "",
      printValidUntil: true,
      printApprovalLine: false,
      usdSell: 1.25,
      fxUSDCAD: 1.4,
    },
    accountInUsd: false,
    showUsd: false,
    ...input,
  }).split("\n");
};

describe("the quote as text to email", () => {
  it("says what is charged once, a price still to be confirmed included", () => {
    const lines = text(
      { customerNotes: "ZZ glued" },
      { hiddenQuantities: [1000] },
      {
        oneTime: [
          { key: "die", label: "Cutting die", kind: "die", amount: 450 },
          { key: "plates", label: "Print plates", kind: "plates", amount: 0, toConfirm: true },
        ],
      },
    );
    expect(lines).toEqual([
      "Quote ZZA1001 for ZZ Boxes",
      "ZZ shipper",
      "SW RSC 12 × 9 × 6",
      "",
      "500 boxes: $1.250 each ($625.00 total)",
      "",
      "One-time charges, not in the prices above:",
      "Cutting die: $450.00",
      "Print plates: to be confirmed",
      "",
      expect.stringMatching(/^Prices in CAD, valid until /),
      "",
      "ZZ glued",
    ]);
  });

  it("says the freight beside the prices, for the quantities the copy prints", () => {
    const freight = [
      { quantity: 500, each: 0.5, total: 250 },
      { quantity: 1000, each: 0.25, total: 250 },
    ];
    const said = (copyPatch: object) => text({}, copyPatch, { freight }).join("\n");
    expect(said({})).toMatch(/Freight.*\$250\.00 at 500 and 1,000/);
    expect(said({ hiddenQuantities: [1000] })).toMatch(/Freight.*\$250\.00 at 500(?! and)/);
    expect(text({}).join("\n")).not.toMatch(/Freight/);
  });

  it("prices per M, delivered and by the pallet as the customer's copy does", () => {
    const lines = text(
      {},
      { priceUnit: "per_m", showDelivered: true, palletPrice: 12, palletSize: "40 × 48" },
      { perPallet: 400 },
    );
    expect(lines).toContain(
      "500 boxes: $1,250.00 per M ($1,500.00 per M delivered, $625.00 total)",
    );
    expect(lines).toContain("1,000 boxes: $1,000.00 per M ($1,000.00 total)");
    expect(lines).toContain("40 × 48 pallets are extra: $12.00 per pallet.");
    expect(lines).toContain("500: 2 pallets, $24.00");
    expect(text({}, { palletPrice: 0 })).toContain("Pallets included.");
  });

  it("keeps a quote's two prices apart, and says a die on file is not charged", () => {
    const lines = text(
      {},
      { priceUnit: "per_set" },
      {
        otherPrice: {
          ownLabel: "Assembled",
          label: "Shipped unassembled",
          addByQty: { "500": -0.25, "1000": -0.25 },
        },
        oneTime: [
          { key: "die", label: "Cutting die", kind: "die", amount: 450, status: "on_file" },
        ],
      },
    );
    expect(lines.slice(4, 11)).toEqual([
      "Assembled:",
      "500 sets: $1.250 per set ($625.00 total)",
      "1,000 sets: $1.000 per set ($1,000.00 total)",
      "Shipped unassembled:",
      "500 sets: $1.000 per set ($500.00 total)",
      "1,000 sets: $0.750 per set ($750.00 total)",
      "",
    ]);
    expect(lines.join("\n")).toMatch(/Cutting die.*: no charge/);
  });

  it("gives an account in US dollars its US$ prices", () => {
    const lines = text(
      {},
      {},
      {
        showUsd: true,
        accountInUsd: true,
        oneTime: [{ key: "die", label: "Cutting die", kind: "die", amount: 450 }],
      },
    );
    expect(lines).toContain(
      "500 boxes: $1.250 each (US$1.000 each, $625.00 total, US$500.00 total)",
    );
    expect(lines).toContain("Cutting die: $450.00 (US$360.00)");
    expect(lines.join("\n")).toMatch(
      /Prices in CAD and US\$, valid until .*\nOrders on your account are priced and invoiced at the US/,
    );
  });

  it("totals a US dollar price as printed, as the order does", () => {
    const at = {
      breaks: [
        { seq: 1, quantity: 2795, unitPrice: 1.222, total: 3415.49, deliveredUnitPrice: null },
      ] as unknown as Quote["breaks"],
      usdSell: 1.32,
    };
    const usd = { showUsd: true, perPallet: 1000 };
    const billed = text(at, { palletPrice: 12 }, { ...usd, accountInUsd: true });
    // 2,795 × US$0.926, not C$3,415.49 ÷ 1.32 (US$2,587.49); 3 × US$9.09.
    expect(billed).toContain(
      "2,795 boxes: $1.222 each (US$0.926 each, $3,415.49 total, US$2,588.17 total)",
    );
    expect(billed).toContain("2,795: 3 pallets, $36.00 CAD (US$27.27)");
    // For reference only: billed in Canadian dollars, so the total is too.
    const beside = text(at, { palletPrice: 12 }, usd);
    expect(beside).toContain("2,795 boxes: $1.222 each (US$0.926 each, $3,415.49 total)");
    expect(
      formatBreakTotalIn(
        { quantity: 2795, unitPrice: 1.222, total: 3415.49 },
        { currencyCode: "USD", exchangeRate: 1.32 },
      ),
    ).toBe("$3,415.49 ($2,588.17 USD)");
  });

  it("totals a US dollar minimum from the amount, not from its price each", () => {
    const lines = text(
      {
        breaks: [500, 160_000, 1_600_000].map((quantity, i) => ({
          seq: i + 1,
          quantity,
          unitPrice: [0.3, 0.0009, 0.0001][i],
          total: 150,
          deliveredUnitPrice: null,
          atMinimum: true,
        })) as unknown as Quote["breaks"],
        usdSell: 1.32,
      },
      {},
      { showUsd: true, accountInUsd: true },
    );
    const totals = lines.filter((l) => l.includes(" boxes: "));
    expect(totals).toHaveLength(3);
    for (const line of totals) expect(line).toContain("$150.00 total, US$113.64 total)");
  });
});

describe("a multi-part quote", () => {
  const settings = {
    terms: "ZZ terms",
    closing: "ZZ closing",
    printValidUntil: true,
    printApprovalLine: false,
    usdSell: 1.25,
    fxUSDCAD: 1.4,
  };
  const items = (
    priceBy: "part" | "set",
    lid: { includedIn: number | null; quantities: [number, number]; status?: "draft" | "lost" },
  ): ReadonlyArray<PdfDocItem> => {
    const priced = (quantities: ReadonlyArray<number>, unitPrice: number) =>
      quantities.map((quantity) => ({ quantity, unitPrice }));
    const part = (seq: number, quoteNo: number, prices: ReturnType<typeof priced>) => ({
      seq,
      quoteNo,
      reference: `ZZA${quoteNo}`,
      quoteType: "slotted",
      title: "",
      description: "",
      status: "draft" as const,
      prices,
      perSet: 1,
      includedIn: null,
      specNo: null,
    });
    const set = new QuoteSet({
      id: 4,
      name: "ZZ kit",
      priceBy,
      parts: [
        part(1, 1, priced([500, 1000], 1)),
        {
          ...part(2, 2, priced(lid.quantities, 0.25)),
          perSet: 2,
          includedIn: lid.includedIn,
          status: lid.status ?? "draft",
        },
      ],
    });
    return set.parts.map((p) => ({
      description: null,
      oneTime: [],
      perPallet: null,
      quote: {
        quoteType: "slotted",
        quoteNo: p.quoteNo,
        reference: p.reference,
        customerName: "ZZ Boxes",
        title: p.seq === 1 ? "ZZ tray" : "ZZ lid",
        description: "",
        validUntil: "2027-01-29",
        customerNotes: "",
        fxUSDCAD: 1.4,
        usdSell: 1.25,
        status: p.status,
        ordering: { minQty: p.seq === 1 ? 500 : null, reorderFrequency: "", leadTimeDays: null },
        set,
        breaks: p.prices.map(
          (b, i) =>
            new QuoteBreak({
              ...b,
              seq: i + 1,
              unitCost: null,
              calcUnitPrice: b.unitPrice,
              priceOverride: false,
              total: b.quantity * (b.unitPrice ?? 0),
              marginPct: null,
              labourHours: 0,
              deliveredUnitPrice: null,
            }),
        ),
        copy: new QuoteCopy({ ...copy } as ConstructorParameters<typeof QuoteCopy>[0]),
      } as unknown as PdfDocItem["quote"],
    }));
  };
  const say = (list: ReadonlyArray<PdfDocItem>) =>
    quotesText({ items: list, settings, accountInUsd: false, showUsd: false }).split("\n");

  it("raises a part's price by the parts included in it, and prices those nowhere else", () => {
    const lines = say(items("part", { includedIn: 1, quantities: [1000, 2000] }));
    expect(lines[0]).toBe("Quote ZZA1, ZZA2 for ZZ Boxes");
    // Two lids at $0.25 go with each $1 tray.
    expect(lines).toContain("500 boxes: $1.500 each ($750.00 total)");
    expect(lines).toContain("Minimum order 500.");
    expect(lines).toContain("Included in part A.");
    expect(lines.filter((l) => l.includes("$0.250"))).toEqual([]);
  });

  it("prices a set only at the numbers every part has a price for", () => {
    const lines = say(items("set", { includedIn: null, quantities: [1000, 5000] }));
    expect(lines.filter((l) => l.includes("$"))).toEqual([
      "500 sets: $1.500 a set ($750.00 total)",
    ]);
    expect(lines).toContain("ZZ kit (1 × A, 2 × B):");
  });

  it("prints its parts on one copy, and a lost part and the one left on their own", () => {
    const [tray, lid] = items("part", { includedIn: 1, quantities: [1000, 2000] });
    expect(groupedBySet([lid!, tray!]).map((g) => g.map((i) => i.quote.quoteNo))).toEqual([[1, 2]]);
    const apart = items("part", { includedIn: 1, quantities: [1000, 2000], status: "lost" });
    expect(groupedBySet(apart).map((g) => g.map((i) => i.quote.quoteNo))).toEqual([[1], [2]]);
  });
});

describe("a partition priced both ways", () => {
  const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-30");
  const inputs = {
    ...quoteEngine("partition").defaults(ctx),
    columns: { mode: "qty", values: [2000] },
    material: "chip",
    assembly: true,
    bothWays: true,
  };
  const { result } = runQuote("partition", inputs, ctx);
  const own = Math.round(result.columns[0]!.pricePerPc * 1000) / 1000;
  const described = (prices: "both" | "own") =>
    describeQuote(
      {
        quoteType: "partition",
        inputs,
        results: result,
        fxUSDCAD: null,
        usdSell: null,
        copy: new QuoteCopy({ ...copy, prices } as ConstructorParameters<typeof QuoteCopy>[0]),
        breaks: [
          new QuoteBreak({
            seq: 1,
            quantity: 2000,
            unitCost: null,
            calcUnitPrice: null,
            unitPrice: own,
            priceOverride: false,
            total: own * 2000,
            marginPct: null,
            labourHours: 0,
            deliveredUnitPrice: null,
          }),
        ],
      } as unknown as Quote,
      ctx,
    );

  it("prints both prices, or its own only", () => {
    expect(described("both").otherPrice?.label).toBe("Shipped unassembled");
    const assembled = described("own");
    expect(assembled.otherPrice).toBeNull();
    expect(assembled.quote.breaks[0]?.unitPrice).toBe(own);
    expect(assembled.description?.lines).toContain("Assembled");
  });
});

describe("the terms a copy prints", () => {
  const setup = { terms: "ZZ now", closing: "ZZ thanks", printValidUntil: true };
  const sentTerms = {
    ...setup,
    terms: "ZZ then",
    version: 1,
    versionDate: "2026-12-01",
    changed: false,
  } as never;

  it("are the ones a quote was sent with, whatever Setup says since", () => {
    expect(termsOf({ status: "sent", ownTerms: null, sentTerms }, setup).terms).toBe("ZZ then");
    // Sent before they were kept.
    expect(termsOf({ status: "sent", ownTerms: null, sentTerms: null }, setup).terms).toBe(
      "ZZ now",
    );
    expect(termsOf({ status: "draft", ownTerms: "ZZ own", sentTerms: null }, setup).terms).toBe(
      "ZZ own",
    );
  });
});
