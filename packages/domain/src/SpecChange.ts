import type { SpecDesignPatch } from "./Spec.ts";

/**
 * What a change to an item's design means (docs/departures.md, "An item is edited in place").
 * Any field can be changed on any version of an item that is not archived. The server and the
 * edit window both read from here which changes need a reason on an ordered version, which
 * leave the costing or the route out of date, and which void a printed job sheet.
 */

type Field = keyof SpecDesignPatch;

interface FieldGroup {
  /** As staff read it in a sentence: "size and board changed". */
  readonly label: string;
  readonly fields: ReadonlyArray<Field>;
  /** Changes what is made, or (`price unit`) what a price means: asks for a reason. */
  readonly asks?: true;
  /** Changes what is made. */
  readonly made?: true;
  /** The costing was worked out from it. */
  readonly costing?: true;
  /** The route's steps depend on it. */
  readonly route?: true;
  /** The CAD drawing shows it. */
  readonly cad?: true;
  /** The job sheet prints it. */
  readonly sheet?: true;
  /** Board bought for a job depends on it. */
  readonly board?: true;
}

const MADE = { asks: true, made: true, sheet: true } as const;

const GROUPS: ReadonlyArray<FieldGroup> = [
  {
    label: "size",
    fields: ["length16ths", "width16ths", "depth16ths"],
    ...MADE,
    costing: true,
    cad: true,
  },
  { label: "style", fields: ["styleId"], ...MADE, costing: true, route: true, cad: true },
  {
    label: "board",
    fields: ["supplierMaterialId", "stockBoardPartId", "boardCombination"],
    ...MADE,
    costing: true,
    board: true,
  },
  { label: "joint", fields: ["joint"], ...MADE, costing: true, route: true, cad: true },
  { label: "closure", fields: ["closure"], ...MADE, costing: true, route: true },
  { label: "glue flap", fields: ["glueFlap16ths"], ...MADE, costing: true, cad: true },
  {
    label: "blank",
    fields: ["blankWidth16ths", "blankLength16ths", "blank2Width16ths", "blank2Length16ths"],
    ...MADE,
    costing: true,
    cad: true,
    board: true,
  },
  {
    label: "scores",
    fields: [
      "millScores16ths",
      "crossScores16ths",
      "crossReverseScores",
      "component2MillScores16ths",
      "component2CrossScores16ths",
      "component3MillScores16ths",
      "component3CrossScores16ths",
    ],
    ...MADE,
    cad: true,
  },
  {
    label: "board sheet",
    fields: [
      "numberOutDeckle",
      "numberOutChop",
      "numberOutDeckle2",
      "numberOutChop2",
      "trimDeckle16ths",
      "trimChop16ths",
      "sheetDeckle16ths",
      "sheetChop16ths",
      "sheet2Deckle16ths",
      "sheet2Chop16ths",
      "orderAcross",
      "orderAlong",
      "orderTrimWidth16ths",
      "orderTrimLength16ths",
      "sheetCustom",
    ],
    ...MADE,
    costing: true,
    board: true,
  },
  {
    label: "die",
    fields: ["dieCut", "dieCutType"],
    ...MADE,
    costing: true,
    route: true,
    cad: true,
  },
  { label: "die", fields: ["dieRef", "dieWidth16ths", "dieLength16ths"], ...MADE, cad: true },
  {
    label: "print",
    fields: ["printed", "printMethod", "colours"],
    ...MADE,
    costing: true,
    route: true,
    cad: true,
  },
  { label: "print", fields: ["printRef"], ...MADE, cad: true },
  { label: "hand holes", fields: ["handHoles"], ...MADE, costing: true, route: true, cad: true },
  {
    label: "inner sleeve",
    fields: [
      "innerSleeve",
      "innerSupplierMaterialId",
      "innerStockBoardPartId",
      "innerBlankWidth16ths",
      "innerBlankLength16ths",
      "innerCrossScores16ths",
      "innerPieces",
    ],
    ...MADE,
    costing: true,
    route: true,
    cad: true,
    board: true,
  },
  {
    label: "partition pieces",
    fields: ["partitionPieces", "piecesPerUnit", "pieces2PerUnit"],
    ...MADE,
    costing: true,
    route: true,
    cad: true,
    board: true,
  },
  {
    label: "bought in",
    fields: ["boughtIn", "boughtInType"],
    ...MADE,
    costing: true,
    route: true,
  },
  { label: "price unit", fields: ["priceUnitCode"], asks: true },
  { label: "description", fields: ["description"], sheet: true },
  { label: "customer ref", fields: ["customerRef"], sheet: true },
  { label: "alternate ref", fields: ["altRef"] },
  { label: "classification", fields: ["classificationCode"] },
  { label: "deliver to", fields: ["deliveryAddressId"] },
  { label: "contact", fields: ["contactId"] },
  {
    label: "pallet",
    fields: ["palletTypeCode", "palletQty", "palletQtyFixed"],
    sheet: true,
  },
  { label: "bundles", fields: ["bundled", "bundleQty"], sheet: true },
  {
    label: "packing",
    fields: [
      "labelsPerPallet",
      "straps",
      "maxPalletHeight16ths",
      "overhang",
      "shrinkWrap",
      "shroud",
    ],
    sheet: true,
  },
  { label: "job notes", fields: ["jobNotes", "specialRequirements"], sheet: true },
  { label: "office notes", fields: ["internalNotes", "externalNotes"] },
  // How the window last worked a figure out: never a change of its own.
  { label: "", fields: ["blankManual", "scoresManual", "sheetManual"] },
];

/** What changed between two designs, in the item page's words, each named once. */
export interface SpecChanges {
  /** Every change, in the order the item page lists them. */
  readonly all: ReadonlyArray<string>;
  /** Changes that need a reason on a version that has been ordered. */
  readonly asks: ReadonlyArray<string>;
  /** Changes to what is made. */
  readonly made: ReadonlyArray<string>;
  /** Changes the costing was worked out without. */
  readonly costing: ReadonlyArray<string>;
  readonly route: ReadonlyArray<string>;
  readonly cad: ReadonlyArray<string>;
  readonly sheet: ReadonlyArray<string>;
  readonly board: ReadonlyArray<string>;
}

/** Whether two values of a design field are the same: lists and structures by what they hold. */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== "object" || typeof b !== "object") return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].every((key) => same(x[key], y[key]));
};

/** The fields of `after` that differ from `before`; one `after` leaves out is unchanged. */
export const changedDesign = (before: SpecDesignPatch, after: SpecDesignPatch): SpecDesignPatch =>
  Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) => value !== undefined && !same(before[key as Field], value),
    ),
  );

export const specChanges = (before: SpecDesignPatch, after: SpecDesignPatch): SpecChanges => {
  const changed = new Set(Object.keys(changedDesign(before, after)));
  const groups = GROUPS.filter((g) => g.label !== "" && g.fields.some((f) => changed.has(f)));
  const labels = (flag?: Exclude<keyof FieldGroup, "label" | "fields">) => [
    ...new Set(groups.filter((g) => flag === undefined || g[flag] === true).map((g) => g.label)),
  ];
  return {
    all: labels(),
    asks: labels("asks"),
    made: labels("made"),
    costing: labels("costing"),
    route: labels("route"),
    cad: labels("cad"),
    sheet: labels("sheet"),
    board: labels("board"),
  };
};

/** "size, board and die". */
export const listChanges = (labels: ReadonlyArray<string>): string =>
  labels.length <= 1
    ? (labels[0] ?? "")
    : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;

/** The design fields the groups cover, for the test that none is missed. */
export const groupedDesignFields: ReadonlyArray<string> = GROUPS.flatMap((g) => g.fields);
