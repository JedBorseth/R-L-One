import * as Struct from "effect/Struct";
import { inchesText } from "./Inches.ts";
import type { ItemRebuildRow, RebuildKeep } from "./ItemRebuild.ts";
import { partitionCutText, partitionSheetsFor } from "./PartitionPieces.ts";
import { listIf } from "./quoting/common.ts";
import { withUnrouted } from "./quoting/route-notes.ts";
import type { SpecDesignPatch, SpecDetail, SpecRouteOpInput } from "./Spec.ts";

/** Unredacted. */
type RebuiltSpec = Omit<
  typeof SpecDetail.Type,
  "lastOrder" | "priceHistory" | "lastPriced" | "usdPrices"
>;

/** Each once. */
const joined = (...texts: ReadonlyArray<string | undefined>): string => {
  const lines = texts.flatMap((text) => (text ?? "").trim().split("\n"));
  return [...new Set(lines.filter((line) => line.trim() !== ""))].join("\n");
};

/**
 * What the quote works out is the quote's, and what it leaves blank is blank, so no figure of the
 * old version is left beside new ones. What a quote never says (references, classification, how it
 * is packed, notes, the plate) is the item's.
 */
export const rebuiltDesign = (
  old: RebuiltSpec,
  made: SpecDesignPatch,
  how: {
    /** The quote's size is then the blank's, not the finished box's. */
    readonly flat: boolean;
    /** It starts as the item's description. */
    readonly title: string;
    readonly keep: ReadonlyArray<RebuildKeep>;
  },
): SpecDesignPatch => {
  const keepsSheet = how.keep.includes("sheet");
  const sameSheet =
    keepsSheet ||
    (made.sheetDeckle16ths === old.sheetDeckle16ths && made.sheetChop16ths === old.sheetChop16ths);
  const sameBoard =
    made.supplierMaterialId === old.supplierMaterialId &&
    made.stockBoardPartId === old.stockBoardPartId;
  const bundled = (made.bundleQty ?? 0) > 0;
  return {
    ...made,
    ...(how.keep.includes("blank")
      ? Struct.pick(old, [
          "blankWidth16ths",
          "blankLength16ths",
          "blankManual",
          "millScores16ths",
          "crossScores16ths",
          "crossReverseScores",
          "scoresManual",
        ])
      : {}),
    ...(keepsSheet
      ? Struct.pick(old, [
          "sheetDeckle16ths",
          "sheetChop16ths",
          "sheetCustom",
          "numberOutDeckle",
          "numberOutChop",
          "dieWidth16ths",
          "dieLength16ths",
          "trimDeckle16ths",
          "trimChop16ths",
        ])
      : {}),
    ...(how.flat && old.length16ths > 0
      ? Struct.pick(old, ["length16ths", "width16ths", "depth16ths"])
      : {}),
    ...(made.dieCut && made.dieCutType === undefined ? { dieCutType: old.dieCutType } : {}),
    // Inks the quote leaves unnamed ("Colour 1") keep the item's names.
    ...(made.colours?.length === old.colours.length &&
    made.colours.every((c) => /^Colour \d+$/.test(c))
      ? { colours: old.colours }
      : {}),
    joint: made.joint ?? old.joint,
    closure: made.closure ?? old.closure,
    ...(made.glueFlap16ths === undefined && !made.partitionPieces
      ? { glueFlap16ths: old.glueFlap16ths }
      : {}),
    ...(sameBoard && made.boardCombination === undefined
      ? { boardCombination: old.boardCombination }
      : {}),
    ...(sameSheet
      ? Struct.pick(old, [
          "orderAcross",
          "orderAlong",
          "orderTrimWidth16ths",
          "orderTrimLength16ths",
        ])
      : {}),
    dieRef: made.dieCut ? made.dieRef?.trim() || old.dieRef : (made.dieRef ?? ""),
    printMethod: made.printed ? (made.printMethod ?? old.printMethod) : null,
    printRef: made.printed ? old.printRef : "",
    customerRef: made.customerRef?.trim() || old.customerRef,
    altRef: old.altRef || (made.altRef ?? ""),
    description: how.title.trim() || old.description || (made.description ?? ""),
    contactId: made.contactId ?? old.contactId,
    palletQty: Math.max(0, made.palletQty ?? 0) || old.palletQty,
    bundled: bundled || old.bundled,
    bundleQty: bundled ? made.bundleQty! : old.bundleQty,
    ...Struct.pick(old, [
      "classificationCode",
      "palletQtyFixed",
      "labelsPerPallet",
      "straps",
      "maxPalletHeight16ths",
      "overhang",
      "shrinkWrap",
      "shroud",
    ]),
    jobNotes: joined(withUnrouted(old.jobNotes, []), made.jobNotes),
    specialRequirements: joined(old.specialRequirements, made.specialRequirements),
    externalNotes: joined(old.externalNotes, made.externalNotes),
    internalNotes: joined(made.internalNotes, old.internalNotes),
  };
};

/** Each of the item's steps that stay goes after the step it follows on the item. */
export const withKeptSteps = (
  route: ReadonlyArray<SpecRouteOpInput>,
  old: RebuiltSpec["route"],
  keepSteps: ReadonlyArray<string>,
): ReadonlyArray<SpecRouteOpInput> => {
  const steps = [...route];
  const routed = route.map((s) => s.machineCode);
  old.forEach((op, i) => {
    if (!keepSteps.includes(op.machineCode) || routed.includes(op.machineCode)) return;
    const before = old.slice(0, i).map((s) => s.machineCode);
    const at = steps.findLastIndex((s) => before.includes(s.machineCode)) + 1;
    steps.splice(at, 0, op);
  });
  return steps.map((op, i) => ({ ...op, seq: (i + 1) * 10 }));
};

export interface RebuildSide {
  readonly spec: RebuiltSpec;
  readonly style: string;
  readonly board: string;
  readonly innerBoard: string;
  readonly deliverTo: string;
  /** "2 × Long piece (ZZ1001)". */
  readonly components: ReadonlyArray<string>;
  /** By code. */
  readonly machines: ReadonlyMap<string, string>;
}

const count = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 2 });
const cad = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const money = (v: number | null) => (v === null ? "" : cad.format(v));
const inches = (v: number) => inchesText(v / 16);
const by = (...sixteenths: ReadonlyArray<number>) =>
  sixteenths
    .filter((v) => v > 0)
    .map(inches)
    .join(" × ");
const words = (v: string) => (v === "none" ? "" : v.replaceAll("_", " "));

type Line = readonly [
  label: string,
  says: (spec: RebuiltSpec, side: RebuildSide) => string,
  how?: { readonly sight?: "prices" | "costs"; readonly keep?: RebuildKeep },
];
const KEEPS_SHEET = { keep: "sheet" } as const;
const KEEPS_BLANK = { keep: "blank" } as const;
const PRICES = { sight: "prices" } as const;

const sheetsFor1000 = (s: RebuiltSpec): string => {
  if (s.partitionPieces === null) {
    const out = s.numberOutDeckle * s.numberOutChop;
    return count.format(Math.ceil((1000 * Math.max(1, s.piecesPerUnit)) / out - 1e-9));
  }
  const sheets = partitionSheetsFor(s.partitionPieces, 1000);
  return sheets
    .map(
      ({ sheet, sheets: n }) => (sheets.length === 1 ? "" : `${sheet.label}: `) + count.format(n),
    )
    .join("\n");
};

/** By group, in the page's order. */
const LINES: ReadonlyArray<readonly [group: string, lines: ReadonlyArray<Line>]> = [
  [
    "Box",
    [
      ["Description", (s) => s.description],
      ["Style", (_, side) => side.style],
      ["Finished size", (s) => by(s.length16ths, s.width16ths, s.depth16ths)],
      ["Joint", (s) => words(s.joint)],
      ["Closure", (s) => words(s.closure)],
      ["Glue flap", (s) => by(s.glueFlap16ths)],
      ["Hand holes", (s) => words(s.handHoles)],
      [
        "Partition pieces",
        ({ partitionPieces: p }) =>
          p === null
            ? ""
            : [
                `${p.cells}. ${partitionCutText(p)}`,
                ...p.pieces.map(
                  (x) =>
                    `${x.perUnit} × ${x.label.toLowerCase()} ${inchesText(x.heightIn)} × ${inchesText(x.lengthIn)}, ${x.slots} slots`,
                ),
              ].join("\n"),
      ],
    ],
  ],
  [
    "Board and sheet",
    [
      ["Board", (_, side) => side.board],
      ["Blank", (s) => by(s.blankWidth16ths, s.blankLength16ths), KEEPS_BLANK],
      ["Second blank", (s) => by(s.blank2Width16ths, s.blank2Length16ths)],
      ["Scores across", (s) => s.millScores16ths.map(inches).join(" | "), KEEPS_BLANK],
      ["Scores along", (s) => s.crossScores16ths.map(inches).join(" | "), KEEPS_BLANK],
      ["Sheet", (s) => by(s.sheetDeckle16ths, s.sheetChop16ths), KEEPS_SHEET],
      [
        "Trim",
        (s) =>
          s.trimDeckle16ths > 0 || s.trimChop16ths > 0
            ? `${inches(s.trimDeckle16ths)} × ${inches(s.trimChop16ths)}`
            : "",
        KEEPS_SHEET,
      ],
      [
        "Number out",
        (s) => `${s.numberOutDeckle * s.numberOutChop} (${s.numberOutDeckle} × ${s.numberOutChop})`,
        KEEPS_SHEET,
      ],
      ["Sheets for 1,000", sheetsFor1000],
      ["Inner sleeve", (s, side) => (s.innerSleeve ? side.innerBoard || "Yes" : "")],
    ],
  ],
  [
    "Tools and print",
    [
      ["Cut", (s) => (s.dieCut ? "Die cut" : "Not die cut")],
      ["Die number", (s) => s.dieRef],
      ["Die size", (s) => by(s.dieWidth16ths, s.dieLength16ths), KEEPS_SHEET],
      ["Print", (s) => (s.printed ? s.colours.join(", ") || "Printed" : "")],
      ["Plate number", (s) => s.printRef],
    ],
  ],
  [
    "Machine steps",
    [
      [
        "Steps, set-up and speed",
        (s, { machines }) =>
          s.route
            .map(
              (op) =>
                `${machines.get(op.machineCode) || op.machineCode}: ${op.setupMinutes} min set-up, ${count.format(op.runSpeed)} an hour`,
            )
            .join("\n"),
      ],
      ["Components", (_, side) => side.components.join("\n")],
    ],
  ],
  [
    "Packing",
    [
      [
        "Pallet",
        (s) =>
          [
            ...listIf(s.palletQty > 0, `${count.format(s.palletQty)} a pallet`),
            ...listIf(s.palletTypeCode, s.palletTypeCode),
          ].join(", "),
      ],
      ["Bundles", (s) => (s.bundled ? `of ${count.format(s.bundleQty)}` : "")],
      [
        "Wrapping",
        (s) =>
          [
            ...listIf(s.labelsPerPallet > 0, `${s.labelsPerPallet} labels`),
            ...listIf(s.straps > 0, `${s.straps} straps`),
            ...listIf(s.shrinkWrap, "shrink wrap"),
            ...listIf(s.shroud !== "none", `shroud ${s.shroud}`),
            ...listIf(s.overhang, "may overhang"),
            ...listIf(s.maxPalletHeight16ths > 0, `up to ${inches(s.maxPalletHeight16ths)} high`),
          ].join(", "),
      ],
    ],
  ],
  [
    "References and notes",
    [
      ["Customer ref", (s) => s.customerRef],
      ["Alternate ref", (s) => s.altRef],
      ["Deliver to", (_, side) => side.deliverTo],
      ["Job notes", (s) => s.jobNotes],
      ["Special requirements", (s) => s.specialRequirements],
      ["Customer notes", (s) => s.externalNotes],
    ],
  ],
  [
    "Prices",
    [
      [
        "Price each",
        (s) =>
          s.qtyBreaks
            .map((b) => `${count.format(b.quantity)}: ${money(b.priceEach) || "no price"}`)
            .join("\n"),
        PRICES,
      ],
      [
        "Charges",
        (s) =>
          s.charges
            .map((c) => c.description + (c.price === null ? "" : ` ${money(c.price)}`))
            .join("\n"),
        PRICES,
      ],
      ["Pallet price", (s) => money(s.palletPrice), PRICES],
      [
        "Cost of 1,000",
        (s) =>
          s.qtyBreaks
            .filter((b) => b.totalCostPer1000 !== null)
            .map((b) => `${count.format(b.quantity)}: ${money(b.totalCostPer1000)}`)
            .join("\n"),
        { sight: "costs" },
      ],
    ],
  ],
];

/** A row for each, so a step isn't lost in a list. */
const stepsLost = (before: RebuildSide, after: RebuildSide): ReadonlyArray<ItemRebuildRow> => {
  const kept = new Set(after.spec.route.map((op) => op.machineCode));
  const lost = new Set(before.spec.route.map((op) => op.machineCode).filter((c) => !kept.has(c)));
  return [...lost].map((code) => ({
    group: "Machine steps",
    label: `${before.machines.get(code) || code} step`,
    before: "On the route",
    after: "",
    state: "lost" as const,
    sight: null,
    keep: null,
    keepStep: code,
  }));
};

/** Its pieces slot together. */
const NOT_OF_PARTITIONS: ReadonlyArray<string> = ["Joint", "Closure", "Glue flap"];

export const rebuildRows = (
  before: RebuildSide,
  after: RebuildSide,
): ReadonlyArray<ItemRebuildRow> => [
  ...LINES.flatMap(([group, lines]) =>
    lines.flatMap(([label, says, how]): ReadonlyArray<ItemRebuildRow> => {
      if (after.spec.partitionPieces !== null && NOT_OF_PARTITIONS.includes(label)) return [];
      const was = says(before.spec, before).trim();
      const is = says(after.spec, after).trim();
      if (was === "" && is === "") return [];
      const state = was === is ? "same" : was === "" ? "added" : is === "" ? "lost" : "changed";
      // A partition's sheet follows its pieces, so it is not the item's to keep.
      const own = before.spec.partitionPieces === null && after.spec.partitionPieces === null;
      const keep = own && (state === "changed" || state === "lost") ? (how?.keep ?? null) : null;
      const sight = how?.sight ?? null;
      return [{ group, label, before: was, after: is, state, sight, keep, keepStep: null }];
    }),
  ),
  ...stepsLost(before, after),
];

/** The stock of one is not the size of the other. */
export const rebuildChangesSize = (before: RebuiltSpec, after: RebuiltSpec): boolean =>
  before.length16ths !== after.length16ths ||
  before.width16ths !== after.width16ths ||
  before.depth16ths !== after.depth16ths;
