import {
  type CompanySettings,
  type InvoiceDetail,
  type IsoDate,
  PrintedAddress,
} from "@rl-one/domain";

/**
 * Made-up invoices for looking at the invoice PDF (render-invoice.tsx): ZZ customers and codes,
 * invented figures. Never real data: the repository is public. Between them they show every
 * part the printed invoice can have.
 */

type Line = InvoiceDetail["lines"][number];
type Tax = InvoiceDetail["taxes"][number];

export const company: CompanySettings = {
  name: "RL Packaging",
  addressLines: ["100-1234 ZZ Industrial Way"],
  city: "Abbotsford",
  region: "BC",
  postcode: "V2T 0Z0",
  country: "Canada",
  phone: "604-555-0100",
  email: "orders@example.com",
  taxRegistrations: [
    { name: "GST", number: "000000000 RT0001" },
    { name: "PST", number: "PST-0000-0000" },
  ],
  paymentInstructions:
    "EFT to ZZ Test Bank, transit 00000, institution 000, account 0000000.\nCheques payable to RL Packaging.",
  revenuePerLabourHourTarget: null,
  stockBoardOveragePct: 5,
  yieldTolerancePct: 5,
  inkCountDays: 30,
  prepayOrdersDefault: 2,
  usInvoiceOrigin: "Product of Canada",
  usInvoiceMaker: "Manufactured by ZZ Packaging",
  updatedAt: new Date("2026-12-01T00:00:00Z"),
};

const priceUnits: InvoiceDetail["priceUnits"] = [
  { code: "THO", description: "Per thousand", perValue: 1000 },
  { code: "EA", description: "Each", perValue: 1 },
  { code: "LOT", description: "Lot", perValue: 0 },
];

let nextLineId = 1;
const line = (over: Partial<Line> & Pick<Line, "description" | "quantity">): Line => {
  const id = nextLineId++;
  const priceUnitCode = over.priceUnitCode ?? "THO";
  const per = priceUnits.find((u) => u.code === priceUnitCode)?.perValue ?? 1;
  const price = over.price ?? 412.5;
  const raw = per === 0 ? price : (over.quantity * price) / per;
  const goodsValue =
    over.goodsValue ??
    Math.round(
      raw * (1 + (over.plussagePct ?? 0) / 100) * (1 - (over.discountPct ?? 0) / 100) * 100,
    ) / 100;
  const taxRatePct = over.taxRatePct ?? 12;
  return {
    id,
    lineNo: id,
    salesOrderLineId: null,
    despatchLineId: null,
    creditedLineId: null,
    salesOrderChargeId: null,
    billsAhead: false,
    orderNo: 900101,
    customerPo: "",
    partId: null,
    partNo: null,
    specNo: null,
    versionNo: null,
    customerRef: "",
    deliveryRef: "",
    price,
    priceUnitCode,
    goodsValue,
    taxCode: "S",
    taxRatePct,
    taxValue: Math.round(goodsValue * taxRatePct) / 100,
    taxCredit: false,
    taxParts: [],
    costPrice: null,
    isCharge: false,
    raisedQuantity: over.quantity,
    returnedQuantity: 0,
    incomeAccount: null,
    incomeAccountName: "",
    spaceBefore: false,
    addedByHand: false,
    plussagePct: 0,
    discountPct: 0,
    priceCredit: false,
    pallets: [],
    palletGroups: [],
    originMarks: [],
    ...over,
  } as Line;
};

const sum = (xs: ReadonlyArray<number>) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

/** The tax summary of `lines`: GST and PST apart for code S, one line for any other code. */
const taxesOf = (
  lines: ReadonlyArray<Line>,
  codes: Record<string, ReadonlyArray<Omit<Tax, "taxCode" | "goodsValue" | "taxValue">>>,
) =>
  Object.entries(codes).flatMap(([code, parts]) => {
    const goods = sum(lines.filter((l) => l.taxCode === code).map((l) => l.goodsValue ?? 0));
    if (goods === 0) return [];
    return parts.map(
      (p): Tax => ({
        taxCode: code,
        ...p,
        goodsValue: goods,
        taxValue: Math.round(goods * p.ratePct) / 100,
      }),
    );
  });

const BC_CODES = {
  S: [
    { name: "GST", ratePct: 5, registrationNo: "" },
    { name: "PST", ratePct: 7, registrationNo: "" },
  ],
  G: [{ name: "GST", ratePct: 5, registrationNo: "" }],
};

const base = (
  over: Partial<InvoiceDetail> & Pick<InvoiceDetail, "invoiceNo" | "lines" | "taxes">,
): InvoiceDetail => {
  const goodsTotal = sum(over.lines.map((l) => l.goodsValue ?? 0));
  const taxTotal = sum(over.taxes.map((t) => t.taxValue ?? 0));
  return {
    type: "invoice",
    status: "issued",
    customerCode: "ZZACME",
    customerName: "ZZ Acme Produce Ltd.",
    invoiceDate: "2026-12-18",
    despatchNo: 700412,
    salesOrderNo: 900101,
    creditedInvoiceNo: null,
    customerPo: "PO-ZZ-55120",
    currencyCode: "CAD",
    exchangeRate: null,
    goodsTotal,
    taxTotal,
    total: sum([goodsTotal, taxTotal]),
    issuedAt: new Date("2026-12-18T20:00:00Z"),
    postedAt: null,
    postingRef: "",
    onAccount: false,
    oldInvoiceNo: "",
    exportedAt: null,
    changedSinceExport: false,
    periodYearNo: null,
    periodNo: null,
    createdAt: new Date("2026-12-18T19:00:00Z"),
    customerEmail: "",
    emailInvoices: false,
    itemCount: over.lines.filter((l) => !l.isCharge).length,
    chargesTotal: null,
    taxCheck: null,
    taxProblem: null,
    depositsNotIssued: [],
    termsMissing: false,
    poMissing: false,
    poWaived: null,
    priceHold: null,
    heldOrderNos: [],
    deliveryProblem: null,
    returnsToCredit: [],
    signedBol: null,
    invoiceAddress: new PrintedAddress({
      name: "ZZ Acme Produce Ltd.",
      lines: ["Accounts Payable", "4455 ZZ Farm Road"],
      city: "Chilliwack",
      region: "BC",
      postcode: "V2P 0Z0",
      country: "CA",
      phone: "604-555-0199",
    }),
    deliveryAddress: new PrintedAddress({
      name: "ZZ Acme Produce — Packhouse 2",
      lines: ["8800 ZZ Valley Highway", "Dock door 4"],
      city: "Abbotsford",
      region: "BC",
      postcode: "V4X 0Z0",
      country: "CA",
      phone: "",
    }),
    paymentTerms: "Net 30",
    dueOn: "2027-01-17",
    customerTaxNumber: "",
    rep: null,
    priceUnits,
    deliveryAddressId: null,
    narrative: "",
    goodsBack: null,
    replacementInvoiceNo: null,
    replacesCreditNos: [],
    depositOrderNo: null,
    deposit: null,
    lastSent: null,
    notSent: false,
    sends: [],
    invoiceOnly: true,
    haulier: "ZZ Freightways",
    noteNo: "",
    creditRef: "",
    despatchedOn: "2026-12-17",
    grossWeight: 1840,
    netWeight: 1690,
    volume: null,
    stillages: 4,
    weightPerPallet: null,
    creditNotes: [],
    amendedOn: null,
    ...over,
  } as InvoiceDetail;
};

/** A CAD invoice in BC: GST and PST, charges set apart, a plussage and a discount. */
const cadLines = [
  line({
    description: "RSC 16 x 12 x 10 32ECT C-flute kraft, 2 colour",
    partNo: "ZZ-1001",
    customerRef: "Tomato 25 lb",
    deliveryRef: "ZZ-REL 1042",
    quantity: 5000,
    price: 845.25,
  }),
  line({
    description: "Die-cut tray 24 x 16 x 4 44ECT B-flute white",
    partNo: "ZZ-1002",
    quantity: 2400,
    price: 1210,
    plussagePct: 10,
  }),
  line({
    description: "Pad 15.75 x 11.75 200# single wall",
    partNo: "ZZ-1003",
    quantity: 10000,
    price: 96.4,
    discountPct: 5,
  }),
  line({
    description: "Pallets",
    isCharge: true,
    spaceBefore: true,
    quantity: 4,
    price: 18,
    priceUnitCode: "EA",
  }),
  line({
    description: "Print plate",
    isCharge: true,
    quantity: 1,
    price: 260,
    priceUnitCode: "LOT",
    taxCode: "G",
    taxRatePct: 5,
  }),
];

export const cadInvoice = base({
  invoiceNo: 500123,
  lines: cadLines,
  taxes: taxesOf(cadLines, BC_CODES),
});

/** A CAD invoice of 14 lines, as one despatch of a busy order runs: about two pages today. */
const mediumLines = Array.from({ length: 14 }, (_, i) =>
  i < 12
    ? line({
        description:
          i % 4 === 1
            ? `Die-cut tray ${20 + i} x 16 x 4 44ECT B-flute white, printed 1 colour, with lock corners and vent holes`
            : `RSC ${12 + i} x ${10 + (i % 3)} x ${8 + (i % 4)} 32ECT C-flute kraft`,
        partNo: `ZZ-3${String(i).padStart(3, "0")}`,
        customerRef: i % 3 === 0 ? `Lettuce ${i + 1}` : "",
        quantity: 1500 + i * 500,
        price: 420 + i * 31.5,
      })
    : line({
        description: i === 12 ? "Pallets" : "Freight",
        isCharge: true,
        spaceBefore: i === 12,
        quantity: i === 12 ? 9 : 1,
        price: i === 12 ? 18 : 240,
        priceUnitCode: i === 12 ? "EA" : "LOT",
      }),
);

export const mediumInvoice = base({
  invoiceNo: 500127,
  lines: mediumLines,
  taxes: taxesOf(mediumLines, BC_CODES),
  narrative: "Balance of order 900101 to follow in January.",
});

/** Ten lines, two of them long: just over a page today, which a short invoice must not be. */
const tenLines = [...mediumLines.slice(0, 8), ...mediumLines.slice(12)];

export const tenLineInvoice = base({
  invoiceNo: 500128,
  lines: tenLines,
  taxes: taxesOf(tenLines, BC_CODES),
  narrative:
    "Balance of order 900101 to follow in January. Lettuce boxes re-run after the plate change; see the attached proof.",
});

/** A USD invoice to Washington, no tax, several orders, long descriptions, five pages today. */
const usdLines: Array<Line> = [];
for (let i = 0; i < 42; i++) {
  const charge = i >= 40;
  usdLines.push(
    line({
      description: charge
        ? i === 40
          ? "Freight to Sumas crossing, broker fees included"
          : "Pallets"
        : i % 7 === 3
          ? "Half-slotted container 48 x 40 x 36 double wall BC-flute 61ECT kraft/kraft, printed 4 sides two colours, with full-height partitions 3 x 4 cells and a separate telescoping lid scored for hand holes"
          : `RSC ${10 + i} x ${8 + (i % 5)} x ${6 + (i % 4)} 32ECT C-flute kraft`,
      partNo: charge ? null : `ZZ-2${String(i).padStart(3, "0")}`,
      customerRef: i % 5 === 0 && !charge ? `Berry flat ${i}` : "",
      customerPo: i % 9 === 4 ? "PO-ZZ-77810-B" : "",
      orderNo: charge ? null : 900200 + Math.floor(i / 10),
      isCharge: charge,
      // How the first lines sit on their pallets, and what the border asks of every one.
      palletGroups:
        i < 3
          ? [
              { pallets: 3, quantity: 320 },
              { pallets: 1, quantity: 40 + i * 250 },
            ]
          : [],
      originMarks: charge ? [] : ["Product of Canada", "Manufactured by ZZ Packaging"],
      spaceBefore: i === 40,
      quantity: charge ? (i === 40 ? 1 : 12) : 1000 + i * 250,
      price: charge ? (i === 40 ? 685 : 16.5) : 300 + i * 17.125,
      priceUnitCode: charge ? (i === 40 ? "LOT" : "EA") : "THO",
      taxCode: "Z",
      taxRatePct: 0,
    }),
  );
}

export const usdInvoice = base({
  invoiceNo: 500124,
  weightPerPallet: 460,
  customerCode: "ZZNORTHWEST",
  customerName: "ZZ Northwest Berries Inc.",
  currencyCode: "USD",
  exchangeRate: 1.37,
  salesOrderNo: null,
  customerPo: "PO-ZZ-77810-A-BLANKET-2026-CALENDAR-YEAR",
  paymentTerms: "2% 10, net 30",
  dueOn: "2027-01-17" as IsoDate,
  invoiceAddress: new PrintedAddress({
    name: "ZZ Northwest Berries Inc.",
    lines: ["PO Box 0000"],
    city: "Lynden",
    region: "WA",
    postcode: "98264",
    country: "US",
    phone: "",
  }),
  deliveryAddress: new PrintedAddress({
    name: "ZZ Northwest Berries — Cold Storage",
    lines: ["9900 ZZ Guide Meridian"],
    city: "Lynden",
    region: "WA",
    postcode: "98264",
    country: "US",
    phone: "360-555-0142",
    contactName: "Receiving",
  }),
  customerTaxNumber: "ZZ-US-EXEMPT-0042",
  haulier: "ZZ Cross-Border Logistics",
  volume: 1520,
  lines: usdLines,
  taxes: taxesOf(usdLines, {
    Z: [{ name: "Zero rated (export)", ratePct: 0, registrationNo: "" }],
  }),
  narrative: "Shipped under blanket PO. Pallets returnable within 60 days for credit.",
});

/** A draft credit note in Ontario: HST printed as named, goods coming back. */
const creditLines = [
  line({
    description: "RSC 16 x 12 x 10 32ECT C-flute kraft, 2 colour",
    partNo: "ZZ-1001",
    quantity: 600,
    price: 845.25,
    taxCode: "H",
    taxRatePct: 13,
  }),
  line({
    description: "Overcharge on die-cut tray price",
    partNo: "ZZ-1002",
    quantity: 2400,
    price: 25,
    priceCredit: true,
    taxCode: "H",
    taxRatePct: 13,
  }),
];

export const creditNote = base({
  invoiceNo: 500125,
  type: "credit_note",
  status: "pending",
  customerCode: "ZZLAKES",
  customerName: "ZZ Great Lakes Foods",
  creditedInvoiceNo: 500098,
  despatchNo: null,
  salesOrderNo: null,
  customerPo: "",
  paymentTerms: "",
  dueOn: null,
  issuedAt: null,
  invoiceAddress: new PrintedAddress({
    name: "ZZ Great Lakes Foods",
    lines: ["12 ZZ Harbour Street"],
    city: "Hamilton",
    region: "ON",
    postcode: "L8L 0Z0",
    country: "CA",
    phone: "",
  }),
  deliveryAddress: null,
  haulier: "",
  creditRef: "RMAZZ0031CARRIERCLAIM4471CRUSHEDINTRANSITPALLETS",
  despatchedOn: null,
  grossWeight: null,
  netWeight: null,
  stillages: null,
  goodsBack: "restocked",
  narrative:
    "600 boxes returned crushed in transit (carrier claim ZZ-4471).\nPrice on the trays was quoted at $1,185 per thousand, billed at $1,210.",
  lines: creditLines,
  taxes: taxesOf(creditLines, {
    H: [{ name: "HST 13%", ratePct: 13, registrationNo: "000000000 RT0001" }],
  }),
});

/** A void manual invoice with nearly nothing optional filled in, and no company details. */
const bareLines = [
  line({
    description: "",
    quantity: 1,
    price: 150,
    priceUnitCode: "LOT",
    taxCode: null,
    taxRatePct: 0,
    taxValue: 0,
    orderNo: null,
  }),
];

export const voidManual = base({
  invoiceNo: 500126,
  type: "manual_invoice",
  status: "void",
  customerCode: "ZZCASH",
  customerName: "ZZ Cash Sale",
  despatchNo: null,
  salesOrderNo: null,
  customerPo: "",
  paymentTerms: "",
  dueOn: null,
  invoiceAddress: new PrintedAddress({
    name: "ZZ Cash Sale",
    lines: [],
    city: "",
    region: "",
    postcode: "",
    country: "CA",
    phone: "",
  }),
  deliveryAddress: null,
  haulier: "",
  despatchedOn: null,
  grossWeight: null,
  netWeight: null,
  stillages: null,
  lines: bareLines,
  taxes: [],
});

/** Words with no spaces, longer than any column: they wrap instead of running off. */
const unbrokenLines = [
  line({ description: "ZZDESCRIPTION".repeat(15), quantity: 10, price: 2, priceUnitCode: "EA" }),
];

export const unbrokenInvoice = base({
  invoiceNo: 500129,
  status: "pending",
  customerPo: "ZZPO".repeat(15),
  haulier: "ZZHAULIER".repeat(20),
  narrative: "ZZNOTES".repeat(40),
  lines: unbrokenLines,
  taxes: taxesOf(unbrokenLines, BC_CODES),
});

/** Every fixture by the name its file takes, and whether it prints with the company's details. */
export const INVOICE_FIXTURES: ReadonlyArray<{
  readonly name: string;
  readonly invoice: InvoiceDetail;
  readonly company: CompanySettings | null;
  readonly copy?: boolean;
}> = [
  { name: "invoice-cad", invoice: cadInvoice, company },
  { name: "invoice-cad-copy", invoice: cadInvoice, company, copy: true },
  { name: "invoice-cad-10-lines", invoice: tenLineInvoice, company },
  { name: "invoice-cad-14-lines", invoice: mediumInvoice, company },
  { name: "invoice-usd-long", invoice: usdInvoice, company },
  { name: "credit-note-draft", invoice: creditNote, company },
  { name: "manual-void-no-company", invoice: voidManual, company: null },
  { name: "unbroken", invoice: unbrokenInvoice, company },
];
