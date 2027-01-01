import {
  type CompanySettings,
  type DespatchDetail,
  type DraftDespatch,
  lotUnitValue,
  PrintedAddress,
} from "@rl-one/domain";

/**
 * Made-up ZZ BOLs and draft BOLs for looking at their PDFs (render-bol.tsx) and for
 * test/bol-pdf.test.tsx: ZZ customers and carriers, invented addresses and numbers. Between them
 * they reach every conditional part of the documents. Never real data: the repository is public.
 */

type Line = DespatchDetail["lines"][number];
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export const company = {
  name: "RL Packaging",
  addressLines: ["100 ZZ Industrial Way"],
  city: "Testville",
  region: "BC",
  postcode: "V0X 0X0",
  country: "Canada",
  phone: "604-555-0100",
  email: "orders@example.com",
  taxRegistrations: [],
  paymentInstructions: "",
  revenuePerLabourHourTarget: null,
  stockBoardOveragePct: 5,
  yieldTolerancePct: 5,
  inkCountDays: 30,
  prepayOrdersDefault: 2,
  updatedAt: new Date("2026-12-01T00:00:00Z"),
} as unknown as CompanySettings;

const invoiceAddress = new PrintedAddress({
  name: "ZZ Acme Produce Co.",
  lines: ["4400 ZZ Harvest Road", "Unit 12"],
  city: "Testville",
  region: "BC",
  postcode: "V0X 1A1",
  country: "CA",
  phone: "604-555-0142",
});

const deliveryAddress = {
  id: 501,
  number: 2,
  name: "ZZ Acme Produce, Cold Storage Warehouse",
  addressLines: ["Dock 4, Building C", "27850 ZZ Fraser Highway Service Road"],
  city: "Exampleton",
  region: "BC",
  postcode: "V0X 2B2",
  country: "CA",
  phone: "604-555-0177",
  contactName: "Pat Receiver",
};

const descriptions = [
  "RSC 12 x 10 x 8 C-flute 32 ECT Kraft",
  "Die-cut produce tray 24 x 16 x 7 B-flute, 2 colour print",
  "HSC 18 x 12 x 12 BC double wall 48 ECT",
  "Pad 40 x 48 C-flute",
  "FOL 20 x 14 x 10 C-flute White, 1 colour, hand holes both ends",
  "Partition set 4 x 6 cell, 12 inch high",
];

let lineId = 1;
const line = (n: number, o: Partial<Mutable<Line>> = {}): Line =>
  ({
    id: lineId++,
    salesOrderLineId: 9000 + n,
    orderNo: 52100 + Math.floor(n / 3),
    lineNo: (n % 3) + 1,
    woNo: n % 4 === 3 ? null : 71400 + n,
    customerPo: `PO-ZZ-${4471 + Math.floor(n / 2)}`,
    partId: 300 + n,
    partNo: `ZZACME-${String(100 + n).padStart(4, "0")}`,
    specNo: null,
    versionNo: null,
    customerRef: n % 2 === 0 ? `AC-${2200 + n}` : "",
    description: descriptions[n % descriptions.length],
    dueOn: "2026-12-29",
    orderedQty: 2500 + n * 250,
    quantity: 2000 + n * 250,
    shippedBefore: 0,
    toFollow: n % 3 === 1 ? 500 : 0,
    deliveryRef: "",
    completeLine: n % 3 !== 1,
    callOff: null,
    disposablePallets: false,
    pallets: [
      { palletId: 88010 + n * 2, quantity: 1000 + n * 125 },
      { palletId: 88011 + n * 2, quantity: 1000 + n * 125 },
    ],
    palletCount: null,
    palletGroups: [],
    dropShip: false,
    ...o,
  }) as unknown as Line;

const despatch = (o: Partial<Mutable<DespatchDetail>>): DespatchDetail => {
  const lines = (o.lines ?? []) as ReadonlyArray<Line>;
  return {
    despatchNo: 30001,
    status: "shipped",
    customerCode: "ZZACME",
    customerName: "ZZ Acme Produce Co.",
    deliveryAddressId: null,
    customerPos: [...new Set(lines.map((l) => l.customerPo).filter(Boolean))],
    despatchDate: "2026-12-29",
    narrative: "",
    haulier: "",
    deliveryMethod: "own_truck",
    deliveryWindow: "any",
    freightTerms: "prepaid",
    callAhead: false,
    callAheadNote: "",
    grossWeight: null,
    netWeight: null,
    volume: null,
    palletCount: null,
    palletGroups: [],
    invoiceNo: null,
    invoiceStatus: null,
    invoiceTotal: null,
    invoiceCurrencyCode: "CAD",
    invoiceExchangeRate: null,
    createdAt: new Date("2026-12-29T16:00:00Z"),
    blind: false,
    crossBorder: false,
    customs: null,
    proofUploadedAt: null,
    proofStatus: "missing",
    tripNo: null,
    tripDate: null,
    deliveryProblem: null,
    readyForPickupAt: null,
    readyForPickupBy: null,
    proofOnFile: null,
    deliveryAddress: null,
    invoiceAddress,
    deliveryInstructions: "",
    orderInstructions: [],
    proNumber: "",
    freightBillTo: "",
    freightClass: "",
    declaredValue: null,
    lines,
    proofOfDelivery: null,
    delivery: null,
    freight: null,
    proofEmailing: {
      customerOn: false,
      hasCustomerCopy: false,
      recipient: null,
      emails: [],
    },
    ...o,
    totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
    lineCount: lines.length,
  } as unknown as DespatchDetail;
};

/** A carrier shipment with every fact and note filled in, four lines. */
export const standardBol = despatch({
  despatchNo: 30001,
  invoiceNo: 61234,
  deliveryAddressId: 501,
  deliveryAddress,
  deliveryMethod: "carrier",
  haulier: "ZZ Freightways Ltd.",
  freightTerms: "collect",
  proNumber: "ZZ-PRO-004417",
  freightBillTo: "ZZ Freight Payers Inc., 900 ZZ Audit Way, Testville BC V0X 5E5",
  freightClass: "70",
  declaredValue: 12500,
  orderInstructions: [
    { orderNo: 52001, text: "Deliver before 10 am. Tail lift needed." },
    { orderNo: 52002, text: "Ask for the night shift lead." },
  ],
  deliveryWindow: "07:00-11:30",
  callAhead: true,
  callAheadNote: "Call the dock 30 min out",
  narrative: "Stack no more than two high.",
  deliveryInstructions:
    "Receiving Monday to Friday only.\nBack in at the north gate; check in with security first.",
  palletCount: 7,
  palletGroups: [
    { pallets: 6, quantity: 500 },
    { pallets: 1, quantity: 120 },
  ],
  grossWeight: 2140.5,
  netWeight: 1980,
  volume: 412,
  lines: [
    line(0, {
      callOff: { id: 1, seq: 3, dueOn: "2026-12-29", reference: "WK52" },
    } as Partial<Mutable<Line>>),
    line(1, { shippedBefore: 1500, toFollow: 750, deliveryRef: "ZZ-DOCK-8841" }),
    line(2, {
      palletCount: 3,
      palletGroups: [
        { pallets: 2, quantity: 1000 },
        { pallets: 1, quantity: 500 },
      ],
    }),
    line(3, { pallets: [], palletCount: 1, customerPo: "" }),
  ],
});

const usLines = [line(0), line(1), line(2)];

/** To the US, with its commercial invoice: one item has no HS code, one no known origin. */
export const crossBorderBol = despatch({
  despatchNo: 30009,
  deliveryAddressId: 502,
  deliveryAddress: {
    ...deliveryAddress,
    id: 502,
    number: 3,
    name: "ZZ Acme Produce, Border Warehouse",
    region: "WA",
    postcode: "00000",
    country: "US",
  },
  grossWeight: 1200,
  crossBorder: true,
  lines: usLines,
  customs: {
    destinationCountry: "US",
    currencyCode: "USD",
    lines: usLines.map((l, i) => ({
      despatchLineId: l.id,
      description: l.description,
      quantity: l.quantity,
      hsCode: i === 1 ? "" : "4819.10",
      originCountry: i === 2 ? null : "CA",
      unitValue: [1500, 2250.5, 125].map((value) => lotUnitValue(value, l.quantity))[i] ?? 0,
      value: [1500, 2250.5, 125][i] ?? 0,
    })),
    total: 3875.5,
  },
});

/** Thirty lines and long addresses: the table runs onto a second page. */
export const longBol = despatch({
  despatchNo: 30002,
  invoiceNo: 61235,
  customerCode: "ZZNORTHWEST",
  customerName: "ZZ Northwest Agricultural Packaging Cooperative Association",
  invoiceAddress: new PrintedAddress({
    name: "ZZ Northwest Agricultural Packaging Cooperative Association",
    lines: [
      "Accounts Payable Department, Attention Invoice Processing",
      "Suite 2100, 1055 ZZ West Georgia Street Commerce Tower",
      "PO Box 11122 Station Royal Centre",
    ],
    city: "Sampletown",
    region: "WA",
    postcode: "98000-1234",
    country: "US",
    phone: "360-555-0199",
  }),
  deliveryAddressId: 502,
  deliveryAddress: {
    ...deliveryAddress,
    id: 502,
    name: "ZZ Northwest Co-op, Regional Distribution Centre and Cross-Dock Facility",
    addressLines: [
      "Receiving Doors 14 through 22, Use Truck Entrance on ZZ Industrial Parkway",
      "Building 7, 19800 ZZ Logistics Boulevard",
    ],
    city: "Sampletown",
    region: "WA",
    postcode: "98000-5678",
    country: "US",
    contactName: "Morgan Dockmaster (night shift)",
  },
  deliveryMethod: "carrier",
  haulier: "ZZ Cross Border Transport & Logistics International",
  freightTerms: "third_party",
  deliveryWindow: "pm",
  deliveryInstructions:
    "Appointment required 48 hours ahead through the ZZ booking portal. Driver must have a FAST card, steel-toed boots and a high-visibility vest. Pallets must be 48 x 40 GMA grade A, stretch-wrapped, labels on two adjacent sides. No floor-loaded freight accepted.",
  palletGroups: [{ pallets: 34, quantity: 500 }],
  grossWeight: 18340,
  lines: Array.from({ length: 30 }, (_, n) =>
    line(n + 10, {
      customerPo: `PO-ZZNW-${77000 + n}`,
      callOff:
        n % 5 === 0
          ? ({ id: n, seq: n / 5 + 1, dueOn: "2026-12-29", reference: "" } as Line["callOff"])
          : null,
    }),
  ),
});

/** Two lines with the standard BOL's facts and notes: never more than one page. */
export const twoLineBol = despatch({
  ...standardBol,
  despatchNo: 30008,
  palletCount: 4,
  palletGroups: [{ pallets: 4, quantity: 500 }],
  lines: [line(90), line(91)],
});

/** Twelve lines, as a busy but ordinary shipment might have, with the standard BOL's facts. */
export const twelveLineBol = despatch({
  ...standardBol,
  despatchNo: 30006,
  palletCount: 24,
  palletGroups: [{ pallets: 24, quantity: 500 }],
  lines: Array.from({ length: 12 }, (_, n) => line(n + 50)),
});

/** Shipped blind on the customer's behalf, to its own customer's named address. */
export const blindBol = despatch({
  despatchNo: 30003,
  invoiceNo: 61236,
  blind: true,
  deliveryAddressId: 503,
  deliveryAddress: {
    ...deliveryAddress,
    id: 503,
    name: "ZZ Fresh Market #14",
    addressLines: ["880 ZZ Main Street"],
    city: "Exampleton",
    region: "BC",
    postcode: "V0X 3C3",
    contactName: "",
    phone: "604-555-0123",
  },
  deliveryMethod: "carrier",
  haulier: "ZZ Couriers",
  // On the BOL's screen; a blind copy leaves out who pays and what it is worth.
  proNumber: "ZZ-PRO-004418",
  freightBillTo: "ZZ Acme Produce Co.",
  declaredValue: 900,
  orderInstructions: [{ orderNo: 52001, text: "Deliver before 10 am." }],
  palletCount: 2,
  deliveryInstructions: "Deliver to the back door.",
  lines: [line(0), line(1), line(4, { customerRef: "" })],
});

/** Blind, and too long for one page: its page footer says "Packing slip", never RL Packaging. */
export const longBlindBol = despatch({
  ...blindBol,
  despatchNo: 30007,
  palletCount: 28,
  lines: Array.from({ length: 30 }, (_, n) => line(n + 70)),
});

/** The plainest BOL: our truck, no invoice yet, to the account's own address, nothing noted. */
export const minimalBol = despatch({
  despatchNo: 30004,
  customerCode: "ZZBETA",
  customerName: "ZZ Beta Bakery",
  invoiceAddress: new PrintedAddress({
    name: "ZZ Beta Bakery",
    lines: ["12 ZZ Bread Lane"],
    city: "Testville",
    region: "BC",
    postcode: "V0X 4D4",
    country: "CA",
    phone: "",
  }),
  lines: [line(5, { woNo: null, pallets: [], palletCount: null })],
});

/** Cancelled: the batch leaves it out. */
export const cancelledBol = despatch({ despatchNo: 30005, status: "cancelled", lines: [line(1)] });

/**
 * A run of BOLs: one tightened, one cancelled, one shrunk, one blind over two pages, one
 * blind on one, one plain.
 */
export const batch = [standardBol, cancelledBol, twelveLineBol, longBlindBol, blindBol, minimalBol];

// Draft BOLs ---------------------------------------------------------------------------------

type DraftLine = DraftDespatch["lines"][number];

const draftLine = (n: number, o: Partial<Mutable<DraftLine>> = {}): DraftLine =>
  ({
    salesOrderLineId: 9500 + n,
    orderNo: 52100 + Math.floor(n / 3),
    lineNo: (n % 3) + 1,
    woNo: n % 4 === 3 ? null : 71400 + n,
    customerPo: `PO-ZZ-${4471 + Math.floor(n / 2)}`,
    partNo: `ZZACME-${String(100 + n).padStart(4, "0")}`,
    customerRef: n % 2 === 0 ? `AC-${2200 + n}` : "",
    description: descriptions[n % descriptions.length],
    dueOn: "2026-12-30",
    callOffId: null,
    callOffSeq: null,
    callOffReference: null,
    unscheduled: false,
    quantity: 2000 + n * 250,
    palletCount: n % 3 === 2 ? null : 2,
    palletGroups: [],
    completeLine: true,
    dropShip: false,
    deliveryRef: "",
    outstanding: 2000 + n * 250,
    inStock: 5000,
    picks: [
      { palletId: 88010 + n * 2, quantity: 1500, locationCode: "ZZ-A12" },
      { palletId: 88011 + n * 2, quantity: 500 + n * 250, locationCode: "" },
    ],
    closed: false,
    ...o,
  }) as unknown as DraftLine;

const draft = (o: Partial<Mutable<DraftDespatch>>): DraftDespatch => {
  const lines = (o.lines ?? []) as ReadonlyArray<DraftLine>;
  return {
    draftNo: 812,
    status: "open",
    customerCode: "ZZACME",
    customerName: "ZZ Acme Produce Co.",
    deliveryAddressId: null,
    deliverTo: "",
    despatchDate: "2026-12-30",
    totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
    lineCount: lines.length,
    palletCount: null,
    tripNo: null,
    despatchNo: null,
    createdBy: "Sam Shipper",
    createdAt: new Date("2026-12-29T16:00:00Z"),
    printedAt: null,
    printedBy: null,
    moveOrdersToAddress: false,
    narrative: "",
    haulier: "",
    blind: false,
    deliveryTerms: {},
    grossWeight: null,
    netWeight: null,
    volume: null,
    palletGroups: [],
    driverNote: "",
    notifyBeforeShipping: false,
    invoiceBeforeShipping: false,
    cancelReason: "",
    closedAt: null,
    deliveryAddress: null,
    invoiceAddress,
    deliveryInstructions: "",
    orderInstructions: [],
    carrierDetails: {},
    lines,
    ...o,
  } as unknown as DraftDespatch;
};

/** A draft on a trip, with a carrier, instructions over two lines, notes and a drop-ship line. */
export const draftBol = draft({
  draftNo: 812,
  tripNo: 4410,
  haulier: "ZZ Freightways Ltd.",
  deliveryAddressId: 501,
  deliveryAddress,
  deliverTo: deliveryAddress.name,
  deliveryInstructions:
    "Receiving Monday to Friday only.\nBack in at the north gate; check in with security first.",
  narrative: "Load the trays last: they come off first.\nTwo pallets of pads go on top.",
  palletCount: 9,
  orderInstructions: [{ orderNo: 52100, text: "Deliver before 10 am. Tail lift needed." }],
  carrierDetails: { proNumber: "ZZ-PRO-004419", freightClass: "70" },
  lines: [
    draftLine(0, { callOffSeq: 3, callOffId: 1, callOffReference: "WK52" }),
    draftLine(1, { deliveryRef: "ZZ-DOCK-8841" }),
    draftLine(2),
    draftLine(3, { dropShip: true }),
    draftLine(4),
  ],
});

/** Twenty-four lines: too long for the page at full size, so it prints scaled down to fit. */
export const longDraftBol = draft({
  draftNo: 813,
  palletCount: 60,
  lines: Array.from({ length: 24 }, (_, n) =>
    draftLine(n + 10, { callOffSeq: n % 7 === 0 ? 2 : null }),
  ),
});
