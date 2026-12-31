/**
 * Made-up ZZ quotes for looking at the customer's copy PDF (render-quote.tsx) and for the
 * kit's tests. Never real data: the repository is public.
 */
import type { CompanySettings, Customer, DeliveryAddress } from "@rl-one/domain";
import { NO_ORDERING, QuoteAuthor, QuoteBreak, QuoteCopy, QuoteSet } from "@rl-one/domain";
import type { OneTimeCharge, QuoteDescription } from "@rl-one/domain/quoting";
import type {
  PdfDocItem,
  PdfQuote,
  QuotePdfInput,
} from "../../src/components/quotes/pdf/quote-pdf-data";

// ---- fixture builders: made-up ZZ data ----

const br = (
  seq: number,
  quantity: number,
  unitPrice: number,
  deliveredUnitPrice: number | null = null,
): QuoteBreak =>
  new QuoteBreak({
    seq,
    quantity,
    unitCost: null,
    calcUnitPrice: unitPrice,
    unitPrice,
    priceOverride: false,
    total: Math.round(quantity * unitPrice * 100) / 100,
    marginPct: null,
    labourHours: 0,
    deliveredUnitPrice,
  });

const copy = (o: Partial<PdfQuote["copy"]> = {}): PdfQuote["copy"] =>
  new QuoteCopy({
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
    approvedBy: "",
    palletPrice: null,
    palletSize: "",
    ...o,
  });

const quote = (o: Partial<PdfQuote> & Pick<PdfQuote, "quoteNo" | "reference">): PdfQuote =>
  ({
    title: "",
    description: "",
    customerCode: "ZZQ001",
    customerName: "ZZ Test Packaging Co",
    quoteDate: "2026-12-28",
    validUntil: "2027-01-27",
    breaks: [],
    customerNotes: "",
    fxUSDCAD: null,
    usdSell: null,
    contactId: null,
    author: null,
    quoteType: "slotted",
    status: "draft",
    ownTerms: null,
    sentTerms: null,
    ordering: NO_ORDERING,
    set: null,
    ...o,
    copy: o.copy ?? copy(),
  }) as PdfQuote;

const item = (
  q: PdfQuote,
  description: QuoteDescription | null,
  oneTime: ReadonlyArray<OneTimeCharge> = [],
  perPallet: number | null = null,
): PdfDocItem => ({ quote: q, description, oneTime, perPallet });

const describe = (lines: ReadonlyArray<string>, colours?: number, inks?: ReadonlyArray<string>) =>
  ({
    title: lines[0] ?? "",
    dims: null,
    dimsAre: null,
    lines,
    boardLabel: null,
    ...(colours === undefined ? {} : { colours }),
    ...(inks ? { inks: inks.map((name) => ({ name, kind: "stock" })) } : {}),
  }) as QuoteDescription;

const zzCompany = {
  name: "RL Packaging",
  addressLines: ["100 ZZ Industrial Way"],
  city: "Exampleton",
  region: "BC",
  postcode: "V0V 0V0",
  country: "Canada",
  phone: "604-555-0100",
  email: "sales@example.com",
} as unknown as CompanySettings;

const zzCustomer = (currencyCode: "CAD" | "USD") =>
  ({
    code: "ZZQ001",
    name: "ZZ Test Packaging Co",
    addressLines: ["Unit 4, 2200 ZZ Commerce Street", "Accounts Payable"],
    city: "Sampleville",
    region: "BC",
    postcode: "V0X 1Z1",
    phone: "604-555-0142",
    email: "purchasing@zz-test.example",
    repCode: "ZZR",
    currencyCode,
  }) as unknown as Customer;

const zzShipTo = {
  id: 7,
  name: "ZZ Test Packaging Co – Warehouse 2",
  addressLines: ["Dock B, 845 ZZ Distribution Road"],
  city: "Testburg",
  region: "BC",
  postcode: "V0Y 2A2",
  isDefault: false,
} as unknown as DeliveryAddress;

const zzContacts = [{ id: 31, forename: "Pat", surname: "Example", email: "" }];

const zzRep = {
  code: "ZZR",
  description: "Sam Zedrep",
  phone: "604-555-0177 ext. 12",
  email: "sam.zedrep@example.com",
};

const ZZ_TERMS = `Terms and conditions

1. Prices are in Canadian dollars, FOB our plant, plus applicable taxes.
2. Quantities may vary ±10% and are invoiced as shipped.
3. Print plates and dies are charged once and kept for your repeat orders.
4. Valid for the period shown; board increases after that date may change these prices.`;

const zzSettings = (o: Partial<QuotePdfInput["settings"]> = {}): QuotePdfInput["settings"] => ({
  terms: ZZ_TERMS,
  closing: "Thank you for the opportunity to quote. Please call me with any questions.",
  printValidUntil: true,
  printApprovalLine: false,
  usdSell: 1.38,
  fxUSDCAD: 1.36,
  ...o,
});

const printedQuote = quote({
  quoteNo: 1001,
  reference: "ZZQ1001",
  title: "",
  yourRef: "BOX-ZZ-32",
  copy: copy({
    yourRef: "BOX-ZZ-32",
    join: "Glued",
    note: "As discussed on the phone: revised for the new 2-colour print and the larger run sizes. Prices below include the plates' first use.",
    attention: "Pat Example",
    shipToAddressId: 7,
    palletPrice: 12,
    palletSize: "40 × 48",
  }),
  breaks: [br(1, 500, 2.145), br(2, 1000, 1.612), br(3, 2500, 1.288), br(4, 5000, 1.104)],
} as Partial<PdfQuote> & Pick<PdfQuote, "quoteNo" | "reference">);

const printedItem = item(
  printedQuote,
  describe(
    [
      "RSC · 16 × 12 × 10 in ID (outside 16.375 × 12.375 × 10.625)",
      "Board: C flute 32 ECT kraft",
      "Printed 2 colours: Black, PMS 186 red, 2 sides",
    ],
    2,
    ["Black", "PMS 186 red"],
  ),
  [{ key: "plates", label: "Print plates", amount: 450, kind: "plates" }],
  250,
);

export interface Fixture {
  readonly name: string;
  readonly input: QuotePdfInput;
}

export const quoteFixtures = (): ReadonlyArray<Fixture> => {
  const fixtures: Array<Fixture> = [];

  // b. Four breaks, printed, a note, attention, a separate ship-to, your ref, the rep.
  fixtures.push({
    name: "b-printed-4-breaks",
    input: {
      items: [printedItem],
      settings: zzSettings(),
      company: zzCompany,
      customer: zzCustomer("CAD"),
      addresses: [zzShipTo],
      contacts: zzContacts,
      rep: zzRep,
      showUsd: false,
      seesContacts: true,
    },
  });

  // c. The same, for a customer on US dollars.
  fixtures.push({
    name: "c-printed-usd",
    input: {
      items: [printedItem],
      settings: zzSettings(),
      company: zzCompany,
      customer: zzCustomer("USD"),
      addresses: [zzShipTo],
      contacts: zzContacts,
      rep: zzRep,
      showUsd: true,
      seesContacts: true,
    },
  });

  // d. Several quotes for one customer: delivered prices, per M, a typed title, special
  //    instructions, an approval line, pallets included and a charge still to be confirmed.
  fixtures.push({
    name: "d-several-quotes",
    input: {
      items: [
        printedItem,
        item(
          quote({
            quoteNo: 1002,
            reference: "ZZQ1002",
            contactId: 31,
            author: new QuoteAuthor({
              name: "Zed Estimator",
              email: "zed@example.com",
              phone: "",
              repCode: null,
            }),
            title: "Shipper for ZZ widget kit",
            copy: copy({
              ourRef: "ZZQ1002-A",
              yourRef: "KIT-SHIP",
              join: "Stitched",
              showDelivered: true,
              palletPrice: 0,
              specialInstructions:
                "Deliver to Warehouse 2, dock B, before 2 p.m.\nCall Pat 30 minutes ahead.",
            }),
            customerNotes: "Inserts quoted separately on ZZQ1003.",
            breaks: [br(1, 1000, 3.412, 3.561), br(2, 3000, 2.874, 2.98)],
          } as Partial<PdfQuote> & Pick<PdfQuote, "quoteNo" | "reference">),
          describe(
            [
              "HSC · 24 × 18 × 18 in ID (outside 24.5 × 18.5 × 18.375)",
              "Board: BC double wall 48 ECT kraft",
            ],
            0,
          ),
          [{ key: "die", label: "Cutting die", amount: 0, kind: "die", toConfirm: true }],
        ),
        item(
          quote({
            quoteNo: 1003,
            reference: "ZZQ1003",
            copy: copy({ priceUnit: "per_m", printed: "1 colour: Black" }),
            breaks: [br(1, 10000, 0.1875), br(2, 25000, 0.1532), br(3, 50000, 0.1388)],
          } as Partial<PdfQuote> & Pick<PdfQuote, "quoteNo" | "reference">),
          describe(["Pad · 15.75 × 11.75 in", "Board: B flute 32 ECT white"]),
        ),
      ],
      settings: zzSettings({ printApprovalLine: true }),
      company: zzCompany,
      customer: zzCustomer("CAD"),
      addresses: [zzShipTo],
      contacts: zzContacts,
      rep: zzRep,
      showUsd: false,
      seesContacts: true,
    },
  });

  // e. Too much for one page at full size: eight breaks, several one-time charges, a long note,
  //    long terms, special instructions and an approval line. It must shrink.
  const LONG_TERMS = `Terms and conditions

1. Prices are in Canadian dollars, FOB our plant, plus applicable taxes.
2. Quantities may vary ±10% and are invoiced as shipped.
3. Print plates and dies are charged once and kept for your repeat orders; they remain our property.
4. Valid for the period shown; board increases after that date may change these prices.
5. Lead time is confirmed with your order and counted from approval of the proof.
6. Orders cancelled after board is ordered are charged for the board and any work done.
7. Claims for damage or shortage must be made within 5 days of delivery.
8. Stock held for scheduled releases is invoiced after 90 days.
9. Payment terms are net 30 days on approved credit; overdue accounts are charged 2% a month.
10. Artwork must be supplied as vector files; artwork changes after the proof are charged at cost.

Thank you for your business.`;
  fixtures.push({
    name: "e-overflowing",
    input: {
      items: [
        item(
          quote({
            quoteNo: 1004,
            reference: "ZZQ1004",
            title: "Mailer with tear strip, 4 colours",
            copy: copy({
              ourRef: "ZZQ1004",
              yourRef: "ZZ-MAILER-XL",
              join: "Glued",
              note: "Revised again after the call on Monday: the tear strip is now on the long side, the inside print is dropped, and the run sizes follow the forecast you sent for next year. The 20,000 and 40,000 runs assume releases of 5,000 a month from stock we hold for you.",
              attention: "Pat Example",
              shipToAddressId: 7,
              palletPrice: 14.5,
              palletSize: "48 × 40",
              approvedBy: "",
              specialInstructions:
                "Bundles of 25, banded twice.\nLabel every pallet with your PO and the item number.\nNo pallet over 60 in tall.\nCall the warehouse a day ahead of every delivery.",
            }),
            customerNotes:
              "Matches the approved sample from November. Colours to match the printed proof, not the screen.",
            breaks: [
              br(1, 1000, 2.981),
              br(2, 2000, 2.412),
              br(3, 3000, 2.188),
              br(4, 5000, 1.954),
              br(5, 7500, 1.821),
              br(6, 10000, 1.702),
              br(7, 20000, 1.598),
              br(8, 40000, 1.511),
            ],
          } as Partial<PdfQuote> & Pick<PdfQuote, "quoteNo" | "reference">),
          describe(
            [
              "Mailer · 14 × 10 × 4 in ID (outside 14.25 × 10.25 × 4.375)",
              "Board: E flute 32 ECT white outside, kraft inside",
              "Printed 4 colours: Black, PMS 186 red, PMS 7462 blue, PMS 123 yellow, outside only",
              "Tear strip on the long side; locking front tabs",
            ],
            4,
            ["Black", "PMS 186 red", "PMS 7462 blue", "PMS 123 yellow"],
          ),
          [
            { key: "plates", label: "Print plates, 4 colours", amount: 1840, kind: "plates" },
            { key: "die", label: "Cutting die", amount: 2650, kind: "die" },
            { key: "proof", label: "Printed proof", amount: 175, kind: "setup" },
            {
              key: "freight",
              label: "Freight to Testburg",
              amount: 0,
              kind: "freight",
              toConfirm: true,
            },
          ],
          200,
        ),
      ],
      settings: zzSettings({ terms: LONG_TERMS, printApprovalLine: true }),
      company: zzCompany,
      customer: zzCustomer("CAD"),
      addresses: [zzShipTo],
      contacts: zzContacts,
      rep: zzRep,
      showUsd: false,
      seesContacts: true,
    },
  });

  // f. A little too tall for one page: closed up and shrunk, still readable.
  {
    const big = fixtures.at(-1);
    const bigItem = big?.input.items[0];
    if (big && bigItem) {
      fixtures.push({
        name: "f-shrinks",
        input: {
          ...big.input,
          items: [
            {
              ...bigItem,
              quote: {
                ...bigItem.quote,
                quoteNo: 1005,
                reference: "ZZQ1005",
                customerNotes: "",
                breaks: bigItem.quote.breaks.slice(0, 6),
                copy: new QuoteCopy({
                  ...bigItem.quote.copy,
                  ourRef: "ZZQ1005",
                  specialInstructions: "Bundles of 25, banded twice.",
                }),
              } as PdfQuote,
              oneTime: bigItem.oneTime.slice(0, 3),
            },
          ],
          settings: zzSettings({ printApprovalLine: true }),
        },
      });
    }
  }

  // g. Far too much for one page: thirty breaks and every charge. It runs over full size.
  {
    const big = fixtures.find((f) => f.name === "e-overflowing");
    const bigItem = big?.input.items[0];
    if (big && bigItem) {
      fixtures.push({
        name: "g-runs-over",
        input: {
          ...big.input,
          items: [
            {
              ...bigItem,
              quote: {
                ...bigItem.quote,
                quoteNo: 1006,
                reference: "ZZQ1006",
                breaks: Array.from({ length: 30 }, (_, i) =>
                  br(i + 1, (i + 1) * 1000, Math.round((3 - i * 0.05) * 1000) / 1000),
                ),
                copy: new QuoteCopy({ ...bigItem.quote.copy, ourRef: "ZZQ1006" }),
              } as PdfQuote,
            },
          ],
        },
      });
    }
  }
  // h. A multi-part quote with one price for the set, the partition included in the box.
  {
    const parts = [
      { quoteNo: 1101, reference: "ZZQ1101", title: "Shipper", perSet: 1, includedIn: null },
      { quoteNo: 1102, reference: "ZZQ1102", title: "Partition", perSet: 1, includedIn: 1 },
      { quoteNo: 1103, reference: "ZZQ1103", title: "Corner pad", perSet: 4, includedIn: null },
    ];
    const breaksOf = (perSet: number, price: number) =>
      [500, 1000].map((sets, i) => br(i + 1, sets * perSet, price - i * 0.02));
    const prices = [2.1, 0.64, 0.12];
    const set = new QuoteSet({
      id: 1,
      name: "ZZ glass kit",
      priceBy: "part",
      parts: parts.map((p, i) => ({
        ...p,
        seq: i + 1,
        quoteType: "slotted",
        description: "",
        status: "draft",
        specNo: null,
        prices: breaksOf(p.perSet, prices[i] ?? 0).map((b) => ({
          quantity: b.quantity,
          unitPrice: b.unitPrice,
        })),
      })),
    });
    const base = fixtures[0]?.input;
    for (const priceBy of ["part", "set"] as const) {
      if (!base) break;
      fixtures.push({
        name: `h-multi-part-by-${priceBy}`,
        input: {
          ...base,
          items: parts.map((p, i) =>
            item(
              quote({
                ...p,
                breaks: breaksOf(p.perSet, prices[i] ?? 0),
                ordering: { minQty: 500, reorderFrequency: "Monthly", leadTimeDays: 10 },
                set: new QuoteSet({ ...set, priceBy }),
              }),
              describe(["Board: C flute 32 ECT kraft"]),
            ),
          ),
        },
      });
    }
  }
  return fixtures;
};
