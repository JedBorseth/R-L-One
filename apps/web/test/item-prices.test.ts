import { NO_ORDERING, type SpecDetail, type SpecSummary } from "@rl-one/domain";
import { extractText, getDocumentProxy } from "unpdf";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { approvedPricesOf } from "@/components/quotes/approved-prices";
import {
  type PdfRow,
  type QuotePdfInput,
  quotePdfData,
} from "@/components/quotes/pdf/quote-pdf-data";
import { quotePdfFile } from "@/components/quotes/pdf/quote-pdf-file";
import { itemPricesDoc, itemPricesRefusal } from "@/components/specs/pdf/item-prices";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";
import { quoteFixtures } from "../scripts/pdf/quote-fixtures.ts";

/** An item's approved prices as the customer's quotation. Made-up ZZ data. */

vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => registerNodePdfFonts());

type Spec = Pick<SpecDetail, "qtyBreaks" | "usdPrices"> & SpecDetail;

const at = (
  seq: number,
  quantity: number,
  priceEach: number | null,
  beforeIncrease: { priceEach: number; until: string } | null = null,
) => ({
  seq,
  quantity,
  priceEach,
  beforeIncrease,
  totalCostPer1000: 777,
  markupPct: 66.6,
  priceFixed: false,
  minOrderValue: null,
});

const item = (over: object = {}) =>
  ({
    specNo: "ZZI1000",
    versionNo: 2,
    versions: [
      { versionNo: 1, status: "dead" },
      { versionNo: 2, status: "live" },
    ],
    archived: false,
    aiConversion: null,
    customerCode: "ZZCO",
    customerName: "ZZ Boxes",
    currencyCode: "CAD",
    description: "ZZ shipper",
    customerRef: "ZZ-REF 9",
    priceUnitCode: "EAC",
    length16ths: 12 * 16,
    width16ths: 9 * 16,
    depth16ths: 6 * 16 + 8,
    dieCut: false,
    printed: true,
    colours: ["Black"],
    closure: "glue",
    partitionPieces: null,
    boughtIn: false,
    externalNotes: "ZZ plates are yours",
    palletPrice: null,
    palletQty: 0,
    deliveryAddressId: null,
    contactId: null,
    ordering: NO_ORDERING,
    qtyBreaks: [at(1, 500, 2), at(2, 1000, 1.5)],
    usdPrices: null,
    ...over,
  }) as unknown as Spec;

const summary = { specNo: "ZZI1000", versionNo: 2, grade: "ECT 32", fluteCode: "C" } as SpecSummary;
const settings = { defaultValidDays: 30, usdPalletPrice: null };

const input = (spec: Spec, over: Partial<typeof settings> | { usdPalletPrice: number } = {}) => {
  const inUsd = spec.currencyCode === "USD";
  const like = quoteFixtures()[inUsd ? 1 : 0]!.input;
  return {
    ...like,
    items: [
      itemPricesDoc(spec, {
        summary,
        settings: { ...settings, ...over },
        today: "2027-01-02" as never,
      }),
    ],
    showUsd: inUsd,
  } satisfies QuotePdfInput;
};
const printed = (spec: Spec, over = {}) => quotePdfData(input(spec, over))!;
const cells = (rows: ReadonlyArray<PdfRow> | undefined) =>
  rows?.map((r) =>
    r.kind === "break"
      ? [r.quantity, r.price, r.usd, r.total, r.totalUsd].filter((v) => v !== "").join(" ")
      : r.kind === "span"
        ? r.text
        : r.kind === "pallet"
          ? `${r.label} ${r.price} ${r.usd}`.trim()
          : r.kind,
  );

describe("an item's approved prices, printed", () => {
  it("is the quotation, under the item's number, with no cost on it", async () => {
    const data = printed(item());
    expect(data.account).toContainEqual(expect.objectContaining({ value: "ZZI1000.1" }));
    expect(data.items[0]).toMatchObject({
      ourRef: { text: "ZZI1000.1" },
      yourRef: "ZZ-REF 9",
      title: "ZZ shipper",
      lines: ["12 × 9 × 6.5 in ID", "ECT 32 C"],
      customerNotes: "ZZ plates are yours",
      join: "Glued",
      printed: "1 colour: Black",
    });
    expect(cells(data.items[0]?.rows)).toEqual(["500 $2.000 $1,000.00", "1,000 $1.500 $1,500.00"]);
    expect(JSON.stringify(data)).not.toMatch(/777|66\.6/);

    const file = await quotePdfFile(input(item()));
    const pdf = await getDocumentProxy(new Uint8Array(await file!.blob.arrayBuffer()));
    const { text } = await extractText(pdf, { mergePages: true });
    expect(text).toMatch(/quotation/i);
    expect(text).toContain("Item # ZZI1000.1");
    expect(text).toContain("$1.500");
  });

  it("names an increase still to start with its date, and leaves out a break with no price", () => {
    const spec = item({
      qtyBreaks: [
        at(1, 250, 0),
        at(2, 500, 2.2, { priceEach: 2, until: "2027-03-01" }),
        at(3, 1000, 1.5),
      ],
    });
    const rows = cells(printed(spec).items[0]?.rows) ?? [];
    expect(rows).toEqual([
      "500 $2.000 $1,000.00",
      "1,000 $1.500 $1,500.00",
      expect.stringMatching(/^Prices from .+:$/),
      "500 $2.200 $1,100.00",
    ]);
  });

  it("prints every decimal an order is billed at", () => {
    const fine = [at(1, 1000, 0.08755)];
    expect(cells(printed(item({ qtyBreaks: fine })).items[0]?.rows)).toEqual([
      "1,000 $0.08755 $87.55",
    ]);
    const perM = item({ qtyBreaks: [at(1, 1000, 0.085255)], priceUnitCode: "THO" });
    expect(cells(printed(perM).items[0]?.rows)).toEqual(["1,000 $85.255 $85.26"]);
  });

  it("gives a US$ customer the prices their orders take, their price list first", () => {
    const spec = item({
      currencyCode: "USD",
      palletPrice: 20,
      qtyBreaks: [at(1, 500, 2.5, { priceEach: 2, until: "2027-03-01" }), at(2, 1000, 1.5)],
      usdPrices: {
        rate: 1.25,
        breaks: [
          {
            seq: 1,
            priceEach: 1.6,
            from: "break",
            toCome: { priceEach: 2, from: "2027-03-01" },
          },
          { seq: 2, priceEach: 1.111, from: "priceList", toCome: null },
        ],
      },
    });
    const data = printed(spec, { usdPalletPrice: 15 });
    expect(data.columns).toMatchObject({ usd: true, usdTotals: true });
    expect(cells(data.items[0]?.rows)).toEqual([
      "500 $2.000 US$1.600 $1,000.00 US$800.00",
      "1,000 — US$1.111 — US$1,111.00",
      expect.stringMatching(/^Prices from /),
      "500 $2.500 US$2.000 $1,250.00 US$1,000.00",
      "Pallets $20.00 US$15.00",
    ]);
    // A price off their list is not the Canadian one converted.
    const terms = JSON.stringify(data.terms);
    expect(terms).toContain("priced and invoiced at the US$ prices.");
    expect(terms).not.toContain("÷");
  });
});

describe("why an item's prices can't be printed", () => {
  const why = (over: object, customer: { houseAccount: boolean } | null = null) =>
    itemPricesRefusal(item(over), customer);

  it("says what is missing", () => {
    expect(why({})).toBeNull();
    expect(why({ versions: [{ versionNo: 2, status: "pending" }] })).toContain("no approved price");
    expect(why({ qtyBreaks: [at(1, 500, 0)] })).toContain("no price");
    expect(why({ archived: true })).toContain("archived");
    expect(why({ aiConversion: { reviewedAt: null } })).toContain("nobody has checked it");
    expect(why({ currencyCode: "USD" })).toContain("US$ selling divisor");
    expect(why({}, { houseAccount: true })).toContain("no customer");
  });

  it("goes by the version orders use, not the one on screen", () => {
    const versions = [
      { versionNo: 1, status: "live" },
      { versionNo: 2, status: "pending" },
    ];
    expect(why({ versions, qtyBreaks: [] })).toBeNull();
    expect(approvedPricesOf(item({ versions }))).toBeNull();
  });
});

it("gives a rebuild quote today's approved prices, and when they rise", () => {
  const spec = item({
    qtyBreaks: [at(1, 500, 2.2, { priceEach: 2, until: "2027-03-01" }), at(2, 1000, 1.5)],
  });
  expect(approvedPricesOf(spec)).toEqual({
    item: "ZZI1000.1",
    prices: [
      { quantity: 500, unitPrice: 2 },
      { quantity: 1000, unitPrice: 1.5 },
    ],
    risesOn: "2027-03-01",
  });
});
