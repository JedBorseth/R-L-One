import { OrderAcknowledgement } from "@rl-one/domain";
import * as Schema from "effect/Schema";

/*
 * Made-up acknowledgements (ZZ customers), for looking at the acknowledgement PDF
 * (render-acknowledgement.tsx). Never real data: the repository is public. Between them they
 * show every part the document can print: a PO or the request for one, quotes, a delivery
 * address or none, lines priced each, per 1,000 and as a lot, a line made without invoicing,
 * lines with a PO, reference or ship date of their own, a line for the exact quantity on
 * disposable pallets, a line called off in deliveries, a revised one with what changed, one-time
 * and recurring charges, pallets with and without an estimate, special instructions, enclosed
 * documents, US dollars, prices hidden, a cancelled order, orders long enough to
 * run onto more pages, and words too long for their column.
 */

const decode = Schema.decodeUnknownSync(OrderAcknowledgement);

const address = (
  name: string,
  lines: ReadonlyArray<string>,
  city: string,
  region: string,
  postcode: string,
  extra: { country?: string; phone?: string; contactName?: string } = {},
) => ({
  name,
  lines,
  city,
  region,
  postcode,
  country: extra.country ?? "CA",
  phone: extra.phone ?? "",
  ...(extra.contactName ? { contactName: extra.contactName } : {}),
});

const line = (
  lineNo: number,
  fields: {
    partNo: string;
    description: string;
    quantity: number;
    price: number | null;
    unit?: "each" | "per 1,000" | "lot";
    dueOn?: string;
    customerRef?: string;
    customerPo?: string;
    deliveryRef?: string;
    shipTo?: ReturnType<typeof address>;
    quoteDescription?: string;
    palletPrice?: number | null;
    palletQty?: number | null;
    orderType?: string;
    exactQty?: boolean;
    disposablePallets?: boolean;
    callOffs?: ReadonlyArray<{ seq: number; dueOn: string; quantity: number; reference: string }>;
  },
) => {
  const unit = fields.unit ?? "each";
  const per = unit === "each" ? 1 : unit === "per 1,000" ? 1000 : 0;
  const value =
    fields.price === null
      ? null
      : per === 0
        ? fields.price
        : Math.round(((fields.quantity * fields.price) / per) * 100) / 100;
  return {
    lineNo,
    partNo: fields.partNo,
    description: fields.description,
    customerRef: fields.customerRef ?? "",
    customerPo: fields.customerPo ?? "",
    quoteDescription: fields.quoteDescription ?? "",
    quantity: fields.quantity,
    price: fields.price,
    priceUnitCode: unit === "each" ? "EA" : unit === "per 1,000" ? "M" : "LOT",
    priceUnitText: unit,
    lineValue: fields.orderType === "works_only" ? null : value,
    palletPrice: fields.palletPrice ?? null,
    palletQty: fields.palletQty ?? null,
    orderType: fields.orderType ?? "sales_and_works",
    dueOn: fields.dueOn ?? "2027-01-15",
    deliveryRef: fields.deliveryRef ?? "",
    shipTo: fields.shipTo ?? null,
    callOffs: fields.callOffs ?? [],
    exactQty: fields.exactQty ?? false,
    disposablePallets: fields.disposablePallets ?? false,
  };
};

const common = {
  status: "open",
  revision: 0,
  changes: [],
  ackSentAt: null,
  ackSentBy: null,
  changedSinceSent: false,
  overUnderPct: 10,
  documents: [],
  charges: [],
  specialInstructions: "",
  orderedBy: "",
};

/** Everything at once, in Canadian dollars. */
export const fullAck = decode({
  ...common,
  orderNo: 48213,
  orderDate: "2026-12-29",
  customerCode: "ZZFRESH",
  customerName: "ZZ Fresh Farms Ltd.",
  invoiceAddress: address(
    "ZZ Fresh Farms Ltd.",
    ["Accounts Payable", "1200 Example Road, Unit 4"],
    "Abbotsford",
    "BC",
    "V2T 0Z0",
    { phone: "604-555-0100" },
  ),
  deliveryAddress: address(
    "ZZ Fresh Farms – Packing Shed 2",
    ["31000 Sample Avenue"],
    "Mission",
    "BC",
    "V2V 0Z0",
    { contactName: "Receiving dock", phone: "604-555-0199" },
  ),
  customerPo: "ZZ-PO-77120",
  orderedBy: "ZZ Pat Buyer",
  quoteNos: ["CPP0412", "CPP0418"],
  shipBy: "2027-01-12",
  paymentTerms: "Net 30 days",
  currencyCode: "CAD",
  specialInstructions:
    "Deliver between 7 am and 2 pm only.\nCall the receiving dock 30 minutes before arrival; no deliveries on Fridays.",
  lines: [
    line(1, {
      partNo: "ZZFRESH-001",
      description: "RSC 16 × 12 × 10 32ECT C kraft, 2-colour print, berry flat",
      quantity: 5000,
      price: 1.2345,
      dueOn: "2027-01-12",
      customerRef: "BERRY-FLAT-A",
      deliveryRef: "ZZ-DOCK-8841",
      quoteDescription: "RSC 16 x 12 x 10 C 32ECT Kraft (quoted)",
      palletPrice: 12,
      palletQty: 750,
      exactQty: true,
      disposablePallets: true,
    }),
    line(2, {
      partNo: "ZZFRESH-014",
      description: "Die-cut tray 12 × 8 × 3 B white mottled",
      quantity: 25000,
      price: 412.5,
      unit: "per 1,000",
      dueOn: "2027-01-19",
      customerPo: "ZZ-PO-77121",
      deliveryRef: "ZZ-DOCK-7",
      callOffs: [
        { seq: 1, dueOn: "2027-01-19", quantity: 10000, reference: "ZZ-REL-1" },
        { seq: 2, dueOn: "2027-02-16", quantity: 15000, reference: "" },
      ],
      palletPrice: 14,
    }),
    line(3, {
      partNo: "ZZFRESH-PAD",
      description: "Layer pads 39 × 47 C kraft",
      quantity: 1200,
      price: 950,
      unit: "lot",
      dueOn: "2027-01-12",
    }),
  ],
  charges: [
    {
      chargeType: null,
      id: 901,
      description: "Print plates, 2 colours",
      value: 640,
      recurring: false,
      invoiced: false,
    },
    {
      chargeType: null,
      id: 902,
      description: "Cutting die",
      value: 1150,
      recurring: false,
      invoiced: false,
    },
  ],
  documents: [
    { lineNos: [1, 2], reference: "ZZ-SPEC-BERRY-REV-C", url: "", notes: "" },
    { lineNos: [3], reference: "ZZ-PALLET-PATTERN-7", url: "", notes: "" },
  ],
  total: 6171.25 + 10312.5 + 950 + 640 + 1150,
});

/** US dollars, no PO yet, no quote, no delivery address, a recurring charge, a works-only line. */
export const usdNoPoAck = decode({
  ...common,
  orderNo: 48214,
  orderDate: "2026-12-30",
  customerCode: "ZZWEST",
  customerName: "ZZ Westcoast Imports Inc.",
  invoiceAddress: address(
    "ZZ Westcoast Imports Inc.",
    ["400 Placeholder Way", "Suite 210"],
    "Bellingham",
    "WA",
    "98225",
    { country: "US" },
  ),
  deliveryAddress: null,
  customerPo: "",
  quoteNos: [],
  shipBy: "2027-01-20",
  paymentTerms: "",
  currencyCode: "USD",
  overUnderPct: 7.5,
  lines: [
    line(1, {
      partNo: "ZZWEST-100",
      description: "HSC 24 × 18 × 18 44ECT BC double wall",
      quantity: 800,
      price: 3.415,
      dueOn: "2027-01-20",
    }),
    line(2, {
      partNo: "ZZWEST-101",
      description: "Convert customer-supplied sheets: slot and glue",
      quantity: 2000,
      price: null,
      orderType: "works_only",
      dueOn: "2027-01-27",
    }),
  ],
  charges: [
    {
      chargeType: null,
      id: 903,
      description: "Freight to Bellingham",
      value: 185,
      recurring: true,
      invoiced: false,
    },
  ],
  total: 2732,
});

/** As staff without `prices.view` see it: prices, amounts and the total blank. */
export const pricesHiddenAck = decode({
  ...common,
  orderNo: 48215,
  orderDate: "2026-12-30",
  customerCode: "ZZBAKE",
  customerName: "ZZ Bakery Co.",
  invoiceAddress: address("ZZ Bakery Co.", ["55 Test Street"], "Langley", "BC", "V3A 0Z0"),
  deliveryAddress: null,
  customerPo: "ZZB-2231",
  quoteNos: ["CPP0420"],
  shipBy: "2027-01-08",
  paymentTerms: "Net 15 days",
  currencyCode: "CAD",
  lines: [
    line(1, {
      partNo: "ZZBAKE-CAKE10",
      description: "Cake box 10 × 10 × 5 white SBS window",
      quantity: 3000,
      price: null,
      dueOn: "2027-01-08",
      palletPrice: 12,
      palletQty: 1000,
    }),
  ],
  charges: [
    {
      chargeType: null,
      id: 904,
      description: "Window patch tooling",
      value: null,
      recurring: false,
      invoiced: false,
    },
  ],
  total: null,
});

/** Cancelled: its lines as they were, nothing to pay, no ship date. */
export const cancelledAck = decode({
  ...common,
  status: "cancelled",
  orderNo: 48216,
  orderDate: "2026-12-31",
  customerCode: "ZZGONE",
  customerName: "ZZ Discontinued Goods",
  invoiceAddress: address(
    "ZZ Discontinued Goods",
    ["9 Nowhere Lane"],
    "Chilliwack",
    "BC",
    "V2P 0Z0",
  ),
  deliveryAddress: null,
  customerPo: "ZZ-CANCEL-1",
  quoteNos: [],
  shipBy: null,
  paymentTerms: "Net 30 days",
  currencyCode: "CAD",
  lines: [
    line(1, {
      partNo: "ZZGONE-1",
      description: "RSC 10 × 10 × 10 32ECT C kraft",
      quantity: 2000,
      price: 0.95,
      palletPrice: 12,
      palletQty: 500,
    }),
  ],
  charges: [
    {
      chargeType: null,
      id: 906,
      description: "ZZ cutting die",
      value: 400,
      recurring: false,
      invoiced: false,
    },
  ],
  total: 0,
});

const longWords = [
  "Regular slotted container",
  "Half slotted container with full overlap flaps and a perforated tear strip",
  "Die-cut mailer, tuck front, dust flaps, printed one colour inside and two outside",
  "Partition set 4 × 6 cells, 200# test C flute, notched to fit the master carton exactly",
  "Bulk bin octagonal 48 × 40 × 36, triple wall, with cap and base",
];

/** `n` lines, some with long descriptions: more than a page at full size. */
const megaAck = (orderNo: number, n: number, total: number) =>
  decode({
    ...common,
    orderNo,
    orderDate: "2026-12-29",
    customerCode: "ZZMEGA",
    customerName: "ZZ Mega Distribution",
    invoiceAddress: address(
      "ZZ Mega Distribution",
      ["Head Office", "77 Imaginary Boulevard"],
      "Surrey",
      "BC",
      "V3S 0Z0",
    ),
    deliveryAddress: address(
      "ZZ Mega Distribution – DC 3",
      ["2000 Fictional Drive"],
      "Delta",
      "BC",
      "V4G 0Z0",
    ),
    customerPo: "ZZM-PO-555001",
    quoteNos: ["CPP0399"],
    shipBy: "2027-01-11",
    paymentTerms: "Net 45 days",
    currencyCode: "CAD",
    specialInstructions: "Label every pallet with the line number and our order number.",
    lines: Array.from({ length: n }, (_, i) =>
      line(i + 1, {
        partNo: `ZZMEGA-${String(i + 1).padStart(3, "0")}`,
        description: `${longWords[i % longWords.length]} ${10 + i} × ${8 + (i % 5)} × ${6 + (i % 3)}`,
        quantity: 500 * (i + 1),
        price: 0.85 + i * 0.137,
        dueOn: i % 7 === 3 ? "2027-01-25" : "2027-01-11",
        ...(i % 4 === 1 ? { customerRef: `MEGA-REF-${i + 1}` } : {}),
      }),
    ),
    charges: [
      {
        chargeType: null,
        id: 905,
        description: "Print plates",
        value: 420,
        recurring: false,
        invoiced: false,
      },
    ],
    total,
  });

/** Two lines and a charge: the shortest order, one page whatever happens. */
export const twoLineAck = megaAck(48219, 2, 1845);

/** Ten lines: still a short order, so always one page. */
export const tenLineAck = megaAck(48220, 10, 24310);

/** Twelve lines: a little more than a page at full size. */
export const twelveLineAck = megaAck(48218, 12, 31234.5);

/** Thirty lines: far more than a page. */
export const longAck = megaAck(48217, 30, 98765.43);

/** Words with no spaces, longer than any column: they wrap instead of running off. */
export const unbrokenAck = decode({
  ...common,
  orderNo: 48221,
  orderDate: "2026-12-29",
  customerCode: "ZZLONG",
  customerName: "ZZ Long Words",
  invoiceAddress: address("ZZ Long Words", ["1 ZZ Road"], "Abbotsford", "BC", "V2T 0Z0"),
  deliveryAddress: null,
  customerPo: "ZZPO".repeat(15),
  quoteNos: [],
  shipBy: "2027-01-12",
  paymentTerms: "Net 30 days",
  currencyCode: "CAD",
  specialInstructions: "ZZNOTES".repeat(40),
  lines: [
    line(1, {
      partNo: "ZZLONG-1",
      description: "ZZDESCRIPTION".repeat(15),
      quantity: 10,
      price: 2,
    }),
  ],
  total: 20,
});

/** Sent before, and changed since: what changed is at the top. */
export const revisedAck = decode({
  ...Schema.encodeSync(OrderAcknowledgement)(fullAck),
  revision: 2,
  changes: [
    { lineNo: 1, field: "price", what: "RSC", from: 1.5, to: 1.75 },
    { lineNo: 1, field: "quantity", what: "RSC", from: 2000, to: 2500 },
    {
      lineNo: null,
      field: "ship_to",
      what: "",
      from: "ZZ Fresh Farms, 1 Old Road",
      to: "ZZ Fresh Farms – Packing Shed 2, 31000 Sample Avenue, Mission BC",
    },
    { lineNo: null, field: "charge", what: "ZZ cutting die", from: null, to: 250 },
  ],
});

/** Every fixture by the name its files take. */
export const FIXTURES = {
  revised: revisedAck,
  full: fullAck,
  "usd-no-po": usdNoPoAck,
  "prices-hidden": pricesHiddenAck,
  cancelled: cancelledAck,
  "two-lines": twoLineAck,
  "ten-lines": tenLineAck,
  "twelve-lines": twelveLineAck,
  long: longAck,
  unbroken: unbrokenAck,
} as const;
