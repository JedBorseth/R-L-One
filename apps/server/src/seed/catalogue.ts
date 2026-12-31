/**
 * The made-up master data `pnpm db:seed` loads: reference codes, flutes, machines, styles,
 * board grades, suppliers and customers. Every company is invented; customer and supplier
 * codes start with `ZZ` and are at most 9 characters, so they never collide with the
 * 10-character random codes the tests use. Prices are illustrative only.
 */

import type { SaveFreightZonePayload } from "@rl-one/domain";

// ---- deterministic randomness and dates -------------------------------------------------

/** mulberry32: a small seeded PRNG, so every run produces the same data. */
/** The seed's sign-in (`created_by` on what it makes, and how `--reset` finds it). */
export const seedUserId = "dev-seed";
/** Its work email. */
export const seedUserEmail = "dev-seed@rlpackaging.ca";

export const makeRandom = (seed: number) => {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const between = (min: number, max: number) => min + next() * (max - min);
  const chance = (p: number) => next() < p;
  const pick = <A>(items: ReadonlyArray<A>): A => items[Math.floor(next() * items.length)]!;
  const weighted = <A>(items: ReadonlyArray<A>, weight: (item: A) => number): A => {
    const total = items.reduce((sum, item) => sum + weight(item), 0);
    let roll = next() * total;
    for (const item of items) {
      roll -= weight(item);
      if (roll < 0) return item;
    }
    return items[items.length - 1]!;
  };
  return { next, int, between, chance, pick, weighted };
};
export type Random = ReturnType<typeof makeRandom>;

export const addDays = (day: string, days: number): string => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
export const isWeekend = (day: string) => {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday === 0 || weekday === 6;
};
/** The day itself if it is a weekday, else the following Monday. */
export const weekdayOnOrAfter = (day: string): string => {
  let result = day;
  while (isWeekend(result)) result = addDays(result, 1);
  return result;
};
/** The day itself if it is a weekday, else the Friday before. */
export const weekdayOnOrBefore = (day: string): string => {
  let result = day;
  while (isWeekend(result)) result = addDays(result, -1);
  return result;
};
export const addWorkingDays = (day: string, days: number): string => {
  let result = day;
  let left = days;
  const step = days >= 0 ? 1 : -1;
  while (left !== 0) {
    result = addDays(result, step);
    if (!isWeekend(result)) left -= step;
  }
  return result;
};
/** The earlier of two ISO days. */
export const earlierDay = (a: string, b: string): string => [a, b].sort()[0]!;
/** The later of two ISO days. */
export const laterDay = (a: string, b: string): string => [a, b].sort()[1]!;

/** A timestamp on `day` at `hour` (UTC, fractional hours allowed). */
export const at = (day: string, hour: number): Date =>
  new Date(Date.parse(`${day}T00:00:00Z`) + Math.round(hour * 3_600_000));

/** Inches to integer sixteenths. */
export const sixteenths = (inches: number) => Math.round(inches * 16);

// ---- reference codes ---------------------------------------------------------------------

export interface SeedReferenceCode {
  readonly kind:
    | "rep"
    | "area"
    | "classification"
    | "market"
    | "sector"
    | "enquiry_source"
    | "lapsed_reason"
    | "lost_reason"
    | "outcome"
    | "delivery_code"
    | "zone"
    | "crm_task_type"
    | "pallet_type"
    | "tax_code"
    | "operation_code"
    | "cost_centre"
    | "reason"
    | "operator"
    | "location"
    | "charge_type"
    | "buyer"
    | "income_account"
    | "supplier_charge";
  readonly code: string;
  readonly description: string;
  readonly attributes?: Record<string, unknown>;
}

const codes = (
  kind: SeedReferenceCode["kind"],
  rows: ReadonlyArray<readonly [string, string, Record<string, unknown>?]>,
): ReadonlyArray<SeedReferenceCode> =>
  rows.map(([code, description, attributes]) => ({
    kind,
    code,
    description,
    ...(attributes ? { attributes } : {}),
  }));

export const REPS = [
  ["R01", "Dana Whitfield"],
  ["R02", "Sam Okafor"],
  ["R03", "Priya Nandakumar"],
] as const;

/** A made-up staff email for a seed rep (CRM tasks are assigned by staff email). */
export const repEmail = (repCode: string | undefined) =>
  `zz-${(repCode ?? "house").toLowerCase()}@rlpackaging.ca`;

/** "Thunder Ridge, ON" as the city, region and country of an address. */
export const place = (cityAndRegion: string) => {
  const [city = "", region = ""] = cityAndRegion.split(", ");
  return { city, region, country: "CA" };
};

export const OPERATORS = ["OP01", "OP02", "OP03", "OP04", "OP05", "OP06", "OP07", "OP08"];

export const referenceCodes: ReadonlyArray<SeedReferenceCode> = [
  ...codes("rep", [...REPS, ["HOUSE", "House account"]]),
  ...codes("area", [
    ["GTA", "Greater Toronto"],
    ["SWO", "Southwestern Ontario"],
    ["EON", "Eastern Ontario"],
    ["NOR", "Northern Ontario"],
    ["QC", "Quebec"],
  ]),
  ...codes("classification", [
    ["A", "Key account", { marginFromPct: 22, marginToPct: 32 }],
    ["B", "Regular account", { marginFromPct: 26, marginToPct: 36 }],
    ["C", "Occasional account", { marginFromPct: 30, marginToPct: 42 }],
  ]),
  ...codes("market", [
    ["FOOD", "Food and beverage"],
    ["AGRI", "Agriculture and produce"],
    ["MFG", "Manufacturing"],
    ["ECOM", "E-commerce"],
    ["RETAIL", "Retail and gifts"],
  ]),
  ...codes("sector", [
    ["IND", "Industrial"],
    ["CONS", "Consumer"],
  ]),
  ...codes("enquiry_source", [
    ["WEB", "Website enquiry"],
    ["REFERRAL", "Referral"],
    ["TRADESHOW", "Trade show"],
    ["COLD", "Cold call"],
  ]),
  ...codes("lapsed_reason", [
    ["PRICE", "Lost on price"],
    ["CLOSED", "Business closed"],
    ["MOVED", "Moved production"],
  ]),
  // The pick list migration 20261220910000_quote_crm.sql starts every database with, plus one.
  ...codes("lost_reason", [
    ["PRICE", "Price"],
    ["LEADTIME", "Lead time"],
    ["QUALITY", "Quality"],
    ["COMPETITOR", "Lost to competitor"],
    ["NONEED", "No longer needed"],
    ["DESIGN", "Customer changed the design"],
    ["OTHER", "Other"],
  ]),
  ...codes("outcome", [
    ["QUOTED", "Quote sent"],
    ["FOLLOWUP", "Follow up later"],
    ["NOTNOW", "No current need"],
  ]),
  ...codes("delivery_code", [
    ["OWN", "Own truck", { price: 0 }],
    ["CARRIER", "Common carrier", { price: 45, priceUnit: "PAL" }],
    ["PICKUP", "Customer pickup", { price: 0 }],
  ]),
  ...codes("zone", [
    ["Z1", "Local (under 50 km)", { price: 30, priceUnit: "PAL" }],
    ["Z2", "Regional (50-200 km)", { price: 55, priceUnit: "PAL" }],
    ["Z3", "Long haul (over 200 km)", { price: 90, priceUnit: "PAL" }],
  ]),
  ...codes("crm_task_type", [
    ["CALL", "Phone call"],
    ["VISIT", "Site visit"],
    ["QUOTE", "Quote follow-up"],
    ["SAMPLE", "Sample follow-up"],
  ]),
  ...codes("pallet_type", [
    ["STD", "48 x 40 standard pallet"],
    ["HALF", "48 x 20 half pallet"],
  ]),
  ...codes("tax_code", [
    ["HST13", "HST 13%", { ratePct: 13 }],
    ["GST5", "GST 5%", { ratePct: 5 }],
    [
      "GSTPST12",
      "GST 5% + PST 7%",
      {
        ratePct: 12,
        components: [
          { name: "GST", ratePct: 5 },
          { name: "PST", ratePct: 7 },
        ],
      },
    ],
    ["EXEMPT", "Zero-rated export", { ratePct: 0 }],
  ]),
  ...codes("operation_code", [
    ["PRINT", "Print, slot and glue"],
    ["SLOT", "Print and slot"],
    ["DIECUT", "Die cut"],
    ["GLUE", "Fold and glue"],
    ["STITCH", "Stitch"],
    ["SLIT", "Slit and score"],
    ["ASSY", "Hand assembly"],
  ]),
  ...codes("cost_centre", [
    ["CONV", "Converting"],
    ["DIE", "Die cutting"],
    ["FIN", "Finishing"],
  ]),
  ...codes("reason", [
    ["SETUP", "Setup waste"],
    ["JAM", "Machine jam"],
    ["BOARD", "Board defect"],
    ["COUNT", "Stock count"],
    ["USED", "Used in production"],
  ]),
  ...codes("operator", [
    ["OP01", "Alex Dubois"],
    ["OP02", "Chris Mbeki"],
    ["OP03", "Jamie Kowalski"],
    ["OP04", "Taylor Nguyen"],
    ["OP05", "Riley Fontaine"],
    ["OP06", "Casey Haddad"],
    ["OP07", "Jesse Lindqvist"],
    ["OP08", "Avery Santos"],
  ]),
  ...codes("location", [
    ["FGBAY", "Finished goods bay"],
    ["BOARD", "Board store"],
    ["STORES", "Consumables store"],
  ]),
  // Made-up accounts: accounting enters the real ones on Setup > Codes. Charge items name no
  // account here (the default applies), as codes are saved concurrently.
  ...codes("income_account", [
    ["SALES", "Product sales", { isDefault: true }],
    ["OTHER", "Other income"],
  ]),
  ...codes("charge_type", [
    ["TOOL", "Tooling", { noCommission: true, quoteCharges: ["tooling"] }],
    ["PLATE", "Print plates", { noCommission: true, quoteCharges: ["plates"] }],
    ["DIE", "Cutting die", { noCommission: true, quoteCharges: ["die"] }],
    ["SETUP", "Set-up", { quoteCharges: ["setup"] }],
    ["FREIGHT", "Freight", { noCommission: true, quoteCharges: ["freight"] }],
    ["ADMIN", "Admin fee", { price: 25, priceUnit: "EAC" }],
  ]),
  // What suppliers bill besides goods, with made-up expense accounts.
  ...codes("supplier_charge", [
    ["FREIGHT", "Freight in", { nominal: "5400" }],
    ["TARIFF", "Tariff or duty", { nominal: "5410" }],
    ["SETUP", "Setup charge", { nominal: "5420" }],
  ]),
  ...codes("buyer", [
    ["BRDBUY", "Board buyer"],
    ["GENBUY", "General purchasing"],
  ]),
];

// ---- estimating master data --------------------------------------------------------------

export const flutes = [
  {
    code: "B",
    description: "B flute (0.125 in)",
    glueFlap16ths: 20,
    thickness16ths: 2,
    stackHeight: 80,
  },
  {
    code: "C",
    description: "C flute (0.1563 in)",
    glueFlap16ths: 20,
    thickness16ths: 3,
    stackHeight: 64,
  },
  {
    code: "E",
    description: "E flute (0.0625 in)",
    glueFlap16ths: 16,
    thickness16ths: 1,
    stackHeight: 140,
  },
  {
    code: "F",
    description: "F flute (0.0313 in)",
    glueFlap16ths: 16,
    thickness16ths: 1,
    stackHeight: 180,
  },
  {
    code: "BC",
    description: "BC double wall",
    glueFlap16ths: 24,
    thickness16ths: 4,
    stackHeight: 40,
  },
  {
    code: "EB",
    description: "EB double wall",
    glueFlap16ths: 24,
    thickness16ths: 3,
    stackHeight: 50,
  },
] as const;

type Capability =
  | "die_cutter"
  | "slotter"
  | "slitter"
  | "gluer"
  | "stitcher"
  | "printer"
  | "case_maker"
  | "assembler";

export interface SeedMachine {
  readonly code: string;
  readonly description: string;
  readonly operationCode: string;
  readonly costCentreCode: string;
  readonly operators: number;
  readonly runSpeed: number;
  readonly setupMinutes: number;
  readonly hoursPerDay: number;
  readonly labourRate: number;
  readonly variableRate: number;
  readonly fixedRate: number;
  readonly boardWastePct: number;
  readonly capabilities: ReadonlyArray<Capability>;
  /** Every seed machine is a row on the planning board, in shop-floor order. */
  readonly isPlanningResource: boolean;
  readonly planningSeq: number;
}

const machine = (
  code: string,
  description: string,
  operationCode: string,
  costCentreCode: string,
  operators: number,
  runSpeed: number,
  setupMinutes: number,
  hoursPerDay: number,
  capabilities: ReadonlyArray<Capability>,
): Omit<SeedMachine, "isPlanningResource" | "planningSeq"> => ({
  code,
  description,
  operationCode,
  costCentreCode,
  operators,
  runSpeed,
  setupMinutes,
  hoursPerDay,
  labourRate: 34,
  variableRate: 18 + operators * 4,
  fixedRate: 22,
  boardWastePct: 3 + operators,
  capabilities,
});

/**
 * A sheet plant: no corrugator, board bought in as sheets. Listed in the order the board shows
 * them, which follows the floor: slitting, printing and converting, die cutting, finishing.
 */
export const machines: ReadonlyArray<SeedMachine> = [
  machine("SLIT1", "Slitter-scorer", "SLIT", "CONV", 1, 3000, 20, 8, ["slitter"]),
  machine("FFG66", "66in 2-colour flexo folder-gluer", "PRINT", "CONV", 3, 6000, 45, 16, [
    "printer",
    "slotter",
    "gluer",
  ]),
  machine("FFG50", "50in 3-colour flexo folder-gluer", "PRINT", "CONV", 3, 7500, 40, 16, [
    "printer",
    "slotter",
    "gluer",
  ]),
  machine("SLOT1", "Printer-slotter", "SLOT", "CONV", 2, 3500, 30, 8, ["printer", "slotter"]),
  machine("RDC66", "66in rotary die cutter", "DIECUT", "DIE", 2, 4500, 60, 16, [
    "die_cutter",
    "printer",
  ]),
  machine("FDC1", "Flatbed die cutter", "DIECUT", "DIE", 2, 1800, 75, 8, ["die_cutter"]),
  machine("GLUE1", "Specialty folder-gluer", "GLUE", "FIN", 2, 8000, 50, 8, ["gluer"]),
  machine("STCH1", "Semi-automatic stitcher", "STITCH", "FIN", 2, 900, 15, 8, ["stitcher"]),
  machine("ASSY1", "Hand assembly bench", "ASSY", "FIN", 2, 400, 10, 8, ["assembler"]),
].map((m, i) => ({ ...m, isPlanningResource: true, planningSeq: (i + 1) * 10 }));

/**
 * Who runs what on day shift, set for this week and next. Eight operators cannot crew every
 * machine at once, so the flatbed, slitter and stitcher are left for the planner to staff.
 */
export const machineCrews: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["FFG66", ["OP01", "OP02"]],
  ["FFG50", ["OP03", "OP04"]],
  ["SLOT1", ["OP06"]],
  ["RDC66", ["OP05"]],
  ["GLUE1", ["OP07"]],
  ["ASSY1", ["OP08"]],
];

export type StyleKey =
  | "RSC_B"
  | "RSC_C"
  | "RSC_E"
  | "RSC_BC"
  | "HSC_C"
  | "CSSC_B"
  | "FOL_C"
  | "MAIL_E"
  | "TRAY_B"
  | "SRP_E"
  | "WRAP_B"
  | "FPF_B"
  | "CRASH_B"
  | "PAD_C"
  | "PART_C"
  | "BIN_BC";

export interface SeedStyle {
  readonly key: StyleKey;
  readonly styleNo: string;
  readonly fluteCode: string;
  readonly description: string;
  readonly route: ReadonlyArray<string>;
  readonly dieCut: boolean;
  readonly twoDimensional?: boolean;
  readonly flapRequired?: boolean;
  readonly closure: "none" | "glue" | "stitch";
  /** Blank length and width in inches from inside length, width and depth. */
  readonly blank: (l: number, w: number, d: number) => readonly [number, number];
  /** Share of this style's specs that are printed, and the most colours its printer runs. */
  readonly printChance: number;
  readonly maxColours: number;
  /** Slotted styles get score lines worked out from the box size. */
  readonly slotted?: boolean;
  readonly minJobValue: number;
}

/** 0201-type blank: four panels and a glue flap, flaps of half the width top and bottom. */
const rscBlank = (l: number, w: number, d: number) => [2 * l + 2 * w + 1.25, w + d + 0.25] as const;

export const styles: ReadonlyArray<SeedStyle> = [
  {
    key: "RSC_B",
    styleNo: "0201",
    fluteCode: "B",
    description: "Regular slotted container",
    route: ["FFG50"],
    dieCut: false,
    flapRequired: true,
    closure: "glue",
    blank: rscBlank,
    printChance: 0.6,
    maxColours: 3,
    slotted: true,
    minJobValue: 250,
  },
  {
    key: "RSC_C",
    styleNo: "0201",
    fluteCode: "C",
    description: "Regular slotted container",
    route: ["FFG66"],
    dieCut: false,
    flapRequired: true,
    closure: "glue",
    blank: rscBlank,
    printChance: 0.6,
    maxColours: 2,
    slotted: true,
    minJobValue: 250,
  },
  {
    key: "RSC_E",
    styleNo: "0201",
    fluteCode: "E",
    description: "Regular slotted container, retail E flute",
    route: ["FFG50"],
    dieCut: false,
    flapRequired: true,
    closure: "glue",
    blank: rscBlank,
    printChance: 0.9,
    maxColours: 3,
    slotted: true,
    minJobValue: 300,
  },
  {
    key: "RSC_BC",
    styleNo: "0201",
    fluteCode: "BC",
    description: "Regular slotted container, double wall",
    route: ["SLOT1", "STCH1"],
    dieCut: false,
    flapRequired: true,
    closure: "stitch",
    blank: rscBlank,
    printChance: 0.4,
    maxColours: 1,
    slotted: true,
    minJobValue: 350,
  },
  {
    key: "HSC_C",
    styleNo: "0200",
    fluteCode: "C",
    description: "Half slotted container (open top)",
    route: ["FFG66"],
    dieCut: false,
    flapRequired: true,
    closure: "glue",
    blank: (l, w, d) => [2 * l + 2 * w + 1.25, d + w / 2 + 0.25],
    printChance: 0.4,
    maxColours: 2,
    minJobValue: 250,
  },
  {
    key: "CSSC_B",
    styleNo: "0204",
    fluteCode: "B",
    description: "Centre special slotted container",
    route: ["FFG50"],
    dieCut: false,
    flapRequired: true,
    closure: "glue",
    blank: (l, w, d) => [2 * l + 2 * w + 1.25, d + l + 0.25],
    printChance: 0.6,
    maxColours: 3,
    minJobValue: 300,
  },
  {
    key: "FOL_C",
    styleNo: "0203",
    fluteCode: "C",
    description: "Full overlap container",
    route: ["FFG66"],
    dieCut: false,
    flapRequired: true,
    closure: "glue",
    blank: (l, w, d) => [2 * l + 2 * w + 1.25, d + 2 * w],
    printChance: 0.6,
    maxColours: 2,
    minJobValue: 300,
  },
  {
    key: "MAIL_E",
    styleNo: "0427",
    fluteCode: "E",
    description: "Die-cut roll-end mailer",
    route: ["FDC1"],
    dieCut: true,
    closure: "none",
    blank: (l, w, d) => [l + 4 * d + 1, 2 * w + 3 * d],
    printChance: 0.7,
    maxColours: 2,
    minJobValue: 300,
  },
  {
    key: "TRAY_B",
    styleNo: "0422",
    fluteCode: "B",
    description: "Die-cut produce tray",
    route: ["RDC66"],
    dieCut: true,
    closure: "none",
    blank: (l, w, d) => [l + 2 * d + 1, w + 2 * d + 1],
    printChance: 0.6,
    maxColours: 2,
    minJobValue: 300,
  },
  {
    key: "SRP_E",
    styleNo: "SRP",
    fluteCode: "E",
    description: "Shelf-ready display tray with tear-off front",
    route: ["RDC66", "GLUE1"],
    dieCut: true,
    closure: "glue",
    blank: (l, w, d) => [l + 2 * d + 1.5, w + 2 * d + 1],
    printChance: 1,
    maxColours: 2,
    minJobValue: 400,
  },
  {
    key: "WRAP_B",
    styleNo: "WRAP",
    fluteCode: "B",
    description: "Wrap-around case blank for bottles and cans",
    route: ["RDC66"],
    dieCut: true,
    closure: "none",
    blank: (l, w, d) => [2 * l + 2 * d + 1.5, 2 * w + 0.5],
    printChance: 1,
    maxColours: 2,
    minJobValue: 350,
  },
  {
    key: "FPF_B",
    styleNo: "FPF",
    fluteCode: "B",
    description: "Five-panel folder for long, flat goods",
    route: ["RDC66"],
    dieCut: true,
    closure: "none",
    blank: (l, w, d) => [2 * w + 2 * d + 1.5, l + 2 * d],
    printChance: 0.3,
    maxColours: 1,
    minJobValue: 300,
  },
  {
    key: "CRASH_B",
    styleNo: "0711",
    fluteCode: "B",
    description: "Crash-lock bottom carton",
    route: ["RDC66", "GLUE1"],
    dieCut: true,
    closure: "glue",
    blank: (l, w, d) => [2 * l + 2 * w + 1.25, d + 1.5 * w],
    printChance: 0.9,
    maxColours: 2,
    minJobValue: 400,
  },
  {
    key: "PAD_C",
    styleNo: "PAD",
    fluteCode: "C",
    description: "Pad / layer sheet",
    route: ["SLIT1"],
    dieCut: false,
    twoDimensional: true,
    closure: "none",
    blank: (l, w) => [l, w],
    printChance: 0,
    maxColours: 0,
    minJobValue: 150,
  },
  {
    key: "PART_C",
    styleNo: "PART",
    fluteCode: "C",
    description: "Slotted partition set (cell dividers)",
    route: ["SLIT1", "ASSY1"],
    dieCut: false,
    twoDimensional: true,
    closure: "none",
    blank: (l, _w, d) => [l, d],
    printChance: 0,
    maxColours: 0,
    minJobValue: 250,
  },
  {
    key: "BIN_BC",
    styleNo: "BIN",
    fluteCode: "BC",
    description: "Heavy-duty bulk bin, double wall",
    route: ["FDC1", "STCH1"],
    dieCut: true,
    flapRequired: true,
    closure: "stitch",
    blank: (l, w, d) => [2 * l + 2 * w + 1.75, d + w],
    printChance: 0.3,
    maxColours: 1,
    minJobValue: 600,
  },
];

export interface SeedMaterial {
  readonly grade: string;
  readonly fluteCode: string;
  readonly description: string;
  readonly lbsPerMsf: number;
  /** Illustrative base price per 1000 ft². */
  readonly pricePerMsf: number;
  readonly suppliers: ReadonlyArray<string>;
}

export const materials: ReadonlyArray<SeedMaterial> = [
  {
    grade: "ECT29 B",
    fluteCode: "B",
    description: "29 ECT B flute kraft",
    lbsPerMsf: 66,
    pricePerMsf: 105,
    suppliers: ["ZZLAKEBRD"],
  },
  {
    grade: "ECT32 B",
    fluteCode: "B",
    description: "32 ECT B flute kraft",
    lbsPerMsf: 72,
    pricePerMsf: 112,
    suppliers: ["ZZLAKEBRD", "ZZPINEMIL"],
  },
  {
    grade: "ECT32 C",
    fluteCode: "C",
    description: "32 ECT C flute kraft",
    lbsPerMsf: 76,
    pricePerMsf: 118,
    suppliers: ["ZZPINEMIL", "ZZLAKEBRD"],
  },
  {
    grade: "ECT44 C",
    fluteCode: "C",
    description: "44 ECT C flute kraft",
    lbsPerMsf: 94,
    pricePerMsf: 142,
    suppliers: ["ZZPINEMIL"],
  },
  {
    grade: "ECT40 C KW",
    fluteCode: "C",
    description: "40 ECT C flute, white top",
    lbsPerMsf: 88,
    pricePerMsf: 138,
    suppliers: ["ZZNORGATE"],
  },
  {
    grade: "200# C",
    fluteCode: "C",
    description: "200 lb test C flute",
    lbsPerMsf: 90,
    pricePerMsf: 121,
    suppliers: ["ZZNORGATE", "ZZPINEMIL"],
  },
  {
    grade: "ECT32 E",
    fluteCode: "E",
    description: "32 ECT E flute, white top",
    lbsPerMsf: 68,
    pricePerMsf: 126,
    suppliers: ["ZZLAKEBRD"],
  },
  {
    grade: "ECT48 BC",
    fluteCode: "BC",
    description: "48 ECT BC double wall",
    lbsPerMsf: 128,
    pricePerMsf: 178,
    suppliers: ["ZZPINEMIL", "ZZNORGATE"],
  },
  {
    grade: "ECT61 BC",
    fluteCode: "BC",
    description: "61 ECT BC double wall",
    lbsPerMsf: 152,
    pricePerMsf: 214,
    suppliers: ["ZZNORGATE"],
  },
  {
    grade: "275# BC",
    fluteCode: "BC",
    description: "275 lb test BC double wall",
    lbsPerMsf: 140,
    pricePerMsf: 189,
    suppliers: ["ZZNORGATE"],
  },
];

/**
 * Stock sheet sizes kept on the floor (inches). Usage decides levels at run time. The first
 * size of each grade is the one seeded specs cut from; the smaller sizes after the first five
 * give the quote editor's Stock sheets card a choice (keep each inside its grade's first size,
 * so the specs' random draws stay the same).
 */
export const stockBoards = [
  { grade: "ECT32 C", deckle: 48, chop: 96, location: "BOARD" },
  { grade: "ECT32 B", deckle: 42, chop: 84, location: "BOARD" },
  { grade: "ECT44 C", deckle: 60, chop: 96, location: "BOARD" },
  { grade: "ECT48 BC", deckle: 54, chop: 96, location: "BOARD" },
  { grade: "ECT32 E", deckle: 36, chop: 60, location: "BOARD" },
  { grade: "ECT32 C", deckle: 42.25, chop: 51.5, location: "BOARD" },
  { grade: "ECT32 C", deckle: 38.5, chop: 60.25, location: "BOARD" },
  { grade: "ECT32 C", deckle: 40, chop: 60, location: "BOARD" },
  { grade: "ECT32 B", deckle: 36, chop: 48, location: "BOARD" },
  { grade: "ECT48 BC", deckle: 45, chop: 67, location: "BOARD" },
] as const;

/** Consumables kept in stores: usage per month (units), price each, the supplier. */
export const sundries = [
  {
    partNo: "SUN-STRETCH18",
    description: "Stretch film 18in x 1500ft roll",
    monthlyUse: 60,
    price: 24.5,
    supplier: "ZZWRAPCO",
    minStock: 40,
  },
  {
    partNo: "SUN-TAPE48",
    description: "Packing tape 48mm x 100m",
    monthlyUse: 140,
    price: 2.1,
    supplier: "ZZWRAPCO",
    minStock: 120,
  },
  {
    partNo: "SUN-PALLET4840",
    description: "Pallet 48 x 40 heat treated",
    monthlyUse: 320,
    price: 13.75,
    supplier: "ZZCEDARPL",
    minStock: 250,
  },
  {
    partNo: "SUN-PVA20",
    description: "PVA case adhesive, 20 L pail",
    monthlyUse: 9,
    price: 86,
    supplier: "ZZBONDFST",
    minStock: 8,
  },
  {
    partNo: "SUN-INKBLK",
    description: "Black flexo ink, 20 kg pail",
    monthlyUse: 7,
    price: 142,
    supplier: "ZZINKWRX",
    minStock: 6,
  },
  {
    partNo: "SUN-STRAP12",
    description: "Poly strapping 1/2in coil",
    monthlyUse: 18,
    price: 48,
    supplier: "ZZWRAPCO",
    minStock: 12,
  },
] as const;

// ---- accounts ----------------------------------------------------------------------------

export interface SeedSupplier {
  readonly code: string;
  readonly name: string;
  readonly city: string;
  readonly postcode: string;
  readonly phone: string;
  readonly isOutworker?: boolean;
  readonly notes: string;
  readonly contact: readonly [string, string, string];
}

export const suppliers: ReadonlyArray<SeedSupplier> = [
  {
    code: "ZZPINEMIL",
    name: "Pinecrest Containerboard Mills",
    city: "Thunder Ridge, ON",
    postcode: "P7A 0Z1",
    phone: "807-555-0141",
    notes: "Sheet supplier: C and BC grades",
    contact: ["Marchetti", "Lou", "Customer service"],
  },
  {
    code: "ZZLAKEBRD",
    name: "Lakeshore Sheet Board",
    city: "Port Alder, ON",
    postcode: "L0K 0Z2",
    phone: "705-555-0178",
    notes: "Sheet supplier: B and E grades",
    contact: ["Osei", "Grace", "Inside sales"],
  },
  {
    code: "ZZNORGATE",
    name: "Northgate Corrugated Sheets",
    city: "Riverbend, QC",
    postcode: "J0B 0Z3",
    phone: "819-555-0122",
    notes: "Double wall and white top",
    contact: ["Pelletier", "Marc", "Account manager"],
  },
  {
    code: "ZZWRAPCO",
    name: "Tightwrap Packaging Supplies",
    city: "Millbrook, ON",
    postcode: "N0B 0Z4",
    phone: "519-555-0190",
    notes: "Stretch film, tape, strapping",
    contact: ["Fraser", "Elaine", "Order desk"],
  },
  {
    code: "ZZCEDARPL",
    name: "Cedar Bend Pallet Works",
    city: "Cedar Bend, ON",
    postcode: "N0M 0Z5",
    phone: "519-555-0133",
    notes: "Heat-treated pallets, weekly delivery",
    contact: ["Byrne", "Tom", "Owner"],
  },
  {
    code: "ZZBONDFST",
    name: "Bondfast Adhesives",
    city: "Elmvale Heights, ON",
    postcode: "L0L 0Z6",
    phone: "705-555-0164",
    notes: "Case and carton glues",
    contact: ["Varga", "Ilona", "Technical sales"],
  },
  {
    code: "ZZINKWRX",
    name: "Inkworks Supply Co",
    city: "Stonebridge, ON",
    postcode: "N0E 0Z7",
    phone: "519-555-0117",
    notes: "Water-based flexo inks",
    contact: ["Achebe", "Kofi", "Colour lab"],
  },
  {
    code: "ZZSHARPDI",
    name: "Sharpline Die Makers",
    city: "Hamlet Falls, ON",
    postcode: "L0R 0Z8",
    phone: "905-555-0152",
    notes: "Rotary and flatbed cutting dies",
    contact: ["Novak", "Petra", "Estimator"],
  },
  {
    code: "ZZCLEARPL",
    name: "Clearview Plate Graphics",
    city: "Hamlet Falls, ON",
    postcode: "L0R 0Z9",
    phone: "905-555-0186",
    notes: "Flexo print plates",
    contact: ["Iqbal", "Sana", "Prepress"],
  },
  {
    code: "ZZHILLFIN",
    name: "Hillside Finishing Services",
    city: "Brookfield, ON",
    postcode: "N0G 0Z1",
    phone: "519-555-0109",
    isOutworker: true,
    notes: "Outworker: hand assembly and kitting",
    contact: ["Gallagher", "Rosa", "Supervisor"],
  },
];

export interface SeedProduct {
  readonly name: string;
  readonly style: StyleKey;
  /** Inside dimensions in inches (depth 0 for pads). */
  readonly size: readonly [number, number, number];
  /** A partition's cells along its length and across its width. */
  readonly cells?: readonly [number, number];
  /** Days after the window starts before the item is first ordered (new products). */
  readonly introDay?: number;
  /** Not ordered: a quote that is pending, unapproved or lost. */
  readonly quote?: "pending" | "unapproved" | "dead";
}

export interface SeedCustomer {
  readonly code: string;
  readonly name: string;
  readonly city: string;
  readonly postcode: string;
  readonly phone: string;
  readonly market: string;
  readonly sector: "IND" | "CONS";
  readonly area: string;
  readonly rep: string;
  readonly classification: "A" | "B" | "C";
  readonly tax: "HST13" | "GST5" | "EXEMPT";
  readonly zone: "Z1" | "Z2" | "Z3";
  readonly delivery: "OWN" | "CARRIER" | "PICKUP";
  readonly creditLimit: number;
  /** Relative order volume. 0 = never orders (prospects). */
  readonly volume: number;
  /** First and last day (offset into the 12-month window) the customer orders. */
  readonly startDay?: number;
  readonly endDay?: number;
  /** Applied after the order history is loaded. */
  readonly finalCreditStatus?:
    | "refer"
    | "limit_exceeded"
    | "pro_forma"
    | "new_or_closed"
    | "on_stop";
  readonly inactive?: boolean;
  readonly prospect?: boolean;
  readonly secondAddress?: string;
  readonly products: ReadonlyArray<SeedProduct>;
}

export const customers: ReadonlyArray<SeedCustomer> = [
  {
    code: "ZZNORTHWD",
    name: "Northwind Produce Co",
    city: "Leamington Flats, ON",
    postcode: "N8H 0A1",
    phone: "519-555-0201",
    market: "AGRI",
    sector: "IND",
    area: "SWO",
    rep: "R01",
    classification: "A",
    tax: "HST13",
    zone: "Z2",
    delivery: "OWN",
    creditLimit: 120000,
    volume: 10,
    secondAddress: "Greenhouse 4 loading dock",
    products: [
      { name: "Tomato shipper 25 lb", style: "TRAY_B", size: [19.5, 13, 5] },
      { name: "Pepper carton 11 lb", style: "RSC_C", size: [19, 12, 6.5] },
      { name: "Cucumber case 12 ct", style: "FOL_C", size: [17, 11, 5] },
      { name: "Mini cucumber tray", style: "TRAY_B", size: [15.5, 11.5, 4], introDay: 140 },
      { name: "Tomato shelf-ready tray", style: "SRP_E", size: [15.5, 11.5, 3.5], introDay: 180 },
    ],
  },
  {
    code: "ZZMAPLERG",
    name: "Maple Ridge Brewing",
    city: "Hollow Creek, ON",
    postcode: "N2A 0A2",
    phone: "519-555-0202",
    market: "FOOD",
    sector: "CONS",
    area: "SWO",
    rep: "R01",
    classification: "A",
    tax: "HST13",
    zone: "Z1",
    delivery: "OWN",
    creditLimit: 80000,
    volume: 8,
    products: [
      { name: "24 x 355 mL can tray", style: "TRAY_B", size: [16, 10.75, 2.5] },
      { name: "12 x 473 mL shipper", style: "RSC_B", size: [10.5, 8, 6.5] },
      { name: "6 x 355 mL can wrap", style: "WRAP_B", size: [8, 5.5, 4.75] },
      {
        name: "Mixed pack display carton",
        style: "CRASH_B",
        size: [10.5, 7.25, 5.25],
        introDay: 200,
      },
      { name: "Seasonal gift box", style: "MAIL_E", size: [12, 9, 4], quote: "pending" },
    ],
  },
  {
    code: "ZZSUNFLD",
    name: "Sunfield Orchards",
    city: "Applewood, ON",
    postcode: "L0R 0A3",
    phone: "905-555-0203",
    market: "AGRI",
    sector: "IND",
    area: "SWO",
    rep: "R02",
    classification: "A",
    tax: "HST13",
    zone: "Z2",
    delivery: "CARRIER",
    creditLimit: 90000,
    volume: 7,
    products: [
      { name: "Apple bushel carton", style: "FOL_C", size: [19.5, 12.5, 11] },
      { name: "Peach 2-layer tray", style: "TRAY_B", size: [19.5, 12, 4.5] },
      { name: "Bin divider pad", style: "PAD_C", size: [46, 38, 0] },
      {
        name: "Apple cell partition 80 ct",
        style: "PART_C",
        size: [18.5, 11.75, 10.5],
        cells: [5, 4],
      },
    ],
  },
  {
    code: "ZZGRANITE",
    name: "Granite Peak Hardware Supply",
    city: "Stoney Point, ON",
    postcode: "L9T 0A4",
    phone: "905-555-0204",
    market: "MFG",
    sector: "IND",
    area: "GTA",
    rep: "R02",
    classification: "A",
    tax: "HST13",
    zone: "Z1",
    delivery: "OWN",
    creditLimit: 75000,
    volume: 6,
    secondAddress: "Distribution centre",
    products: [
      { name: "Fastener master case", style: "RSC_BC", size: [16, 12, 10] },
      { name: "Tool kit shipper", style: "RSC_C", size: [22, 14, 8] },
      { name: "Hinge retail carton", style: "CRASH_B", size: [7, 5, 3] },
      { name: "Bulk hardware bin", style: "BIN_BC", size: [24, 20, 24], introDay: 90 },
    ],
  },
  {
    code: "ZZIRONWD",
    name: "Ironwood Fasteners Ltd",
    city: "Forge Valley, ON",
    postcode: "N3H 0A5",
    phone: "519-555-0205",
    market: "MFG",
    sector: "IND",
    area: "SWO",
    rep: "R03",
    classification: "B",
    tax: "HST13",
    zone: "Z2",
    delivery: "CARRIER",
    creditLimit: 50000,
    volume: 5,
    products: [
      { name: "Bolt bulk carton 50 lb", style: "RSC_BC", size: [14, 10, 8] },
      { name: "Small parts box", style: "RSC_C", size: [12, 9, 6] },
      { name: "Heavy-duty layer pad", style: "PAD_C", size: [40, 32, 0] },
      { name: "Bolt tote, open top", style: "HSC_C", size: [16, 11, 8] },
    ],
  },
  {
    code: "ZZTIMBERL",
    name: "Timberline Furniture Makers",
    city: "Birchwood, ON",
    postcode: "K0K 0A6",
    phone: "613-555-0206",
    market: "MFG",
    sector: "CONS",
    area: "EON",
    rep: "R03",
    classification: "B",
    tax: "HST13",
    zone: "Z3",
    delivery: "CARRIER",
    creditLimit: 45000,
    volume: 4,
    products: [
      { name: "Side table carton", style: "RSC_BC", size: [30, 24, 8] },
      { name: "Chair kit shipper", style: "FOL_C", size: [36, 22, 10] },
      { name: "Corner protector pad", style: "PAD_C", size: [24, 18, 0] },
      { name: "Tabletop folder", style: "FPF_B", size: [36, 24, 2] },
    ],
  },
  {
    code: "ZZHARBOR",
    name: "Harbourlight Seafoods",
    city: "Gull Harbour, ON",
    postcode: "N0P 0A7",
    phone: "519-555-0207",
    market: "FOOD",
    sector: "IND",
    area: "SWO",
    rep: "R01",
    classification: "B",
    tax: "HST13",
    zone: "Z2",
    delivery: "OWN",
    creditLimit: 40000,
    volume: 4,
    products: [
      { name: "Frozen fillet master case", style: "RSC_C", size: [18, 12, 8] },
      { name: "Smoked fish gift box", style: "MAIL_E", size: [11, 7, 2.5] },
      { name: "Whole fish tote", style: "BIN_BC", size: [24, 16, 18] },
    ],
  },
  {
    code: "ZZCOPPERK",
    name: "Copper Kettle Bakery",
    city: "Hollow Creek, ON",
    postcode: "N2A 0A8",
    phone: "519-555-0208",
    market: "FOOD",
    sector: "CONS",
    area: "SWO",
    rep: "R02",
    classification: "B",
    tax: "HST13",
    zone: "Z1",
    delivery: "OWN",
    creditLimit: 30000,
    volume: 4,
    products: [
      { name: "Bread tray shipper", style: "TRAY_B", size: [24, 16, 5] },
      { name: "Cookie retail carton", style: "CRASH_B", size: [8, 3, 9] },
      { name: "Bulk flour case", style: "RSC_C", size: [16, 11, 10] },
      { name: "Pastry box", style: "RSC_E", size: [10, 10, 4], introDay: 60 },
    ],
  },
  {
    code: "ZZQUILLPR",
    name: "Quill & Press Stationery",
    city: "Lantern Hill, ON",
    postcode: "M9W 0A9",
    phone: "416-555-0209",
    market: "ECOM",
    sector: "CONS",
    area: "GTA",
    rep: "R03",
    classification: "B",
    tax: "HST13",
    zone: "Z1",
    delivery: "CARRIER",
    creditLimit: 25000,
    volume: 3,
    products: [
      { name: "Notebook mailer", style: "MAIL_E", size: [10, 7.5, 2] },
      { name: "Planner gift box", style: "MAIL_E", size: [12, 9.5, 3], introDay: 230 },
      { name: "Art print folder", style: "FPF_B", size: [24, 18, 1] },
    ],
  },
  {
    code: "ZZFOXGLOV",
    name: "Foxglove Botanicals",
    city: "Meadowvale Heights, ON",
    postcode: "L5N 0B1",
    phone: "905-555-0210",
    market: "RETAIL",
    sector: "CONS",
    area: "GTA",
    rep: "R01",
    classification: "B",
    tax: "HST13",
    zone: "Z1",
    delivery: "CARRIER",
    creditLimit: 20000,
    volume: 3,
    products: [
      { name: "Soap bar shipper", style: "RSC_B", size: [12, 8, 6] },
      { name: "Gift set mailer", style: "MAIL_E", size: [9, 9, 3.5] },
      { name: "Soap shelf-ready tray", style: "SRP_E", size: [12, 8, 3] },
      { name: "Candle 6-pack carton", style: "RSC_B", size: [11, 7.5, 4.5], quote: "unapproved" },
    ],
  },
  {
    code: "ZZPRAIRIE",
    name: "Prairie Gold Honey",
    city: "Wheatland, MB",
    postcode: "R0G 0B2",
    phone: "204-555-0211",
    market: "FOOD",
    sector: "CONS",
    area: "NOR",
    rep: "HOUSE",
    classification: "C",
    tax: "GST5",
    zone: "Z3",
    delivery: "CARRIER",
    creditLimit: 15000,
    volume: 2,
    products: [
      { name: "12 x 500 g jar shipper", style: "RSC_C", size: [13, 10, 6] },
      { name: "Comb honey display tray", style: "SRP_E", size: [14, 10, 3] },
      { name: "Honey bear retail carton", style: "RSC_E", size: [9, 6, 7] },
    ],
  },
  {
    code: "ZZORCHARD",
    name: "Old Orchard Cider House",
    city: "Applewood, ON",
    postcode: "L0R 0B3",
    phone: "905-555-0212",
    market: "FOOD",
    sector: "CONS",
    area: "SWO",
    rep: "R02",
    classification: "C",
    tax: "HST13",
    zone: "Z2",
    delivery: "PICKUP",
    creditLimit: 15000,
    volume: 2,
    products: [
      { name: "6 x 750 mL bottle shipper", style: "RSC_C", size: [10, 7, 12.5] },
      { name: "Cider 4-pack carrier", style: "CRASH_B", size: [5.5, 5.5, 6] },
      { name: "Bottle cell partition 6 ct", style: "PART_C", size: [9.5, 6.5, 12], cells: [3, 2] },
    ],
  },
  {
    code: "ZZBRIGHTW",
    name: "Brightwater Bottling",
    city: "Clearbrook, ON",
    postcode: "N0B 0B4",
    phone: "519-555-0213",
    market: "FOOD",
    sector: "IND",
    area: "SWO",
    rep: "R01",
    classification: "B",
    tax: "HST13",
    zone: "Z2",
    delivery: "OWN",
    creditLimit: 35000,
    volume: 4,
    startDay: 250,
    products: [
      { name: "24 x 500 mL water tray", style: "TRAY_B", size: [16, 10.5, 3] },
      { name: "Bulk cap carton", style: "RSC_C", size: [18, 12, 12] },
      { name: "12 x 500 mL bottle wrap", style: "WRAP_B", size: [11, 8, 8] },
    ],
  },
  {
    code: "ZZSILVERB",
    name: "Silverbirch Electronics",
    city: "Lantern Hill, ON",
    postcode: "M9W 0B5",
    phone: "416-555-0214",
    market: "MFG",
    sector: "IND",
    area: "GTA",
    rep: "R03",
    classification: "B",
    tax: "HST13",
    zone: "Z1",
    delivery: "CARRIER",
    creditLimit: 30000,
    volume: 3,
    startDay: 210,
    products: [
      { name: "Router retail box", style: "MAIL_E", size: [11, 8, 3] },
      { name: "Power supply master case", style: "RSC_C", size: [20, 14, 10] },
      { name: "Cable kit carton", style: "RSC_E", size: [8, 6, 3] },
    ],
  },
  {
    code: "ZZRIVERST",
    name: "Riverstone Pet Supply",
    city: "Brookfield, ON",
    postcode: "N0G 0B6",
    phone: "519-555-0215",
    market: "ECOM",
    sector: "CONS",
    area: "SWO",
    rep: "R02",
    classification: "C",
    tax: "HST13",
    zone: "Z2",
    delivery: "CARRIER",
    creditLimit: 12000,
    volume: 3,
    startDay: 160,
    finalCreditStatus: "refer",
    products: [
      { name: "Pet food bag shipper", style: "RSC_C", size: [20, 14, 6] },
      { name: "Treat box mailer", style: "MAIL_E", size: [8, 6, 3] },
      { name: "Kibble bag carton", style: "CSSC_B", size: [18, 12, 10] },
    ],
  },
  {
    code: "ZZPOLARIS",
    name: "Polaris Outdoor Gear",
    city: "Pinecrest Falls, ON",
    postcode: "P1H 0B7",
    phone: "705-555-0216",
    market: "ECOM",
    sector: "CONS",
    area: "NOR",
    rep: "R03",
    classification: "B",
    tax: "HST13",
    zone: "Z3",
    delivery: "CARRIER",
    creditLimit: 25000,
    volume: 4,
    startDay: 120,
    finalCreditStatus: "limit_exceeded",
    products: [
      { name: "Tent shipper", style: "RSC_C", size: [26, 10, 10] },
      { name: "Sleeping bag box", style: "RSC_B", size: [16, 12, 12] },
      { name: "Accessory mailer", style: "MAIL_E", size: [10, 8, 2.5] },
      { name: "Cooler shipper", style: "CSSC_B", size: [22, 15, 14], introDay: 150 },
    ],
  },
  {
    code: "ZZCEDARLN",
    name: "Cedar Lane Ceramics",
    city: "Kilnsby, ON",
    postcode: "K0L 0B8",
    phone: "705-555-0217",
    market: "RETAIL",
    sector: "CONS",
    area: "EON",
    rep: "R01",
    classification: "C",
    tax: "HST13",
    zone: "Z3",
    delivery: "CARRIER",
    creditLimit: 8000,
    volume: 2,
    finalCreditStatus: "pro_forma",
    products: [
      { name: "Mug 4-pack carton", style: "RSC_BC", size: [9, 9, 5] },
      { name: "Vase shipper", style: "RSC_BC", size: [10, 10, 16] },
      { name: "Mug cell partition", style: "PART_C", size: [9, 9, 5], cells: [2, 2] },
    ],
  },
  {
    code: "ZZMEADOW",
    name: "Meadowbrook Dairy",
    city: "Clover Corners, ON",
    postcode: "N0K 0B9",
    phone: "519-555-0218",
    market: "FOOD",
    sector: "IND",
    area: "SWO",
    rep: "R02",
    classification: "A",
    tax: "HST13",
    zone: "Z2",
    delivery: "OWN",
    creditLimit: 60000,
    volume: 5,
    products: [
      { name: "Yogurt tray 12 x 650 g", style: "TRAY_B", size: [15.5, 11.5, 4] },
      { name: "Cheese block master case", style: "RSC_C", size: [16, 12, 7] },
      { name: "Butter case 36 x 454 g", style: "RSC_B", size: [15, 10, 6] },
      { name: "Crate liner, open top", style: "HSC_C", size: [13, 13, 11] },
    ],
  },
  {
    code: "ZZKESTREL",
    name: "Kestrel Auto Parts",
    city: "Forge Valley, ON",
    postcode: "N3H 0C1",
    phone: "519-555-0219",
    market: "MFG",
    sector: "IND",
    area: "SWO",
    rep: "R03",
    classification: "B",
    tax: "HST13",
    zone: "Z2",
    delivery: "CARRIER",
    creditLimit: 30000,
    volume: 3,
    finalCreditStatus: "on_stop",
    endDay: 330,
    products: [
      { name: "Brake rotor box", style: "RSC_BC", size: [14, 14, 4] },
      { name: "Filter carton", style: "RSC_B", size: [6, 6, 8] },
      { name: "Exhaust pipe folder", style: "FPF_B", size: [48, 6, 4] },
    ],
  },
  {
    code: "ZZGLACIER",
    name: "Glacier Bay Ice Co",
    city: "Frostburg, ON",
    postcode: "P0A 0C2",
    phone: "705-555-0220",
    market: "FOOD",
    sector: "CONS",
    area: "NOR",
    rep: "HOUSE",
    classification: "C",
    tax: "HST13",
    zone: "Z3",
    delivery: "CARRIER",
    creditLimit: 10000,
    volume: 2,
    products: [
      { name: "Ice bag master case", style: "RSC_C", size: [20, 13, 9] },
      { name: "Cooler pack shipper", style: "RSC_B", size: [14, 10, 8], quote: "dead" },
    ],
  },
  {
    code: "ZZDUSTYTR",
    name: "Dusty Trail Saddlery",
    city: "Ranchview, AB",
    postcode: "T0L 0C3",
    phone: "403-555-0221",
    market: "RETAIL",
    sector: "CONS",
    area: "NOR",
    rep: "HOUSE",
    classification: "C",
    tax: "GST5",
    zone: "Z3",
    delivery: "CARRIER",
    creditLimit: 5000,
    volume: 2,
    endDay: 120,
    inactive: true,
    products: [
      { name: "Saddle pad carton", style: "RSC_C", size: [30, 24, 6] },
      { name: "Tack accessory box", style: "RSC_B", size: [12, 10, 4] },
    ],
  },
  {
    code: "ZZLANTERN",
    name: "Lantern Bay Gifts",
    city: "Gull Harbour, ON",
    postcode: "N0P 0C4",
    phone: "519-555-0222",
    market: "RETAIL",
    sector: "CONS",
    area: "SWO",
    rep: "R01",
    classification: "C",
    tax: "HST13",
    zone: "Z2",
    delivery: "PICKUP",
    creditLimit: 5000,
    volume: 2,
    endDay: 190,
    finalCreditStatus: "new_or_closed",
    inactive: true,
    products: [
      { name: "Gift box assortment", style: "MAIL_E", size: [10, 10, 4] },
      { name: "Ornament shipper", style: "RSC_B", size: [16, 12, 10] },
      { name: "Ornament cell partition", style: "PART_C", size: [16, 12, 3], cells: [4, 3] },
    ],
  },
  {
    code: "ZZSTARFRT",
    name: "Starfruit Juice Co",
    city: "Clearbrook, ON",
    postcode: "N0B 0C5",
    phone: "519-555-0223",
    market: "FOOD",
    sector: "CONS",
    area: "SWO",
    rep: "R02",
    classification: "B",
    tax: "HST13",
    zone: "Z2",
    delivery: "OWN",
    creditLimit: 0,
    volume: 0,
    prospect: true,
    products: [
      { name: "12 x 1 L juice tray", style: "TRAY_B", size: [16, 12, 3], quote: "pending" },
      { name: "Juice shipper 6 x 1.75 L", style: "RSC_C", size: [14, 10, 11], quote: "unapproved" },
    ],
  },
  {
    code: "ZZOAKHILL",
    name: "Oak Hill Vineyards",
    city: "Vinemount Ridge, ON",
    postcode: "L0R 0C6",
    phone: "905-555-0224",
    market: "FOOD",
    sector: "CONS",
    area: "SWO",
    rep: "R01",
    classification: "B",
    tax: "HST13",
    zone: "Z2",
    delivery: "OWN",
    creditLimit: 0,
    volume: 0,
    prospect: true,
    products: [
      { name: "12-bottle wine shipper", style: "RSC_C", size: [13, 10, 12.5], quote: "pending" },
    ],
  },
  {
    code: "ZZNIMBUS",
    name: "Nimbus Drone Works",
    city: "Lantern Hill, ON",
    postcode: "M9W 0C7",
    phone: "416-555-0225",
    market: "ECOM",
    sector: "CONS",
    area: "GTA",
    rep: "R03",
    classification: "C",
    tax: "HST13",
    zone: "Z1",
    delivery: "CARRIER",
    creditLimit: 0,
    volume: 0,
    prospect: true,
    products: [
      { name: "Drone retail mailer", style: "MAIL_E", size: [14, 10, 4], quote: "pending" },
    ],
  },
];

/**
 * The house account: it owns RL's own generic boxes (stock items), which any customer orders
 * (`features.ts` loads it). Not in `customers`, so it takes no part in the year's trading.
 */
export const houseAccount = {
  code: "ZZSTOCK",
  name: "ZZ Stock Items",
  products: [
    { name: "Plain RSC shipper 12 x 10 x 8", size: [12, 10, 8] },
    { name: "Plain RSC shipper 18 x 12 x 12", size: [18, 12, 12] },
  ],
} as const;

export const customerCodes = [...customers.map((c) => c.code), houseAccount.code];
export const supplierCodes = suppliers.map((s) => s.code);
export const materialGrades = materials.map((m) => m.grade);
export const sundryPartNos = sundries.map((s) => s.partNo);
/** Bought-in kit components the seed makes (a part of kind `other` each). */
export const kitPartNos: ReadonlyArray<string> = ["KIT-PULP12"];

export const FIRST_NAMES = [
  "Avery",
  "Blake",
  "Cameron",
  "Devon",
  "Emerson",
  "Finley",
  "Harper",
  "Kendall",
  "Logan",
  "Marley",
  "Parker",
  "Quinn",
  "Reese",
  "Rowan",
  "Skyler",
  "Tatum",
];
export const LAST_NAMES = [
  "Abernathy",
  "Bellweather",
  "Castellano",
  "Delacroix",
  "Easterbrook",
  "Fairbanks",
  "Greenhalgh",
  "Holloway",
  "Ingersoll",
  "Jessop",
  "Kilbride",
  "Lockhart",
  "Merriweather",
  "Northcott",
  "Ostrander",
  "Pembroke",
];
export const JOB_TITLES = [
  "Purchasing manager",
  "Buyer",
  "Operations manager",
  "Plant manager",
  "Owner",
  "Logistics coordinator",
];
export const COLOURS = ["Black", "PMS 286 blue", "PMS 185 red", "PMS 356 green", "PMS 151 orange"];
export const HAULIERS = ["Own truck", "Rapid Ridge Freight", "Lakeline Transport"];

/** Relative order volume by month (1 = January): quiet January and July, busy autumn. */
export const SEASON = [0, 0.72, 0.8, 0.95, 1.05, 1.1, 1.0, 0.82, 0.95, 1.15, 1.25, 1.3, 0.9];

/** Extra seasonality by market, multiplied with `SEASON`. */
export const marketSeason = (market: string, month: number): number => {
  if (market === "AGRI")
    return [0, 0.5, 0.5, 0.7, 0.9, 1.1, 1.3, 1.5, 1.6, 1.6, 1.3, 0.8, 0.6][month]!;
  if (market === "ECOM" || market === "RETAIL")
    return [0, 0.7, 0.7, 0.8, 0.9, 0.9, 0.9, 0.9, 1.0, 1.2, 1.5, 1.8, 1.4][month]!;
  return 1;
};

/** The freight rate card (Setup › Freight): made-up rates for the demo zones. */
export const freightZones: ReadonlyArray<SaveFreightZonePayload> = [
  {
    zoneCode: "Z1" as SaveFreightZonePayload["zoneCode"],
    ratePer: "pallet",
    minimum: 60,
    cities: ["Port Alder", "Stonebridge"],
    rates: [
      { fromPallets: 1, standard: 30, heavy: 40, rush: 55 },
      { fromPallets: 5, standard: 24, heavy: 34, rush: 48 },
    ],
  },
  {
    zoneCode: "Z2" as SaveFreightZonePayload["zoneCode"],
    ratePer: "pallet",
    minimum: 110,
    cities: ["Millbrook", "Cedar Bend"],
    rates: [
      { fromPallets: 1, standard: 55, heavy: 70, rush: null },
      { fromPallets: 5, standard: 45, heavy: 60, rush: null },
    ],
  },
  {
    zoneCode: "Z3" as SaveFreightZonePayload["zoneCode"],
    ratePer: "trip",
    minimum: 0,
    cities: ["Riverbend"],
    rates: [
      { fromPallets: 1, standard: 320, heavy: null, rush: null },
      { fromPallets: 13, standard: 540, heavy: null, rush: null },
    ],
  },
];
