/**
 * Made-up ZZ purchase orders for looking at the purchase order PDF (render-purchase-order.tsx).
 * Never real data: the repository is public.
 */
import {
  type Attachment,
  type CompanySettings,
  PurchaseOrder,
  Supplier,
  SupplierAddress,
} from "@rl-one/domain";
import * as Schema from "effect/Schema";
import type { PoPdfInput } from "../../src/components/purchasing/pdf/po-pdf-data";

const date = new Date("2026-12-29T17:00:00Z");

const company = {
  name: "RL Packaging",
  addressLines: ["100 ZZ Industrial Way"],
  city: "Abbotsford",
  region: "BC",
  postcode: "V0X 0X0",
  country: "CA",
  phone: "604-555-0100",
  email: "orders@example.com",
} as unknown as CompanySettings;

const supplier = (code: string, name: string, country = "CA") =>
  Schema.decodeUnknownSync(Supplier)({
    code,
    name,
    addressLines: ["2 ZZ Mill Road", "Unit 4"],
    city: country === "CA" ? "Surrey" : "Bellingham",
    region: country === "CA" ? "BC" : "WA",
    country,
    postcode: country === "CA" ? "V0X 1X1" : "98000",
    location: null,
    phone: "604-555-0199",
    fax: "",
    email: "",
    poEmail: "orders@zz-supplier.example",
    currencyCode: country === "CA" ? "CAD" : "USD",
    taxCode: null,
    isOutworker: false,
    boardMinMsf: 0,
    boardSmallOrderPremium: null,
    boardTolerancePct: 0,
    boardLeadDays: null,
    boardCoverWeeks: null,
    boardMaxCoverWeeks: null,
    boardBreaksPerOrder: false,
    buyerCode: null,
    homeImport: "home",
    defaultNominal: "",
    paymentTerms: "",
    mainContactName: null,
    notes: "",
    inactive: false,
    createdAt: date,
    updatedAt: date,
  });

type LineIn = Record<string, unknown> & { readonly priceBasis?: string };

let lineId = 1;
const line = (over: LineIn) => {
  const quantity = (over.quantity as number | undefined) ?? 100;
  const price = over.price === undefined ? 1 : (over.price as number | null);
  const sheetFt2 = over.sheetFt2 as number | undefined;
  const msf = over.priceBasis === "per_msf" && sheetFt2 ? (quantity * sheetFt2) / 1000 : null;
  const tons = over.priceBasis === "per_ton" ? quantity / 2000 : null;
  const gross = price === null ? null : price * (msf ?? tons ?? quantity);
  const discount = (over.discountPct as number | undefined) ?? 0;
  const value = gross === null ? null : Math.round(gross * (1 - discount / 100) * 100) / 100;
  return {
    id: lineId++,
    poNo: 90101,
    lineNo: 1,
    partId: null,
    partNo: null,
    description: "",
    quantity,
    unitCode: "EA",
    price,
    priceBasis: "per_unit",
    sheetFt2: null,
    rollWidthIn: null,
    lbPerMsf: null,
    discountPct: 0,
    dueOn: "2027-01-08",
    expectedOn: "2027-01-08",
    worksOrderNo: null,
    salesOrderLineId: null,
    jobOperationId: null,
    jobOperationSeq: null,
    sentQty: 0,
    receivedQty: 0,
    outstandingQty: quantity,
    status: "open",
    completedAt: null,
    value,
    localPrice: null,
    localValue: null,
    expenseDepartment: "",
    expenseCostCentre: "",
    expenseNominal: "",
    packSize: null,
    supplierRef: "",
    boardCombination: null,
    millScores16ths: [],
    withMillScores: true,
    tooling: null,
    itemNo: null,
    sentItemCode: null,
    ...over,
  };
};

type Line = ReturnType<typeof line>;

const numbered = (lines: ReadonlyArray<Line>) => lines.map((l, i) => ({ ...l, lineNo: i + 1 }));

const total = (lines: ReadonlyArray<Line>) =>
  Math.round(
    lines.filter((l) => l.status !== "cancelled").reduce((s, l) => s + (l.value ?? 0), 0) * 100,
  ) / 100;

const order = (over: Record<string, unknown> & { readonly lines: ReadonlyArray<Line> }) => {
  const poNo = (over.poNo as number | undefined) ?? 90101;
  return Schema.decodeUnknownSync(PurchaseOrder)({
    poNo,
    type: "sundry",
    category: "sundries",
    supplierCode: "ZZSUP",
    supplierName: "ZZ Supplies Ltd",
    supplierAddressId: null,
    deliverTo: "company",
    customerDeliveryAddressId: null,
    customerPo: "",
    salesOrderNo: null,
    orderDate: "2026-12-29",
    currencyCode: "CAD",
    exchangeRate: null,
    notes: "",
    status: "open",
    createdAt: date,
    createdByName: "ZZ Buyer",
    updatedAt: date,
    totalValue: total(over.lines),
    openFollowUps: 0,
    receiptTolerancePct: 0,
    printedAt: null,
    printedByName: null,
    unlockedAt: null,
    unlockedByName: null,
    customerDeliveryAddress: null,
    charges: [],
    receipts: [],
    followUps: [],
    sends: [],
    sendState: null,
    supplierHasAddress: null,
    supplierOrderNo: "",
    supplierRequestNo: null,
    ...over,
    lines: over.lines.map((l) => ({ ...l, poNo })),
  });
};

const singleWall = (top: number, medium: number, bottom: number, flute: string, note = "") => ({
  wall: "single",
  plies: [
    { weightLbs: top, paper: "kraft", flute: null },
    { weightLbs: medium, paper: null, flute },
    { weightLbs: bottom, paper: "kraft", flute: null },
  ],
  note,
});

const boardLine = (over: LineIn & { readonly partNo: string; readonly sheetFt2: number }) =>
  line({ priceBasis: "per_msf", unitCode: "SH", description: over.partNo, price: 612.5, ...over });

const input = (o: Partial<PoPdfInput> & Pick<PoPdfInput, "order">): PoPdfInput => ({
  supplier: supplier(o.order.supplierCode, o.order.supplierName),
  addresses: [],
  company,
  files: [],
  ...o,
});

// A board order for jobs, delivered to our works: combinations, mill scores, load-tag refs.
const boardLines = numbered([
  boardLine({
    partNo: "ECT 32 C-0768x1280",
    sheetFt2: (48 * 80) / 144,
    quantity: 2500,
    worksOrderNo: 40211,
    itemNo: "ZZBOX12",
    sentItemCode: "Z12X",
    boardCombination: singleWall(42, 26, 42, "C"),
    millScores16ths: [94, 470, 94],
    withMillScores: true,
    dueOn: "2027-01-06",
  }),
  boardLine({
    partNo: "ECT 44 BC-0628x1004",
    sheetFt2: (39.25 * 62.75) / 144,
    quantity: 1200,
    worksOrderNo: 40212,
    itemNo: "ZZTRAY7",
    sentItemCode: "Z7Y",
    price: 845.25,
    boardCombination: {
      wall: "double",
      plies: [
        { weightLbs: 56, paper: "kraft", flute: null },
        { weightLbs: 26, paper: null, flute: "B" },
        { weightLbs: 35, paper: "kraft", flute: null },
        { weightLbs: 26, paper: null, flute: "C" },
        { weightLbs: 56, paper: "kraft", flute: null },
      ],
      note: "",
    },
    millScores16ths: [120, 380, 120],
    withMillScores: false,
    dueOn: "2027-01-07",
  }),
  boardLine({
    partNo: "ECT 32 B-0512x0960",
    sheetFt2: (32 * 60) / 144,
    quantity: 4000,
    price: 498,
    dueOn: "2027-01-08",
  }),
  line({ description: "Cancelled line", status: "cancelled" }),
]);

// Board straight to a customer, all one item, in US dollars.
const directLines = numbered([
  boardLine({
    partNo: "ECT 32 C-0752x1148",
    sheetFt2: (47 * 71.75) / 144,
    quantity: 3000,
    itemNo: "ZZMAIL5",
    sentItemCode: "Z5M",
    price: 455.0,
    worksOrderNo: 40230,
    boardCombination: singleWall(35, 23, 35, "C", "White top outside"),
  }),
  boardLine({
    partNo: "ECT 32 C-0752x1148",
    sheetFt2: (47 * 71.75) / 144,
    quantity: 1500,
    itemNo: "ZZMAIL5",
    sentItemCode: "Z5M",
    price: 455.0,
    worksOrderNo: 40231,
    dueOn: "2027-01-15",
  }),
]);

const tooling = (over: Record<string, unknown>) => ({
  kind: "die",
  toolingId: null,
  number: "",
  repair: false,
  dieType: null,
  dieTypeName: null,
  colours: [],
  specNos: [],
  needIds: [],
  charge: null,
  numberUp: 0,
  width16ths: 0,
  length16ths: 0,
  sheetWidth16ths: 0,
  sheetLength16ths: 0,
  board: "",
  drawing: null,
  toolLocation: null,
  matches: null,
  checkNote: "",
  ...over,
});

// Tooling: a new die made to CAD rev B, and plates with colours.
const toolingLines = numbered([
  line({
    description: "Rotary die, RSC with hand holes",
    quantity: 1,
    price: 2850,
    tooling: tooling({
      number: "ZZ-D0412",
      dieType: "rotary",
      dieTypeName: '66" Rotary',
      specNos: ["ZZ0001", "ZZ0002"],
      numberUp: 2,
      width16ths: 1012,
      length16ths: 1680,
      sheetWidth16ths: 1040,
      sheetLength16ths: 1712,
      board: "32ECT C",
      drawing: {
        attachmentId: 1,
        drawing: "cad",
        fileName: "ZZ0001-die.dxf",
        revision: "B",
        approvedAt: date,
        approvedBy: "ZZ Approver",
      },
    }),
  }),
  line({
    description: "Print plates, 2 colour",
    unitCode: "SET",
    quantity: 1,
    price: 640,
    tooling: tooling({
      kind: "plate",
      colours: ["PMS 186 red", "Black"],
      specNos: ["ZZ0001"],
      width16ths: 960,
      length16ths: 1440,
      drawing: {
        attachmentId: 2,
        drawing: "artwork",
        fileName: "ZZ0001-art.pdf",
        revision: "C",
        approvedAt: date,
        approvedBy: "ZZ Approver",
      },
    }),
  }),
]);

const file = (
  id: number,
  fileName: string,
  drawing: "cad" | "artwork" | null,
  revision: string,
  drawingStatus: "current" | "old" | null,
  note = "",
) =>
  ({
    id,
    kind: "purchaseOrder",
    key: "90103",
    fileName,
    contentType: "application/octet-stream",
    sizeBytes: 1000,
    note,
    uploadedBy: null,
    uploadedAt: date,
    updatedBy: null,
    updatedAt: null,
    drawing,
    revision,
    approvedAt: null,
    approvedBy: null,
    drawingStatus,
    poLineId: null,
    copiedFrom: null,
  }) as unknown as Attachment;

const toolingFiles = [
  file(1, "ZZ0001-die.dxf", "cad", "B", "current"),
  file(3, "ZZ0001-die-old.dxf", "cad", "A", "old"),
  file(2, "ZZ0001-art.pdf", "artwork", "C", "current", "Colour proof attached"),
  file(4, "ZZ-die-layout.pdf", null, "", null),
];

// Outwork in US dollars, delivered as arranged. 0.185 a unit prints as today's 0.19.
const outworkLines = numbered([
  line({
    description: "Laminate litho label to sheet",
    quantity: 5000,
    price: 0.185,
    worksOrderNo: 40240,
    supplierRef: "ZZ-Q-118",
  }),
  line({
    description: "Window patch, 4 x 6 in film",
    quantity: 5000,
    price: 0.09,
    worksOrderNo: 40240,
    dueOn: "2027-01-12",
  }),
  line({
    description: "Hand assembly and bundle in 25s",
    quantity: 2400,
    price: 0.12,
    worksOrderNo: 40241,
    dueOn: "2027-01-14",
  }),
]);

const sundryNames = [
  "Stretch film, 18 in x 1500 ft, 80 gauge",
  "Hot melt glue sticks, 11 lb case",
  "Strapping, polypropylene 1/2 in",
  "Pallet, 48 x 40 in, heat treated",
  "Corner board, 2 x 2 x 36 in",
  "Ink, flexo water based, black",
  "Ink, flexo water based, PMS 286 blue",
  "Stitching wire, 20 x 0.030",
  "Anilox roll cleaning service",
  "Safety gloves, cut level A4",
];
const sundry = (count: number, over: (i: number) => LineIn = () => ({})) =>
  numbered(
    Array.from({ length: count }, (_, i) =>
      line({
        description: sundryNames[i % sundryNames.length] ?? "Sundry",
        partNo: i % 3 === 0 ? `ZZ-SUN-${String(100 + i)}` : null,
        quantity: 10 * ((i % 7) + 1),
        unitCode: i % 4 === 0 ? "CS" : "EA",
        price: 3.5 + i * 1.25,
        packSize: i % 5 === 0 ? 12 : null,
        supplierRef: i % 6 === 0 ? `ZZ-${4000 + i}` : "",
        discountPct: i % 9 === 0 ? 5 : 0,
        dueOn: i % 8 === 0 ? null : "2027-01-20",
        ...over(i),
      }),
    ),
  );
const longNotes = [
  "Deliver to door 3 between 7:00 and 14:00, Monday to Friday. Call the shipper 30 minutes before arrival.",
  "All pallets must be heat treated and stamped. Shrink wrap every pallet and label each one with our PO number on two sides.",
  "",
  "Back orders: ship what you have and tell us the date for the rest. Do not substitute any item without written agreement from the buyer.",
  "Invoices go to accounts payable by email; one invoice per delivery, quoting the PO and the line numbers delivered.",
].join("\n");

// A big board order (16 sheets and a roll): the HTML print squeezed it onto one page.
const bigBoardLines = numbered([
  ...Array.from({ length: 16 }, (_, i) =>
    boardLine({
      partNo: `ECT ${i % 2 ? 44 : 32} ${i % 3 ? "C" : "B"}-0${600 + i * 12}x${1000 + i * 20}`,
      sheetFt2: (((600 + i * 12) / 16) * ((1000 + i * 20) / 16)) / 144,
      quantity: 500 + i * 250,
      price: 480 + i * 11.5,
      worksOrderNo: 40300 + i,
      itemNo: `ZZITEM${i + 1}`,
      sentItemCode: `Z${i + 1}M`,
      boardCombination: i % 2 ? singleWall(42, 26, 42, "C") : singleWall(35, 23, 35, "B"),
      millScores16ths: i % 3 === 0 ? [96, 400, 96] : [],
      withMillScores: i % 2 === 0,
      dueOn: `2027-01-${String(6 + (i % 10)).padStart(2, "0")}`,
    }),
  ),
  line({
    partNo: "ROLL-KRAFT-42-87",
    description: "Kraft liner roll, 42 lb, 87 in",
    priceBasis: "per_ton",
    unitCode: "LB",
    quantity: 24000,
    price: 1180,
  }),
]);

/** Each fixture: a name for its file, and the orders it prints (several make a batch). */
export const poFixtures = (): ReadonlyArray<{
  readonly name: string;
  readonly inputs: ReadonlyArray<PoPdfInput>;
}> => {
  const board = input({
    order: order({
      poNo: 90101,
      type: "board",
      category: "raw_material",
      supplierCode: "ZZMILL",
      supplierName: "ZZ Board Mill Inc",
      salesOrderNo: 70158,
      receiptTolerancePct: 10,
      notes: "Pallets no higher than 60 in. Tag every pallet with the load-tag PO number.",
      lines: boardLines,
    }),
  });
  const direct = input({
    order: order({
      poNo: 90102,
      type: "board",
      category: "raw_material",
      supplierCode: "ZZMILLUS",
      supplierName: "ZZ Sheet Plant USA",
      supplierAddressId: 7,
      currencyCode: "USD",
      exchangeRate: 1.36,
      deliverTo: "customer",
      customerDeliveryAddress: {
        name: "ZZ Customer Warehouse",
        lines: ["55 ZZ Distribution Blvd", "Dock 12"],
        city: "Blaine",
        region: "WA",
        postcode: "98000",
        country: "US",
        phone: "",
      },
      customerPo: "ZZ-PO-4471",
      receiptTolerancePct: 5,
      lines: directLines,
    }),
    supplier: supplier("ZZMILLUS", "ZZ Sheet Plant USA", "US"),
    addresses: [
      Schema.decodeUnknownSync(SupplierAddress)({
        id: 7,
        supplierCode: "ZZMILLUS",
        number: 1,
        name: "ZZ Sheet Plant USA, Orders",
        addressLines: ["900 ZZ Corrugator Ave"],
        city: "Bellingham",
        region: "WA",
        country: "US",
        postcode: "98001",
        location: null,
        phone: "360-555-0122",
        active: true,
      }),
    ],
  });
  const toolingPo = input({
    order: order({
      poNo: 90103,
      type: "tooling",
      category: "bought_in",
      supplierCode: "ZZDIE",
      supplierName: "ZZ Steel Rule Dies",
      notes: "Rush: the job runs on Jan 12. Send the die with a sample cut.",
      lines: toolingLines,
    }),
    files: toolingFiles,
  });
  const outwork = input({
    order: order({
      poNo: 90104,
      type: "sundry",
      category: "out_work",
      supplierCode: "ZZOUT",
      supplierName: "ZZ Finishing Co",
      currencyCode: "USD",
      deliverTo: "blank",
      notes: "Collect from our dock on Jan 9; return finished work to the same dock.",
      lines: outworkLines,
    }),
  });
  const long = input({
    order: order({ poNo: 90105, notes: longNotes, lines: sundry(36) }),
  });
  const bigBoard = input({
    order: order({
      poNo: 90106,
      type: "board",
      category: "raw_material",
      supplierCode: "ZZMILL",
      supplierName: "ZZ Board Mill Inc",
      receiptTolerancePct: 10,
      lines: bigBoardLines,
    }),
  });
  const noPrices = input({
    order: order({
      poNo: 90107,
      deliverTo: "customer",
      notes: "Ship to the customer named on the call-off.",
      lines: numbered([
        line({
          description: "Bags, poly 12 x 18 in, 2 mil",
          quantity: 5000,
          packSize: 1000,
          price: null,
        }),
        line({
          description: "Labels, 4 x 6 in thermal",
          quantity: 20,
          unitCode: "RL",
          price: null,
        }),
      ]),
      totalValue: null,
    }),
  });
  const charge = (id: number, description: string, value: number) => ({
    ...{ id, chargeType: null, description, value, nominal: "" },
    ...{ invoiceId: null, invoiceNo: null },
  });
  const sixteen = sundry(16);
  const medium = input({
    order: order({
      poNo: 90108,
      lines: sixteen,
      charges: [charge(1, "ZZ tariff", 120), charge(2, "ZZ freight", 85.5)],
      totalValue: total(sixteen) + 205.5,
    }),
  });
  const shortLongNotes = input({
    order: order({
      poNo: 90109,
      notes: [longNotes, longNotes, longNotes].join("\n\n"),
      lines: sundry(10, () => ({ supplierRef: "ZZ-REF-LONG", packSize: 12 })),
    }),
  });
  return [
    { name: "01-board-works-cad", inputs: [board] },
    { name: "02-board-direct-to-customer-usd", inputs: [direct] },
    { name: "03-tooling-die-and-plates", inputs: [toolingPo] },
    { name: "04-outwork-usd-as-arranged", inputs: [outwork] },
    { name: "05-sundry-36-lines-long-notes", inputs: [long] },
    { name: "06-board-17-lines", inputs: [bigBoard] },
    { name: "07-no-prices-customer-as-arranged", inputs: [noPrices] },
    { name: "08-sundry-16-lines", inputs: [medium] },
    { name: "09-short-10-lines-very-long-notes", inputs: [shortLongNotes] },
    { name: "10-batch-of-three", inputs: [board, bigBoard, direct] },
  ];
};
