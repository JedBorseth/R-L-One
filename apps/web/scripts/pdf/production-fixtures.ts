/**
 * Made-up jobs for the production paperwork PDFs (render-production.tsx): a plain RSC, a
 * printed box, a laminated box, a die-cut mailer, a pad, a partition, and jobs for pallet
 * labels and production tags. ZZ customers and codes only, never live data: the repository is
 * public. Sizes are in sixteenths of an inch, as the job sheet carries them.
 */
import {
  type IsoDate,
  type ItemFlag,
  JobSheet,
  JobSheetBoard,
  JobSheetBoardOrder,
  JobSheetDocument,
  JobSheetOperation,
  JobSheetSupplierOrder,
  PrintedAddress,
} from "@rl-one/domain";
import type { LabelPallet } from "../../src/components/production/pallet-label-run";

const d = (iso: string) => new Date(`${iso}T17:00:00Z`);
const day = (iso: string) => iso as IsoDate;

type OpFields = ConstructorParameters<typeof JobSheetOperation>[0];
const op = (
  seq: number,
  machineCode: string,
  machineDescription: string,
  operationDescription: string,
  plannedQty: number,
  extra: Partial<OpFields> = {},
) =>
  new JobSheetOperation({
    seq,
    machineCode,
    machineDescription,
    operationCode: null,
    operationDescription,
    plannedOn: day("2027-01-06"),
    plannedQty,
    bookedQty: 0,
    setupMinutes: 30,
    runSpeed: 2000,
    operators: 2,
    estimatedHours: 1,
    completedAt: null,
    outsideProcess: null,
    piece: "outer",
    ...extra,
  });

type BoardFields = ConstructorParameters<typeof JobSheetBoard>[0];
const board = (extra: Partial<BoardFields> = {}) =>
  new JobSheetBoard({
    source: "mill",
    grade: "32 ECT C Kraft",
    fluteCode: "C",
    partNo: null,
    supplierCode: "ZZMILL",
    supplierName: "ZZ Corrugated Mill",
    sheetDeckle16ths: 368,
    sheetChop16ths: 702,
    numberUp: 1,
    sheetsRequired: 1500,
    sheetFt2: 12.47,
    totalFt2: 18705,
    msf: 18.705,
    boardCombination: null,
    ...extra,
  });

const address = (name: string, line: string, city: string) =>
  new PrintedAddress({
    name,
    lines: [line],
    city,
    region: "BC",
    postcode: "V0V 0Z0",
    country: "CA",
    phone: "",
  });

type SheetFields = ConstructorParameters<typeof JobSheet>[0];

const base: SheetFields = {
  woNo: 990101,
  status: "open",
  docketType: "box",
  piecesPerBox: 1,
  secondComponent: null,
  partition: null,
  gaps: [],
  quantity: 1500,
  dueOn: day("2027-01-12"),
  jobSheetPrintedAt: null,
  jobSheetVoidNote: "",
  createdAt: d("2026-12-21"),
  orderNo: 880044,
  lineNo: 1,
  orderDate: day("2026-12-20"),
  customerPo: "ZZ-PO-44721",
  deliveryRef: "",
  orderInstructions: "",
  exactQty: false,
  disposablePallets: false,
  vOnFlats: false,
  customerCode: "ZZACME",
  customerName: "ZZ Acme Produce Ltd.",
  invoiceAddress: address("ZZ Acme Produce Ltd.", "100 Example Road", "Abbotsford"),
  deliveryAddress: null,
  partNo: "ZZACME-RSC12",
  specNo: "ZZ9101",
  versionNo: 2,
  description: "12 x 9 x 13 RSC 32C Kraft",
  customerRef: "ZZ-SHIPPER-12",
  styleNo: "0201",
  styleDescription: "RSC",
  fluteCode: "C",
  styleFluteCode: null,
  length16ths: 192,
  width16ths: 144,
  depth16ths: 208,
  joint: "internal",
  closure: "glue",
  glueFlap16ths: 24,
  blankWidth16ths: 368,
  blankLength16ths: 702,
  numberOutDeckle: 1,
  numberOutChop: 1,
  millScores16ths: [78, 212, 78],
  crossScores16ths: [24, 146, 194, 146, 192],
  dieCut: false,
  dieRef: "",
  dieLocation: null,
  printed: false,
  printMethod: null,
  printRef: "",
  plateLocation: null,
  flagIds: [1],
  colours: [],
  palletTypeCode: "ZZ48",
  palletTypeDescription: "48 × 40 standard",
  palletQty: 250,
  bundled: true,
  bundleQty: 25,
  packing: {
    palletQtyFixed: false,
    labelsPerPallet: 2,
    straps: 2,
    maxPalletHeight16ths: 0,
    overhang: false,
    shrinkWrap: true,
    shroud: "none",
  },
  handHoles: "none",
  board: board(),
  boardOveragePct: 0,
  boardOrders: [
    new JobSheetBoardOrder({
      poNo: 770012,
      lineNo: 1,
      supplierCode: "ZZMILL",
      supplierName: "ZZ Corrugated Mill",
      partNo: null,
      description: "32 ECT C Kraft 23 x 43.875",
      sheetDeckle16ths: 368,
      sheetChop16ths: 702,
      quantity: 1500,
      receivedQty: 0,
      dueOn: day("2027-01-05"),
      status: "open",
    }),
  ],
  supplierOrders: [],
  innerSleeve: null,
  issuedQty: 0,
  operations: [
    op(10, "ZZFFG", "Flexo folder-gluer", "Slot, score and glue", 1500),
    op(20, "ZZBUN", "Bundler", "Bundle and strap", 1500),
  ],
  jobNotes: "",
  specialRequirements: "",
  sample: null,
  sampleNotes: "",
  pallets: [],
  documents: [],
};

const sheet = (extra: Partial<SheetFields>) => new JobSheet({ ...base, ...extra });

export const FLAGS: ReadonlyArray<ItemFlag> = [
  { id: 1, name: "Box", colour: "blue" },
  { id: 2, name: "Printed", colour: "red" },
  { id: 3, name: "Die cut", colour: "purple" },
  { id: 4, name: "Laminated", colour: "teal" },
  { id: 5, name: "Pad", colour: "yellow" },
];

/** The flags `sheet.flagIds` names, as the page resolves them. */
export const flagsOf = (s: JobSheet): ReadonlyArray<ItemFlag> =>
  FLAGS.filter((f) => (s.flagIds ?? []).includes(f.id));

/** A plain RSC, kraft, nothing printed. */
export const plainRsc = sheet({});

/** A printed RSC on white board, with notes and a document to remember: PRINTED on the blank. */
export const printedBox = sheet({
  exactQty: true,
  disposablePallets: true,
  vOnFlats: true,
  woNo: 990102,
  partNo: "ZZBLOOM-MAIL16",
  specNo: "ZZ9102",
  versionNo: 1,
  customerCode: "ZZBLOOM",
  customerName: "ZZ Bloom Florists",
  customerPo: "ZZB-2027-0007",
  customerRef: "ZZ-GIFT-16",
  description: "16 x 12 x 6 RSC 32B White, 2 colour",
  fluteCode: "B",
  length16ths: 256,
  width16ths: 192,
  depth16ths: 96,
  millScores16ths: [98, 100, 98],
  blankWidth16ths: 296,
  crossScores16ths: [22, 194, 258, 194, 256],
  blankLength16ths: 924,
  quantity: 3000,
  printed: true,
  printMethod: "flexo",
  printRef: "ZZP-104",
  plateLocation: "Plate rack A3",
  colours: ["Black", "PMS 186 Red"],
  flagIds: [1, 2],
  board: board({
    grade: "32 ECT B White",
    fluteCode: "B",
    sheetDeckle16ths: 300,
    sheetChop16ths: 924,
    sheetsRequired: 3000,
    msf: 57.75,
  }),
  specialRequirements: "Print registration checked by the supervisor before the run.",
  jobNotes: "Customer collects; keep the first good box as a retained sample.",
  documents: [
    new JobSheetDocument({ reference: "ZZ-ART-104", url: "", notes: "artwork proof v3" }),
  ],
  operations: [
    op(10, "ZZFFG", "Flexo folder-gluer", "Print 2 colours, slot, score and glue", 3000),
    op(20, "ZZBUN", "Bundler", "Bundle and strap", 3000),
  ],
});

/** A laminated box: the outer printed, the inner sleeve worked out from the outer's scores. */
export const laminatedBox = sheet({
  exactQty: true,
  disposablePallets: true,
  vOnFlats: true,
  woNo: 990103,
  docketType: "laminated",
  partNo: "ZZHEAVY-LAM20",
  specNo: "ZZ9103",
  versionNo: 1,
  customerCode: "ZZHEAVY",
  customerName: "ZZ Heavy Parts Inc.",
  customerPo: "ZZH-88120",
  customerRef: "ZZ-CRATE-20",
  description: "20 x 14 x 12 Laminated RSC",
  length16ths: 320,
  width16ths: 224,
  depth16ths: 192,
  millScores16ths: [114, 196, 114],
  blankWidth16ths: 424,
  crossScores16ths: [28, 226, 322, 226, 320],
  blankLength16ths: 1122,
  quantity: 400,
  printed: true,
  printMethod: "flexo",
  printRef: "ZZP-311",
  plateLocation: "Plate rack C1",
  colours: ["Black"],
  flagIds: [1, 4],
  palletQty: 50,
  board: board({ sheetDeckle16ths: 428, sheetChop16ths: 1122, sheetsRequired: 400, msf: 13.33 }),
  innerSleeve: {
    piecesPerBox: 1,
    board: board({
      source: "stock",
      grade: "44 ECT C Kraft",
      partNo: "ECT44 C-0196x1122",
      sheetDeckle16ths: 196,
      sheetChop16ths: 1122,
      sheetsRequired: 400,
      msf: 6.11,
    }),
    blankWidth16ths: 0,
    blankLength16ths: 0,
    crossScores16ths: [],
  },
  operations: [
    op(5, "ZZSAW", "Sheet cutter", "Cut sleeves from stock sheets", 400, { piece: "inner" }),
    op(6, "ZZSCR", "Scorer", "Cross score to match the outer", 400, { piece: "inner" }),
    op(10, "ZZFFG", "Flexo folder-gluer", "Print 1 colour, slot and score", 400),
    op(20, "ZZLAM", "Laminator", "Laminate the sleeve onto the outer", 400),
    op(30, "ZZGLU", "Folder-gluer", "Fold and glue", 400),
  ],
});

/** A die-cut mailer, two out of the sheet. */
export const dieCutMailer = sheet({
  woNo: 990104,
  partNo: "ZZBOOK-MLR9",
  specNo: "ZZ9104",
  versionNo: 3,
  customerCode: "ZZBOOK",
  customerName: "ZZ Bookbinders Co-op",
  customerPo: "ZZBK-1193",
  customerRef: "ZZ-MAILER-9",
  description: "9 x 6 x 2 Die cut mailer 32E",
  styleNo: "0427",
  styleDescription: "Die cut mailer",
  fluteCode: "E",
  length16ths: 144,
  width16ths: 96,
  depth16ths: 32,
  millScores16ths: [],
  crossScores16ths: [],
  blankWidth16ths: 312,
  blankLength16ths: 400,
  numberOutDeckle: 2,
  numberOutChop: 1,
  dieCut: true,
  dieRef: "ZZD-221",
  dieLocation: "Die rack 4, shelf 2",
  quantity: 6000,
  closure: "none",
  flagIds: [3],
  palletQty: 1500,
  bundleQty: 50,
  board: board({
    grade: "32 ECT E Kraft",
    fluteCode: "E",
    source: "stock",
    partNo: "ECT32 E-0640x0400",
    sheetDeckle16ths: 640,
    sheetChop16ths: 400,
    numberUp: 2,
    sheetsRequired: 3000,
    msf: 53.33,
  }),
  boardOveragePct: 3,
  boardOrders: [],
  operations: [
    op(10, "ZZDC1", "Rotary die cutter", "Die cut, 2 out", 3000),
    op(20, "ZZSTR", "Stripping table", "Strip waste", 6000),
    op(30, "ZZBUN", "Bundler", "Bundle 50s", 6000, {
      completedAt: null,
    }),
  ],
});

/** The mailer four out of a sheet with 1″ trim, its die's finished size on the item. */
export const dieCutFourOut = new JobSheet({
  ...dieCutMailer,
  woNo: 990114,
  partNo: "ZZBOOK-MLR9X4",
  numberOutDeckle: 2,
  numberOutChop: 2,
  dieRef: "ZZD-222",
  die: { width16ths: 624, length16ths: 800, numberOutDeckle: 2, numberOutChop: 2 },
  operations: [
    op(10, "ZZDC1", "Rotary die cutter", "Die cut, 4 out", 1500),
    op(20, "ZZSTR", "Stripping table", "Strip waste", 6000),
    op(30, "ZZBUN", "Bundler", "Bundle 50s", 6000),
  ],
  board: board({
    grade: "32 ECT E Kraft",
    fluteCode: "E",
    sheetDeckle16ths: 640,
    sheetChop16ths: 816,
    numberUp: 4,
    sheetsRequired: 1500,
    msf: 37.78,
  }),
});

/** The mailer one out, its die's finished size on the item. */
export const dieCutOneOut = new JobSheet({
  ...dieCutMailer,
  woNo: 990115,
  numberOutDeckle: 1,
  die: { width16ths: 312, length16ths: 400, numberOutDeckle: 1, numberOutChop: 1 },
  board: board({
    grade: "32 ECT E Kraft",
    fluteCode: "E",
    sheetDeckle16ths: 328,
    sheetChop16ths: 416,
    sheetsRequired: 6000,
    msf: 39.48,
  }),
});

/** A die-cut pad, six out, its pieces spaced apart on the die. */
export const dieCutPad = new JobSheet({
  ...dieCutMailer,
  woNo: 990116,
  docketType: "pad_die_cut",
  description: "12 x 10 Die cut pad 32E",
  styleDescription: "Die cut pad",
  length16ths: 192,
  width16ths: 160,
  depth16ths: 0,
  blankWidth16ths: 160,
  blankLength16ths: 192,
  numberOutDeckle: 2,
  numberOutChop: 3,
  die: { width16ths: 328, length16ths: 592, numberOutDeckle: 2, numberOutChop: 3 },
  board: board({
    grade: "32 ECT E Kraft",
    fluteCode: "E",
    sheetDeckle16ths: 344,
    sheetChop16ths: 616,
    numberUp: 6,
    sheetsRequired: 1000,
    msf: 10.22,
  }),
});

/** A laminated die-cut box, four out, printed. */
export const laminatedDieCut = new JobSheet({
  ...laminatedBox,
  woNo: 990117,
  description: "9 x 6 x 2 Laminated die cut mailer",
  length16ths: 144,
  width16ths: 96,
  depth16ths: 32,
  millScores16ths: [],
  crossScores16ths: [],
  blankWidth16ths: 312,
  blankLength16ths: 400,
  numberOutDeckle: 2,
  numberOutChop: 2,
  dieCut: true,
  dieRef: "ZZD-223",
  dieLocation: "Die rack 4, shelf 3",
  die: { width16ths: 624, length16ths: 800, numberOutDeckle: 2, numberOutChop: 2 },
  board: board({
    sheetDeckle16ths: 640,
    sheetChop16ths: 816,
    numberUp: 4,
    sheetsRequired: 100,
    msf: 2.52,
  }),
});

/** A pad (layer sheet), scored once. */
export const padSheet = sheet({
  woNo: 990105,
  docketType: "pad_die_cut",
  partNo: "ZZACME-PAD40",
  specNo: "ZZ9105",
  versionNo: 1,
  description: "47.75 x 39.75 Layer pad 32C",
  styleNo: null,
  styleDescription: "Pad",
  length16ths: 764,
  width16ths: 636,
  depth16ths: 0,
  millScores16ths: [],
  crossScores16ths: [],
  blankWidth16ths: 636,
  blankLength16ths: 764,
  quantity: 800,
  closure: "none",
  joint: "none",
  flagIds: [5],
  palletQty: 400,
  bundled: false,
  board: board({ sheetDeckle16ths: 636, sheetChop16ths: 764, sheetsRequired: 800, msf: 26.97 }),
  boardOrders: [],
  operations: [op(10, "ZZSAW", "Sheet cutter", "Trim to size", 800)],
});

/** A 4 × 3 partition, slotted, pieces together. */
export const partition = sheet({
  woNo: 990106,
  docketType: "partition",
  partNo: "ZZACME-PART43",
  specNo: "ZZ9106",
  versionNo: 1,
  // As long as a quote makes it: the style beside it has to go under it.
  description: "12 cell - 3 x 4 partition (4 x 3 cells), 11.7126 x 8.7299 x 12.5102 in",
  styleNo: "0933",
  styleDescription: "PARTITION SET",
  styleFluteCode: "B",
  length16ths: 188,
  width16ths: 140,
  depth16ths: 200,
  millScores16ths: [],
  crossScores16ths: [],
  blankWidth16ths: 200,
  blankLength16ths: 188,
  quantity: 1500,
  closure: "none",
  flagIds: [],
  bundled: true,
  bundleQty: 100,
  partition: {
    cells: "12 cell - 4 x 3",
    method: "slotted",
    together: false,
    dieTrimIn: 0,
    pieces: [
      { key: "long", label: "Long", perUnit: 2, heightIn: 12.5, lengthIn: 11.75, slots: 3 },
      { key: "short", label: "Short", perUnit: 3, heightIn: 12.5, lengthIn: 8.75, slots: 2 },
    ],
    sheets: [
      {
        key: "long",
        label: "Long",
        widthIn: 25,
        lengthIn: 47,
        up: 8,
        stock: false,
        rollWidthIn: null,
        dieWidthIn: null,
        dieLengthIn: null,
      },
      {
        key: "short",
        label: "Short",
        widthIn: 25,
        lengthIn: 44,
        up: 10,
        stock: false,
        rollWidthIn: null,
        dieWidthIn: null,
        dieLengthIn: null,
      },
    ],
  },
  board: board({ sheetDeckle16ths: 400, sheetChop16ths: 752, sheetsRequired: 375, msf: 7.83 }),
  boardOrders: [],
  operations: [
    op(10, "ZZSLT", "Partition slotter", "Slot long and short pieces", 1500),
    op(20, "ZZASM", "Hand bench", "Assemble partitions", 1500),
  ],
});

const PARTITION_12 = [
  { key: "long", label: "Long pieces", perUnit: 2, slots: 3 },
  { key: "short", label: "Short pieces", perUnit: 3, slots: 2 },
] as const;

/** A slotted partition cut from sheets of whole ones, 4 a sheet. */
export const partitionTogether = sheet({
  ...partition,
  woNo: 990130,
  partNo: "ZZACME-PART12",
  description: "12 cell - 3 x 4 partition (4 x 3 cells), 12 x 10 x 10 in",
  length16ths: 192,
  width16ths: 160,
  depth16ths: 160,
  blankWidth16ths: 160,
  blankLength16ths: 192,
  partition: {
    cells: "12 cell - 4 x 3",
    method: "slotted",
    together: true,
    dieTrimIn: 0,
    pieces: PARTITION_12.map((p) => ({ ...p, heightIn: 10, lengthIn: p.key === "long" ? 12 : 10 })),
    sheets: [
      {
        key: "set",
        label: "Whole partitions",
        widthIn: 40,
        lengthIn: 54,
        up: 4,
        stock: false,
        rollWidthIn: null,
        dieWidthIn: null,
        dieLengthIn: null,
      },
    ],
  },
  board: board({
    sheetDeckle16ths: 640,
    sheetChop16ths: 864,
    numberUp: 4,
    sheetsRequired: 375,
    msf: 5.63,
  }),
});

/** A chipboard partition given in millimetres (400 × 300.5 × 250), die cut 3 whole ones a sheet. */
export const partitionDieCut = sheet({
  ...partitionTogether,
  woNo: 990131,
  partNo: "ZZACME-PARTMM",
  description: "12 cell - 3 x 4 partition (4 x 3 cells), 400 x 300.5 x 250 mm",
  length16ths: 252,
  width16ths: 189,
  depth16ths: 157,
  blankWidth16ths: 157,
  blankLength16ths: 252,
  dieCut: true,
  dieRef: "ZZD-333",
  partition: {
    cells: "12 cell - 4 x 3",
    method: "diecut",
    together: true,
    dieTrimIn: 0.5,
    pieces: PARTITION_12.map((p) => ({
      ...p,
      heightIn: 9.8425,
      lengthIn: p.key === "long" ? 15.748 : 11.831,
    })),
    sheets: [
      {
        key: "set",
        label: "Whole partitions",
        widthIn: 40.37,
        lengthIn: 52.241,
        up: 3,
        stock: false,
        rollWidthIn: null,
        dieWidthIn: 39.37,
        dieLengthIn: 51.241,
      },
    ],
  },
  board: board({
    sheetDeckle16ths: 646,
    sheetChop16ths: 836,
    numberUp: 3,
    sheetsRequired: 500,
    msf: 7.32,
  }),
});

/** An old partition: words and a stand-in size, no piece list and no steps. */
export const partitionNoPieces = sheet({
  woNo: 990120,
  docketType: "partition",
  gaps: ["pieces", "route"],
  partNo: "ZZOLD-PART",
  description: "ZZ partition 31+ cells",
  styleNo: "901",
  styleDescription: "PARTITION",
  length16ths: 34,
  width16ths: 34,
  depth16ths: 0,
  millScores16ths: [],
  crossScores16ths: [],
  blankWidth16ths: 665,
  blankLength16ths: 1260,
  closure: "none",
  flagIds: [],
  board: board({ numberUp: 35, sheetsRequired: 0, msf: 0, totalFt2: 0 }),
  boardOrders: [],
  operations: [],
});

/** An item from the old system with no blank and no board, and a long customer PO. */
export const noBlank = sheet({
  woNo: 990121,
  gaps: ["blank", "board"],
  customerPo: "ZZ-PO-44721 RELEASE 12 OF THE 2027 BLANKET ORDER",
  customerName: "ZZ Northern Packaging and Produce Distributors Ltd.",
  description: "ZZ box with no blank, for the north building's second line, 12 x 9 x 13 inside",
  styleDescription: "REGULAR SLOTTED CARTON WITH A LONG STYLE NAME",
  blankWidth16ths: 0,
  blankLength16ths: 0,
  millScores16ths: [],
  crossScores16ths: [],
  board: null,
  boardOrders: [],
  jobSheetVoidNote:
    "The board was changed after the first copy went to the floor, and the quantity with it: 1,500, not 1,200.",
  jobSheetPrintedAt: d("2026-12-22"),
  palletTypeDescription: "48 × 40 heat treated, new, customer's own, returned with the driver",
});

/** A half-slotted box: flaps on one side, an open top. */
export const halfSlotted = sheet({
  woNo: 990122,
  partNo: "ZZACME-HSC",
  description: "24 x 18 x 12 HSC 32C Kraft",
  styleNo: "200",
  styleDescription: "HSC",
  length16ths: 384,
  width16ths: 288,
  depth16ths: 192,
  blankWidth16ths: 338,
  blankLength16ths: 1374,
  millScores16ths: [146, 192],
  crossScores16ths: [24, 290, 386, 290, 384],
  board: board({ sheetDeckle16ths: 338, sheetChop16ths: 1374 }),
});

/** Two mill scores more than a plain box: a telescoping body with a score across it. */
export const extraScore = sheet({
  woNo: 990123,
  millScores16ths: [78, 106, 106, 78],
});

/** An old pad: "1 × 30" on file, 30 out of a sheet it can't be a strip of. */
export const oldPad = sheet({
  ...padSheet,
  woNo: 990124,
  length16ths: 242,
  width16ths: 190,
  blankWidth16ths: 190,
  blankLength16ths: 242,
  numberOutDeckle: 1,
  numberOutChop: 30,
  millScores16ths: [],
  crossScores16ths: [],
  board: board({ sheetDeckle16ths: 1216, sheetChop16ths: 1280, numberUp: 30, sheetsRequired: 50 }),
});

/** A kit from the old system with no parts on file. */
export const oldKit = sheet({
  woNo: 990125,
  docketType: "pad_die_cut",
  partNo: "ZZOLD-KIT",
  description: "ZZ kit of a box and two pads",
  styleNo: "100",
  styleDescription: "KIT",
  length16ths: 0,
  width16ths: 0,
  depth16ths: 0,
  blankWidth16ths: 0,
  blankLength16ths: 0,
  millScores16ths: [],
  crossScores16ths: [],
  closure: "none",
  board: null,
  boardOrders: [],
});

const layer = (partNo: string) => ({
  partNo,
  description: `${partNo}: 40 x 48 sheet`,
  qtyPerKit: 1,
  requiredQty: 1500,
  boughtIn: false,
  woNos: [990126],
  poNos: [],
  onHandQty: 0,
  locations: [],
});

/** A sheet laminated from three layers: a kit of one item a layer. */
export const threeLayers = sheet({
  woNo: 990126,
  docketType: "laminated",
  partNo: "ZZLAM3",
  description: "ZZ laminated sheet 40 x 48, 3 layers",
  styleNo: null,
  styleDescription: "Custom lamination",
  length16ths: 0,
  width16ths: 0,
  depth16ths: 0,
  blankWidth16ths: 0,
  blankLength16ths: 0,
  millScores16ths: [],
  crossScores16ths: [],
  closure: "none",
  board: null,
  boardOrders: [],
  kitComponents: [layer("ZZLAM3-1"), layer("ZZLAM3-2"), layer("ZZLAM3-3")],
});

/** Every docket kind, printed together: the batch print page. */
export const batch: ReadonlyArray<JobSheet> = [
  plainRsc,
  printedBox,
  dieCutMailer,
  padSheet,
  partition,
];

// ---------------------------------------------------------------------------------------
// Pallet labels and production tags

/** Pallets booked to stock, for labels with long POs and names. */
export const labelSheet = sheet({
  woNo: 990107,
  partNo: "ZZNORTH-RSC24",
  customerCode: "ZZNORTH",
  customerName: "ZZ Northern Cold Storage & Logistics Partnership",
  customerPo: "ZZ-PO-2027-000418-REV-B/BC",
  customerRef: "ZZ-COLD-24",
  description: "24 x 16 x 12 RSC 44C double-wall freezer",
  length16ths: 384,
  width16ths: 256,
  depth16ths: 192,
  quantity: 1240,
  palletQty: 400,
  bundled: true,
  bundleQty: 20,
  deliveryAddress: address(
    "ZZ Northern Cold Storage, Dock 7",
    "4400 Example Industrial Way",
    "Langley",
  ),
  supplierOrders: [
    new JobSheetSupplierOrder({
      poNo: 770455,
      kind: "outwork",
      supplierCode: "ZZPRINT",
      supplierName: "ZZ Outside Print Shop",
      description: "Print 4 colours",
    }),
  ],
});

export const labelPallets: ReadonlyArray<LabelPallet> = [
  { palletId: 55001, partNo: "ZZNORTH-RSC24", quantity: 400, createdAt: d("2026-12-28") },
  { palletId: 55002, partNo: "ZZNORTH-RSC24", quantity: 400, createdAt: d("2026-12-28") },
  { palletId: 55003, partNo: "ZZNORTH-RSC24", quantity: 440, createdAt: d("2026-12-29") },
];

/** A job for production tags: the step it comes off, the next machine, a part pallet last. */
export const tagSheet = new JobSheet({
  ...printedBox,
  woNo: 990108,
  operations: [
    op(10, "ZZFFG", "Flexo folder-gluer", "Print, slot and score", 3000, {
      completedAt: d("2026-12-28"),
      bookedQty: 2980,
    }),
    op(20, "ZZGLU", "Folder-gluer", "Fold and glue", 3000),
    op(30, "ZZBUN", "Bundler", "Bundle and strap", 3000),
  ],
});

/** The mailer whose die is two blanks across though the item says one, with no die cutter. */
export const dieCutWrongOut = new JobSheet({
  ...dieCutOneOut,
  woNo: 990131,
  description: "A long name for a die cut mailer that has to wrap before it meets its own style",
  styleDescription: "Die cut mailer with a long style name too",
  jobSheetPrintedAt: null,
  jobSheetVoidNote:
    "Job sheet printed 12/18/26 is void: quantity changed from 6,000, due date changed from 01/20/27, its steps were added",
  dieCutStep: false,
  die: {
    width16ths: 2 * dieCutOneOut.blankWidth16ths,
    length16ths: dieCutOneOut.blankLength16ths,
    numberOutDeckle: 1,
    numberOutChop: 1,
  },
});

const longNote =
  "Check every pallet against the sample before strapping, keep the print face up and away from the forks, and call the office before running if the board is warped. ".repeat(
    6,
  );

/** Far more than fits: long notes and twelve steps. */
export const dieCutLong = new JobSheet({
  ...dieCutMailer,
  woNo: 990132,
  jobNotes: longNote,
  specialRequirements: longNote,
  operations: Array.from({ length: 12 }, (_, i) =>
    op(10 * (i + 1), "ZZPRESS", "ZZ test press", "", 1000),
  ),
});
