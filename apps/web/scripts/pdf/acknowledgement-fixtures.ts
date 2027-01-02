import { OrderAcknowledgement } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { address } from "./made-up.ts";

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

type Fields = (typeof OrderAcknowledgement)["Encoded"];
type Line = Fields["lines"][number];

/** A line, worth its quantity at its price. */
const line = (
  lineNo: number,
  {
    unit = "each",
    ...fields
  }: Partial<Line> &
    Pick<Line, "partNo" | "description" | "quantity" | "price"> & {
      readonly unit?: "each" | "per 1,000" | "lot";
    },
) => {
  const { price, quantity } = fields;
  const times = { each: quantity, "per 1,000": quantity / 1000, lot: 1 }[unit];
  return {
    lineNo,
    customerRef: "",
    customerPo: "",
    quoteDescription: "",
    priceUnitCode: { each: "EA", "per 1,000": "M", lot: "LOT" }[unit],
    priceUnitText: unit,
    lineValue:
      price === null || fields.orderType === "works_only"
        ? null
        : Math.round(times * price * 100) / 100,
    palletPrice: null,
    palletQty: null,
    orderType: "sales_and_works",
    dueOn: "2027-01-15",
    deliveryRef: "",
    shipTo: null,
    callOffs: [],
    exactQty: false,
    disposablePallets: false,
    ...fields,
  };
};

const charge = (id: number, description: string, value: number | null, recurring = false) => ({
  chargeType: null,
  id,
  description,
  value,
  recurring,
  invoiced: false,
});

/** An order from the customer at `invoiceAddress`, with nothing sent, changed or noted yet. */
const ack = (
  fields: Partial<Omit<Fields, "lines">> & {
    readonly invoiceAddress: ReturnType<typeof address>;
    readonly lines: ReadonlyArray<ReturnType<typeof line>>;
  },
) =>
  decode({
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
    customerName: fields.invoiceAddress.name,
    deliveryAddress: null,
    quoteNos: [],
    paymentTerms: "Net 30 days",
    currencyCode: "CAD",
    ...fields,
  });

/** Everything at once, in Canadian dollars. */
export const fullAck = ack({
  orderNo: 48213,
  orderDate: "2026-12-29",
  customerCode: "ZZFRESH",
  invoiceAddress: address(
    "ZZ Fresh Farms Ltd.",
    ["Accounts Payable", "1200 Example Road, Unit 4"],
    "Abbotsford",
    "V2T 0Z0",
    { phone: "604-555-0100" },
  ),
  deliveryAddress: address(
    "ZZ Fresh Farms – Packing Shed 2",
    ["31000 Sample Avenue"],
    "Mission",
    "V2V 0Z0",
    { contactName: "Receiving dock", phone: "604-555-0199" },
  ),
  customerPo: "ZZ-PO-77120",
  orderedBy: "ZZ Pat Buyer",
  quoteNos: ["CPP0412", "CPP0418"],
  shipBy: "2027-01-12",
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
  charges: [charge(901, "Print plates, 2 colours", 640), charge(902, "Cutting die", 1150)],
  documents: [
    { lineNos: [1, 2], reference: "ZZ-SPEC-BERRY-REV-C", url: "", notes: "" },
    { lineNos: [3], reference: "ZZ-PALLET-PATTERN-7", url: "", notes: "" },
  ],
  total: 6171.25 + 10312.5 + 950 + 640 + 1150,
});

/** US dollars, no PO yet, no quote, no delivery address, a recurring charge, a works-only line. */
export const usdNoPoAck = ack({
  orderNo: 48214,
  orderDate: "2026-12-30",
  customerCode: "ZZWEST",
  invoiceAddress: address(
    "ZZ Westcoast Imports Inc.",
    ["400 Placeholder Way", "Suite 210"],
    "Bellingham",
    "98225",
    { region: "WA", country: "US" },
  ),
  customerPo: "",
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
  charges: [charge(903, "Freight to Bellingham", 185, true)],
  total: 2732,
});

/** As staff without `prices.view` see it: prices, amounts and the total blank. */
export const pricesHiddenAck = ack({
  orderNo: 48215,
  orderDate: "2026-12-30",
  customerCode: "ZZBAKE",
  invoiceAddress: address("ZZ Bakery Co.", ["55 Test Street"], "Langley", "V3A 0Z0"),
  customerPo: "ZZB-2231",
  quoteNos: ["CPP0420"],
  shipBy: "2027-01-08",
  paymentTerms: "Net 15 days",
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
  charges: [charge(904, "Window patch tooling", null)],
  total: null,
});

/** Cancelled: its lines as they were, nothing to pay, no ship date. */
export const cancelledAck = ack({
  status: "cancelled",
  orderNo: 48216,
  orderDate: "2026-12-31",
  customerCode: "ZZGONE",
  invoiceAddress: address("ZZ Discontinued Goods", ["9 Nowhere Lane"], "Chilliwack", "V2P 0Z0"),
  customerPo: "ZZ-CANCEL-1",
  shipBy: null,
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
  charges: [charge(906, "ZZ cutting die", 400)],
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
  ack({
    orderNo,
    orderDate: "2026-12-29",
    customerCode: "ZZMEGA",
    invoiceAddress: address(
      "ZZ Mega Distribution",
      ["Head Office", "77 Imaginary Boulevard"],
      "Surrey",
      "V3S 0Z0",
    ),
    deliveryAddress: address(
      "ZZ Mega Distribution – DC 3",
      ["2000 Fictional Drive"],
      "Delta",
      "V4G 0Z0",
    ),
    customerPo: "ZZM-PO-555001",
    quoteNos: ["CPP0399"],
    shipBy: "2027-01-11",
    paymentTerms: "Net 45 days",
    specialInstructions: "Label every pallet with the line number and our order number.",
    lines: Array.from({ length: n }, (_, i) =>
      line(i + 1, {
        partNo: `ZZMEGA-${String(i + 1).padStart(3, "0")}`,
        description: `${longWords[i % longWords.length]} ${10 + i} × ${8 + (i % 5)} × ${6 + (i % 3)}`,
        quantity: 500 * (i + 1),
        price: 0.85 + i * 0.137,
        dueOn: i % 7 === 3 ? "2027-01-25" : "2027-01-11",
        customerRef: i % 4 === 1 ? `MEGA-REF-${i + 1}` : "",
      }),
    ),
    charges: [charge(905, "Print plates", 420)],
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
export const unbrokenAck = ack({
  orderNo: 48221,
  orderDate: "2026-12-29",
  customerCode: "ZZLONG",
  invoiceAddress: address("ZZ Long Words", ["1 ZZ Road"], "Abbotsford", "V2T 0Z0"),
  customerPo: "ZZPO".repeat(15),
  shipBy: "2027-01-12",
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
