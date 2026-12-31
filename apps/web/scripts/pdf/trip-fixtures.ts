import {
  type CollectionTrip,
  PrintedAddress,
  type Trip,
  type TripCollection,
  type TripLine,
  type TripPickup,
  type TripSheet,
  type TripSheetItem,
  type TripStopOnTrip,
} from "@rl-one/domain";

/**
 * Made-up trips for the transport paperwork PDFs (render-trips.tsx): every customer, supplier,
 * driver and truck is a ZZ name, every address invented. Never put real data here: the
 * repository is public.
 */

type IsoDate = Trip["tripDate"];
const day = (d: string) => d as IsoDate;
const TRIP_DATE = day("2027-01-06");

const address = (
  name: string,
  lines: ReadonlyArray<string>,
  city: string,
  postcode: string,
  extra: { phone?: string; contactName?: string; region?: string; country?: string } = {},
) =>
  new PrintedAddress({
    name,
    lines: [...lines],
    city,
    region: extra.region ?? "BC",
    postcode,
    country: extra.country ?? "CA",
    phone: extra.phone ?? "",
    ...(extra.contactName ? { contactName: extra.contactName } : {}),
  });

interface StopSpec {
  readonly despatchNo: number;
  readonly customer: string;
  readonly deliverTo: PrintedAddress;
  readonly pallets: number;
  readonly weightLb: number | null;
  readonly arriveAt: string | null;
  readonly pos?: ReadonlyArray<string>;
  readonly window?: string;
  readonly callAhead?: string | true;
  readonly instructions?: string;
  readonly orderInstructions?: TripStopOnTrip["orderInstructions"];
  readonly restrictions?: TripStopOnTrip["restrictions"];
}

const stops = (specs: ReadonlyArray<StopSpec>): Array<TripStopOnTrip> =>
  specs.map((x, i) => ({
    despatchNo: x.despatchNo,
    despatchDate: TRIP_DATE,
    customerCode: `ZZC${String(i + 1).padStart(2, "0")}`,
    customerName: x.customer,
    customerPos: [...(x.pos ?? [])],
    deliverTo: x.deliverTo,
    location: { lat: 49.05 + i / 100, lng: -122.3 - i / 100 },
    deliveryWindow: x.window ?? "any",
    callAhead: x.callAhead !== undefined,
    callAheadNote: typeof x.callAhead === "string" ? x.callAhead : "",
    deliveryInstructions: x.instructions ?? "",
    pallets: x.pallets,
    spots: x.pallets,
    spotsSet: false,
    weightLb: x.weightLb,
    weightEstimated: false,
    calledAt: null,
    delivery: null,
    cameBack: null,
    restrictions: [...(x.restrictions ?? [])],
    orderInstructions: x.orderInstructions ?? [],
    plannedTripNo: null,
    seq: i + 1,
    arriveAt: x.arriveAt,
    legKm: 12 + i * 3,
    lateMinutes: 0,
  }));

const baseTrip = (over: Partial<Trip> & Pick<Trip, "tripNo" | "stops">): Trip => ({
  tripDate: TRIP_DATE,
  status: "planned",
  truckCode: "ZZT1",
  truckName: "ZZ Truck 1 (26 ft)",
  floorSpots: 12,
  stackHigh: 2,
  maxWeightLb: 22000,
  driverCode: "ZZD1",
  driverName: "ZZ Driver Pat",
  departAt: "07:00",
  notes: "",
  lines: [],
  pickups: [],
  spotsUsed: over.stops.reduce((n, x) => n + x.spots, 0),
  weightLb: over.stops.reduce((n, x) => n + (x.weightLb ?? 0), 0),
  weightEstimated: false,
  linesWithoutWeight: 0,
  stopsWithoutWeight: over.stops.filter((x) => x.weightLb === null).length,
  restrictionProblems: [],
  estimate: { leavesAt: "07:00", backAt: "11:45", totalKm: 86, lateStops: 0 },
  dispatchedAt: null,
  doneAt: null,
  ...over,
});

const item = (
  despatchNo: number | null,
  salesOrderLineId: number,
  orderNo: number,
  lineNo: number,
  partNo: string,
  description: string,
  quantity: number,
  pallets: ReadonlyArray<readonly [number, string, number]>,
): TripSheetItem => ({
  despatchNo,
  salesOrderLineId,
  orderNo,
  lineNo,
  partNo,
  description,
  quantity,
  pallets: pallets.map(([palletId, locationCode, q]) => ({ palletId, locationCode, quantity: q })),
});

/* ------------------------------------------------------------------ short trip */

const shortStops = stops([
  {
    despatchNo: 20511,
    customer: "ZZ Valley Produce Ltd",
    deliverTo: address(
      "ZZ Valley Produce Ltd",
      ["31950 ZZ Industrial Way"],
      "Abbotsford",
      "V2T 0A1",
      {
        phone: "604-555-0101",
      },
    ),
    pallets: 4,
    weightLb: 1840,
    arriveAt: "07:40",
    pos: ["ZZ-PO-4471"],
    window: "07:00-11:30",
  },
  {
    despatchNo: 20514,
    customer: "ZZ Coastal Bakery",
    deliverTo: address("ZZ Coastal Bakery", ["Unit 4", "2200 ZZ Lane"], "Langley", "V3A 0B2", {
      contactName: "ZZ Receiver Sam",
      phone: "604-555-0144",
    }),
    pallets: 2,
    weightLb: 760,
    arriveAt: "08:35",
    pos: ["ZZ88120"],
    callAhead: "Call the dock 30 min out",
    restrictions: ["tail_lift"],
  },
  {
    despatchNo: 20519,
    customer: "ZZ Fraser Foods",
    deliverTo: address("ZZ Fraser Foods", ["4410 ZZ Road"], "Chilliwack", "V2R 0C3"),
    pallets: 3,
    weightLb: null,
    arriveAt: "10:05",
    window: "pm",
  },
]);

export const shortTrip: TripSheet = {
  trip: baseTrip({ tripNo: 1041, stops: shortStops }),
  items: [
    item(20511, 9101, 7301, 1, "ZZ-RSC-1210", "RSC 12 x 10 x 8 C-flute kraft", 2400, [
      [5011, "A-01-1", 1200],
      [5012, "A-01-2", 1200],
    ]),
    item(20511, 9102, 7301, 2, "ZZ-PAD-1210", "Pad 12 x 10 single wall", 3000, [
      [5020, "A-02-1", 3000],
    ]),
    item(20514, 9110, 7305, 1, "ZZ-DC-TRAY", "Die-cut bakery tray, white", 1500, [
      [5031, "B-04-1", 750],
      [5032, "B-04-2", 750],
    ]),
    item(20519, 9120, 7310, 1, "ZZ-HSC-2416", "HSC 24 x 16 x 12 BC double wall", 900, [
      [5040, "C-01-1", 300],
      [5041, "C-01-2", 300],
      [5042, "C-01-3", 300],
    ]),
  ],
};

/* ------------------------------------------------------------------ long trip */

const CITIES: ReadonlyArray<readonly [string, string]> = [
  ["Abbotsford", "V2S 0A4"],
  ["Mission", "V2V 0B5"],
  ["Langley", "V1M 0C6"],
  ["Surrey", "V3S 0D7"],
  ["Delta", "V4G 0E8"],
  ["Richmond", "V6V 0F9"],
  ["Burnaby", "V5J 0G1"],
  ["Coquitlam", "V3K 0H2"],
  ["Maple Ridge", "V2X 0J3"],
  ["Chilliwack", "V2P 0K4"],
  ["Aldergrove", "V4W 0L5"],
  ["Hope", "V0X 0M6"],
  ["Agassiz", "V0M 0N7"],
  ["Pitt Meadows", "V3Y 0P8"],
];

const LONG_INSTRUCTIONS = [
  "Use the north gate off ZZ Road, not the main entrance. Back in to door 3; the yard is tight, so check with the security hut before turning in. Pallets no higher than 60 in.",
  "Deliver to the warehouse behind the store. Ring the bell at the side door; if nobody answers, call the number on the BOL and wait. Never leave goods outside.",
  "Receiving closes for lunch 12:00–12:30. Shrink-wrap every pallet; the customer refuses loose cartons.",
];

const longSpecs: Array<StopSpec> = CITIES.map(([city, postcode], i) => ({
  despatchNo: 20600 + i * 3,
  customer: `ZZ Customer ${String.fromCharCode(65 + i)} ${i % 3 === 0 ? "Packaging Distribution Inc" : "Ltd"}`,
  deliverTo: address(
    `ZZ Customer ${String.fromCharCode(65 + i)} ${i % 3 === 0 ? "Packaging Distribution Inc" : "Ltd"}`,
    i % 4 === 1 ? [`Bay ${i + 2}`, `${1000 + i * 37} ZZ Avenue`] : [`${1000 + i * 37} ZZ Avenue`],
    city,
    postcode,
    i % 2 === 0 ? { phone: `604-555-01${String(10 + i)}` } : {},
  ),
  pallets: 1 + (i % 3),
  weightLb: i === 6 ? null : 420 + i * 95,
  arriveAt: `${String(7 + Math.floor((i * 35) / 60)).padStart(2, "0")}:${String((i * 35) % 60).padStart(2, "0")}`,
  pos: i % 3 === 2 ? [`ZZ-${5100 + i}`, `ZZ-${5200 + i}`] : [`ZZ-${5100 + i}`],
  ...(i % 4 === 0 ? { window: "07:00-12:00" } : i % 4 === 2 ? { window: "am" } : {}),
  ...(i % 5 === 1 ? { callAhead: "Call ZZ Receiver 1 hr before arrival" as const } : {}),
  ...(i % 3 === 0 ? { instructions: LONG_INSTRUCTIONS[(i / 3) % 3] } : {}),
  ...(i % 6 === 4 ? { restrictions: ["short_vehicle", "booking_24h"] as const } : {}),
}));

const longStops = stops(longSpecs);

const PARTS = [
  ["ZZ-RSC-1812", "RSC 18 x 12 x 10 C-flute kraft, 2-colour print"],
  ["ZZ-HSC-2020", "HSC 20 x 20 x 14 BC double wall"],
  ["ZZ-DC-MAILER", "Die-cut mailer 12 x 9 x 3, white"],
  ["ZZ-PAD-4840", "Pad 48 x 40 single wall"],
  ["ZZ-PART-0512", "Partition set 5 x 12 cells"],
] as const;

const longItems: Array<TripSheetItem> = longStops.flatMap((stop, i) =>
  Array.from({ length: 1 + (i % 3) }, (_, j) => {
    const [partNo, description] = PARTS[(i + j) % PARTS.length]!;
    const quantity = 500 * (1 + ((i + j) % 4));
    const palletCount = 1 + ((i + j) % 3);
    return item(
      stop.despatchNo,
      9200 + i * 10 + j,
      7400 + i,
      j + 1,
      partNo,
      description,
      quantity,
      Array.from({ length: palletCount }, (_, k) => [
        6000 + i * 10 + j * 3 + k,
        `${"ABCD"[(i + k) % 4]}-${String(1 + ((i + j) % 9)).padStart(2, "0")}-${k + 1}`,
        Math.round(quantity / palletCount),
      ]),
    );
  }),
);

const supplierAddress = address(
  "ZZ Board Mill Supply",
  ["Gate 2", "7700 ZZ Mill Road"],
  "Delta",
  "V4G 1Z1",
  { phone: "604-555-0199", contactName: "ZZ Shipper Lee" },
);

const collection = (
  i: number,
  over: Partial<TripCollection> &
    Pick<TripCollection, "supplierCode" | "supplierName" | "collectFrom">,
): TripCollection => ({
  seq: i,
  poLineId: 8800 + i,
  poNo: 3300 + Math.floor(i / 2),
  lineNo: 1 + (i % 2),
  partNo: null,
  description: "Sheets 48 x 96 C-flute 200#",
  quantity: 2000,
  outstandingQty: 2000,
  receivedQty: 0,
  unitCode: "SH",
  dueOn: TRIP_DATE,
  linkedOrderNo: null,
  customerCode: null,
  customerName: null,
  tripQty: 2000,
  tripQtySet: false,
  collectedQty: null,
  pallets: 2,
  palletsSet: false,
  palletTypes: [],
  areaFt2: null,
  weightLb: null,
  collectionStatus: "ready",
  otherTripNos: [],
  ...over,
});

const pickups: Array<TripPickup> = [
  {
    pickupId: 401,
    kind: "collect",
    afterStops: 4,
    supplierCode: "ZZSUP1",
    supplierName: "ZZ Board Mill Supply",
    supplierAddressId: null,
    collectFrom: supplierAddress,
    location: null,
    description: "",
    notes: "Ask for the sheets staged at door 6.",
    collections: [
      collection(1, {
        supplierCode: "ZZSUP1",
        supplierName: "ZZ Board Mill Supply",
        collectFrom: supplierAddress,
        partNo: "ZZ-SH-4896",
      }),
      collection(2, {
        supplierCode: "ZZSUP1",
        supplierName: "ZZ Board Mill Supply",
        collectFrom: supplierAddress,
        description: "Sheets 40 x 60 B-flute white",
        tripQty: 1200,
        pallets: 1,
      }),
    ],
    pallets: 3,
    weightLb: null,
    doneAt: null,
    arriveAt: "10:10",
    legKm: 9,
  },
  {
    pickupId: 402,
    kind: "pickup",
    afterStops: 9,
    supplierCode: null,
    supplierName: null,
    supplierAddressId: null,
    collectFrom: address("ZZ Fresh Farms", ["5120 ZZ Sideroad"], "Chilliwack", "V2P 1A9"),
    location: null,
    description: "6 empty pallets",
    notes: "",
    collections: [],
    pallets: 6,
    weightLb: null,
    doneAt: null,
    arriveAt: null,
    legKm: null,
  },
  {
    pickupId: 403,
    kind: "dropoff",
    afterStops: 11,
    supplierCode: null,
    supplierName: null,
    supplierAddressId: null,
    collectFrom: address("ZZ Design Studio", ["88 ZZ Street"], "Hope", "V0X 1L0"),
    location: null,
    description: "Sample cartons for approval",
    notes: "Leave with reception; they sign the delivery slip in the envelope.",
    collections: [],
    pallets: 0,
    weightLb: null,
    doneAt: null,
    arriveAt: "12:55",
    legKm: 4,
  },
];

const plannedLines: Array<TripLine> = [
  {
    salesOrderLineId: 9901,
    orderNo: 7520,
    lineNo: 1,
    customerCode: "ZZC03",
    customerName: "ZZ Customer C Ltd",
    customerPo: "ZZ-5302",
    deliverTo: longStops[2]!.deliverTo,
    partNo: "ZZ-RSC-1812",
    description: "RSC 18 x 12 x 10 C-flute kraft, 2-colour print",
    dueOn: TRIP_DATE,
    quantity: 1000,
    pallets: 1,
    weightLb: 640,
    worksOrderNo: 61200,
    specialInstructions: "",
    restrictions: [],
    location: null,
    deliveryWindow: "am",
    appointment: null,
    tags: ["Morning"],
  },
  {
    salesOrderLineId: 9902,
    orderNo: 7524,
    lineNo: 2,
    customerCode: "ZZC08",
    customerName: "ZZ Customer H Ltd",
    customerPo: "ZZ-5307",
    deliverTo: longStops[7]!.deliverTo,
    partNo: "ZZ-PAD-4840",
    description: "Pad 48 x 40 single wall",
    dueOn: TRIP_DATE,
    quantity: 4000,
    pallets: 2,
    weightLb: null,
    worksOrderNo: null,
    specialInstructions: "",
    restrictions: [],
    location: null,
    deliveryWindow: "any",
    appointment: null,
    tags: [],
  },
];

export const longTrip: TripSheet = {
  trip: baseTrip({
    tripNo: 1042,
    status: "dispatched",
    truckCode: "ZZT2",
    truckName: "ZZ Truck 2 (53 ft trailer)",
    floorSpots: 26,
    driverCode: "ZZD2",
    driverName: "ZZ Driver Morgan",
    departAt: "06:30",
    notes: "Fuel up in Hope on the way back.",
    stops: longStops,
    lines: plannedLines,
    pickups,
    estimate: { leavesAt: "06:30", backAt: "15:20", totalKm: 412, lateStops: 1 },
  }),
  items: [
    ...longItems,
    item(
      null,
      9901,
      7520,
      1,
      "ZZ-RSC-1812",
      "RSC 18 x 12 x 10 C-flute kraft, 2-colour print",
      1000,
      [[7001, "WIP-2", 1000]],
    ),
    item(null, 9902, 7524, 2, "ZZ-PAD-4840", "Pad 48 x 40 single wall", 4000, []),
  ],
};

/* ------------------------------------------------------------------ collection trip */

const supplierA = address("ZZ Board Mill Supply", ["7700 ZZ Mill Road"], "Delta", "V4G 1Z1", {
  phone: "604-555-0199",
});
const supplierA2 = address(
  "ZZ Board Mill Supply (Annex)",
  ["7790 ZZ Mill Road", "Door 14"],
  "Delta",
  "V4G 1Z2",
);
const supplierB = address("ZZ Ink & Coatings", ["15 ZZ Crescent"], "Burnaby", "V5J 2K1", {
  contactName: "ZZ Clerk Robin",
  phone: "604-555-0177",
});
const supplierC = address("ZZ Pallet Works", ["3201 ZZ Trail"], "Abbotsford", "V2T 4M1");

export const collectionTrip: CollectionTrip = {
  tripNo: 1043,
  tripDate: TRIP_DATE,
  status: "planned",
  truckCode: "ZZT3",
  truckName: "ZZ Truck 3 (flatdeck)",
  floorSpots: 12,
  stackHigh: 1,
  driverCode: "ZZD3",
  driverName: "ZZ Driver Alex",
  departAt: "13:00",
  notes: "Strap every load; the flatdeck has no sides.",
  collections: [
    collection(1, {
      supplierCode: "ZZSUP1",
      supplierName: "ZZ Board Mill Supply",
      collectFrom: supplierA,
      partNo: "ZZ-SH-4896",
      linkedOrderNo: 7520,
      customerCode: "ZZC03",
      customerName: "ZZ Customer C Ltd",
      palletTypes: [
        { palletTypeCode: "CHEP", description: "CHEP 48 x 40", pallets: 1 },
        { palletTypeCode: "STD", description: "Standard 48 x 40", pallets: 1 },
      ],
    }),
    collection(2, {
      supplierCode: "ZZSUP1",
      supplierName: "ZZ Board Mill Supply",
      collectFrom: supplierA,
      description: "Sheets 40 x 60 B-flute white, printed one side",
      quantity: 3000,
      tripQty: 1500,
      tripQtySet: true,
    }),
    collection(3, {
      supplierCode: "ZZSUP1",
      supplierName: "ZZ Board Mill Supply",
      collectFrom: supplierA2,
      description: "Liner roll 63 in 42#",
      unitCode: "RL",
      quantity: 4,
      tripQty: 4,
      pallets: 4,
    }),
    collection(4, {
      supplierCode: "ZZSUP2",
      supplierName: "ZZ Ink & Coatings",
      collectFrom: supplierB,
      partNo: "ZZ-INK-BLK",
      description: "Flexo ink, black, 20 L pails",
      unitCode: "EA",
      quantity: 12,
      tripQty: 12,
      pallets: 1,
    }),
    collection(5, {
      supplierCode: "ZZSUP3",
      supplierName: "ZZ Pallet Works",
      collectFrom: supplierC,
      description: "Heat-treated pallets 48 x 40",
      unitCode: "EA",
      quantity: 60,
      tripQty: 60,
      pallets: 3,
    }),
  ],
  suppliers: 3,
  pallets: 12,
  areaFt2: 0,
  dispatchedAt: null,
  doneAt: null,
};
