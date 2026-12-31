/**
 * Made-up ZZ price increase letters for looking at the letters PDF (render-increase-letters.tsx):
 * ZZ customers, invented parts and prices. Never real data: the repository is public.
 */
import { PriceIncreaseLetter } from "@rl-one/domain";
import * as Schema from "effect/Schema";

const decode = Schema.decodeUnknownSync(PriceIncreaseLetter);

const base = {
  increaseId: 9001,
  increaseName: "ZZ spring increase 2027",
  status: "applied",
  effectiveDate: "2027-02-01",
  pct: 6.5,
} as const;

const address = (
  name: string,
  lines: ReadonlyArray<string>,
  city: string,
  region: string,
  postcode: string,
  country = "CA",
  phone = "",
) => ({ name, lines, city, region, postcode, country, phone });

type Item = {
  partNo: string;
  description: string;
  customerRef?: string;
  basis: "band" | "break";
  quantity: number;
  oldPrice: number;
  newPrice: number;
  priceUnitCode: "EAC" | "THO" | "LOT";
};

const item = (i: Item) => ({ specNo: null, customerRef: "", ...i });
const up = (old: number, pct: number = base.pct) =>
  Math.round(old * (1 + pct / 100) * 10_000) / 10_000;

/** A short letter: four prices, CAD. */
const shortLetter = decode({
  ...base,
  customerCode: "ZZACME",
  customerName: "ZZ Acme Produce Ltd.",
  address: address(
    "ZZ Acme Produce Ltd.",
    ["1200 Example Road", "Unit 4"],
    "Abbotsford",
    "BC",
    "V2T 0Z0",
    "CA",
    "604-555-0100",
  ),
  currencyCode: "CAD",
  items: [
    item({
      partNo: "900101.001",
      description: "RSC 12 x 10 x 8 32ECT C kraft",
      basis: "break",
      quantity: 500,
      oldPrice: 1.142,
      newPrice: up(1.142),
      priceUnitCode: "EAC",
    }),
    item({
      partNo: "900101.001",
      description: "RSC 12 x 10 x 8 32ECT C kraft",
      basis: "break",
      quantity: 1000,
      oldPrice: 0.986,
      newPrice: up(0.986),
      priceUnitCode: "EAC",
    }),
    item({
      partNo: "900101.001",
      description: "RSC 12 x 10 x 8 32ECT C kraft",
      basis: "band",
      quantity: 0,
      oldPrice: 1.05,
      newPrice: up(1.05),
      priceUnitCode: "EAC",
    }),
    item({
      partNo: "900144.002",
      description: "Die cut tray 18 x 12 x 4 B white, 1 colour",
      customerRef: "TRAY-18",
      basis: "break",
      quantity: 2500,
      oldPrice: 0.6125,
      newPrice: up(0.6125),
      priceUnitCode: "THO",
    }),
  ],
});

const DESCRIPTIONS = [
  "RSC 16 x 12 x 10 44ECT C kraft",
  "HSC 24 x 16 x 12 48ECT BC kraft, 2 colour",
  "Die cut mailer 9 x 6 x 3 E white",
  "Pad 23.75 x 15.75 32ECT C",
  "Partition 4 x 6 cells, 200# test B",
  "FOL 30 x 20 x 18 61ECT BC kraft, printed 1 side",
  "Bliss box 20 x 14 x 10 44ECT C, 3 colour",
  "Wrap-around 12 x 9 x 6 32ECT B white",
];

/** `count` made-up prices: bands and breaks, each, per 1,000 and lot, some with a ref. */
const priceList = (count: number, partPrefix: string, refPrefix: string, pct: number) =>
  Array.from({ length: count }, (_, n) => {
    const description = DESCRIPTIONS[n % DESCRIPTIONS.length] ?? "";
    const old = Math.round((0.35 + ((n * 37) % 23) / 10) * 1000) / 1000;
    const kind = n % 5;
    return item({
      partNo: `${partPrefix}${String(10 + n).padStart(2, "0")}.00${(n % 3) + 1}`,
      description,
      customerRef: n % 4 === 0 ? `${refPrefix}-${4100 + n}` : "",
      basis: kind === 4 ? "break" : "band",
      quantity: kind === 4 ? 5000 : kind === 0 ? 0 : kind * 1000,
      oldPrice: old,
      newPrice: up(old, pct),
      priceUnitCode: n % 7 === 3 ? "THO" : kind === 4 && n % 2 === 0 ? "LOT" : "EAC",
    });
  });

/** A long letter: enough prices that the table runs onto a second page. USD, with refs. */
const longLetter = decode({
  ...base,
  pct: 4.25,
  customerCode: "ZZNORTH",
  customerName: "ZZ Northgate Foods Inc.",
  address: {
    ...address("ZZ Northgate Foods Inc.", ["88 Sample Avenue"], "Lynden", "WA", "98264", "US"),
    contactName: "Purchasing",
  },
  currencyCode: "USD",
  items: priceList(34, "9002", "NG", 4.25),
});

/** Ten prices, the most a short letter has: always one page. CAD. */
const tenLetter = decode({
  ...base,
  customerCode: "ZZMAPLE",
  customerName: "ZZ Maple Ridge Bakery",
  address: address("ZZ Maple Ridge Bakery", ["77 Mock Crescent"], "Maple Ridge", "BC", "V2X 0Z0"),
  currencyCode: "CAD",
  items: priceList(10, "9005", "MR", base.pct),
});

/** A medium letter: enough prices to need shrinking, not so many it drops below 0.7. CAD. */
const mediumLetter = decode({
  ...base,
  customerCode: "ZZHARBR",
  customerName: "ZZ Harbour Seafoods Ltd.",
  address: address("ZZ Harbour Seafoods Ltd.", ["12 Dockside Lane"], "Delta", "BC", "V4G 0Z0"),
  currencyCode: "CAD",
  items: priceList(14, "9003", "HS", base.pct),
});

/** A very long letter: 60 prices, CAD, to show how small one page gets. */
const veryLongLetter = decode({
  ...base,
  customerCode: "ZZGRAND",
  customerName: "ZZ Grandview Distribution Ltd.",
  address: address(
    "ZZ Grandview Distribution Ltd.",
    ["300 Fictional Way"],
    "Surrey",
    "BC",
    "V3S 0Z0",
    "CA",
    "604-555-0199",
  ),
  currencyCode: "CAD",
  items: priceList(60, "9004", "GV", base.pct),
});

/** A draft, a decrease, no prices listed (the letter says so in words only). */
const draftNoItems = decode({
  ...base,
  status: "draft",
  pct: -2.5,
  customerCode: "ZZBLUE",
  customerName: "ZZ Bluewater Bottling Co.",
  address: address("ZZ Bluewater Bottling Co.", ["PO Box 000"], "Chilliwack", "BC", "V2P 0Z0"),
  currencyCode: "CAD",
  items: [],
});

/** A second short CAD letter for the run. */
const shortLetter2 = decode({
  ...base,
  customerCode: "ZZCEDAR",
  customerName: "ZZ Cedar Valley Nursery",
  address: address(
    "ZZ Cedar Valley Nursery",
    ["4500 Placeholder Street"],
    "Langley",
    "BC",
    "V3A 0Z0",
  ),
  currencyCode: "CAD",
  items: [
    item({
      partNo: "900310.001",
      description: "Plant tray 21 x 11 x 3 32ECT C kraft",
      basis: "band",
      quantity: 500,
      oldPrice: 0.744,
      newPrice: up(0.744),
      priceUnitCode: "EAC",
    }),
    item({
      partNo: "900311.001",
      description: "Shipper 18 x 18 x 24 44ECT C kraft, 1 colour",
      customerRef: "CV-SHIP",
      basis: "break",
      quantity: 300,
      oldPrice: 2.31,
      newPrice: up(2.31),
      priceUnitCode: "LOT",
    }),
  ],
});

/** Each fixture: a name for its file, and the letters it prints (several make a run). */
export const letterFixtures = (): ReadonlyArray<{
  readonly name: string;
  readonly letters: ReadonlyArray<PriceIncreaseLetter>;
}> => [
  { name: "short-cad", letters: [shortLetter] },
  { name: "ten-prices-cad", letters: [tenLetter] },
  { name: "medium-cad", letters: [mediumLetter] },
  { name: "long-usd", letters: [longLetter] },
  { name: "very-long-cad", letters: [veryLongLetter] },
  { name: "draft-no-prices", letters: [draftNoItems] },
  // A run of several customers, as "Every customer" prints it.
  {
    name: "run-of-five",
    letters: [shortLetter, longLetter, mediumLetter, draftNoItems, shortLetter2],
  },
];
