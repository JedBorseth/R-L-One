import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { Authentication, Forbidden } from "./Auth.ts";
import {
  InvalidState,
  NotFound,
  PositiveInt,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { MachineCode } from "./Estimating.ts";
import { inchesText } from "./Inches.ts";
import { ItemNo } from "./ItemNumber.ts";
import { partitionCutText, partitionSheetsFor } from "./PartitionPieces.ts";
import { ConvertQuoteInput, Quote, QuoteNo, QuoteTypeId } from "./Quote.ts";
import { listIf } from "./quoting/common.ts";
import { withUnrouted } from "./quoting/route-notes.ts";
import {
  type SpecDesignPatch,
  type SpecDetail,
  type SpecRouteOpInput,
  SpecStatus,
} from "./Spec.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * "Rebuild from quote" (docs/quoting.md, "Rebuild an item from a quote"): an item made before
 * RL One could quote it is quoted again from what it has, and the quote is applied to the same
 * item as its next version. The item keeps its number, orders and stock.
 */

/** What the item page's "Rebuild from quote" starts from. */
export class ItemRebuildStart extends Schema.Class<ItemRebuildStart>("ItemRebuildStart")({
  specNo: ItemNo,
  /** The version it is rebuilt from: the one orders use, else the latest. */
  versionNo: PositiveInt,
  /** The quote type the item reads as, to change before starting. */
  quoteType: QuoteTypeId,
  /** Later versions nobody has approved: they may hold corrections the one above has not. */
  newer: Schema.Array(
    Schema.Struct({ versionNo: PositiveInt, status: SpecStatus, reason: Schema.String }),
  ),
  /** A rebuild already begun and not applied. */
  open: Schema.NullOr(Schema.Struct({ quoteNo: QuoteNo, reference: Schema.String })),
  /** Why it can't be rebuilt; null when it can. */
  refusal: Schema.NullOr(Schema.String),
}) {}

/**
 * What the new version can keep as the item has it, in place of the quote's: "sheet" its sheet,
 * trim, die size and number out, which only make sense together; "blank" its blank and scores.
 */
export const RebuildKeep = Schema.Literals(["sheet", "blank"]);
export type RebuildKeep = typeof RebuildKeep.Type;

/** Applying a rebuild quote to its item: what converting a quote asks, for the same item. */
export const ApplyItemRebuildInput = Schema.Struct({
  quoteNo: QuoteNo,
  /**
   * "item": the new version keeps the item's selling prices, charges and pallet price. "quote":
   * it takes the quote's, which must be approved when the settings ask for it.
   */
  prices: Schema.Literals(["item", "quote"]),
  /** Approve the new version, so orders use it; also needs `quotes.approve`. */
  approve: Schema.Boolean,
  /** Move the free stock (`ItemRebuildPreview.stockVersionNo`) to the new version (once approved); also needs `stock.edit`. */
  moveStock: Schema.Boolean,
  ...Struct.pick(ConvertQuoteInput.fields, [
    "breakSeqs",
    "supplierMaterialId",
    "stockBoardPartId",
    "otherPrice",
    "styleId",
    "machines",
    "palletQty",
    "palletTypeCode",
    "dieRef",
    "newTooling",
    "components",
    "pieceBoards",
    "innerBoard",
    "confirmedCharges",
  ]),
  /** What the item keeps in place of the quote's. */
  keep: Schema.optionalKey(Schema.Array(RebuildKeep)),
  /** The item's machine steps the quote has not got that stay on the route, by machine. */
  keepSteps: Schema.optionalKey(Schema.Array(MachineCode)),
});
export type ApplyItemRebuildInput = typeof ApplyItemRebuildInput.Type;

export const ItemRebuildRow = Schema.Struct({
  /** The part of the item it belongs to: "Box", "Board and sheet", "Machine steps"... */
  group: Schema.String,
  label: Schema.String,
  /** Blank when the item has none. Several lines for a list. */
  before: Schema.String,
  after: Schema.String,
  /** "lost": the item has it now and the new version would not. */
  state: Schema.Literals(["same", "changed", "added", "lost"]),
  /** Only for staff who see prices, or costs. */
  sight: Schema.NullOr(Schema.Literals(["prices", "costs"])),
  /** What to ask for to keep it as it is (`ApplyItemRebuildInput.keep`); null when it can't be. */
  keep: Schema.NullOr(RebuildKeep),
  /** A lost step's machine, for `ApplyItemRebuildInput.keepSteps`. */
  keepStep: Schema.NullOr(MachineCode),
});
export type ItemRebuildRow = typeof ItemRebuildRow.Type;

/** What applying would do, worked out and undone: nothing is saved. */
export class ItemRebuildPreview extends Schema.Class<ItemRebuildPreview>("ItemRebuildPreview")({
  specNo: ItemNo,
  fromVersionNo: PositiveInt,
  /** The version it would become; null when it can't be applied as asked. */
  toVersionNo: Schema.NullOr(PositiveInt),
  /** Why it can't be applied as asked; the rows are then empty. */
  refusal: Schema.NullOr(Schema.String),
  rows: Schema.Array(ItemRebuildRow),
  /**
   * What the new version would sell at beside what it now costs, by quantity. Empty for staff
   * who don't see both, and when it can't be applied.
   */
  breaks: Schema.Array(
    Schema.Struct({
      quantity: PositiveInt,
      totalCostPer1000: Schema.NullOr(Schema.Number),
      priceEach: Schema.NullOr(Schema.Number),
    }),
  ),
  /** The finished size or the blank is another one than the stock was made to. */
  sizeChanged: Schema.Boolean,
  /** The version whose stock is asked about: the one rebuilt from, else the one orders use. */
  stockVersionNo: PositiveInt,
  /** Its free finished stock. */
  freeStock: Schema.Number,
  /** Open jobs nobody has started: they can be switched to the new version afterwards. */
  jobsToStart: Schema.Array(Schema.Int),
  /** The quoted steps with no machine, which would stay off the route; "" for none. */
  stepsOff: Schema.String,
}) {}

export class ItemRebuilt extends Schema.Class<ItemRebuilt>("ItemRebuilt")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  quote: Quote,
  /** The unstarted jobs still on the old version. */
  jobsToStart: Schema.Array(Schema.Int),
}) {}

/** An item version as the server reads it, unredacted. */
type RebuiltSpec = Omit<
  typeof SpecDetail.Type,
  "lastOrder" | "priceHistory" | "lastPriced" | "usdPrices"
>;

/** The lines of every text, each once. */
const joined = (...texts: ReadonlyArray<string | undefined>): string => {
  const lines = texts.flatMap((text) => (text ?? "").trim().split("\n"));
  return [...new Set(lines.filter((line) => line.trim() !== ""))].join("\n");
};

/**
 * The design of the rebuilt version. What the quote works out (sizes, board, sheet, scores,
 * print, pieces) is the quote's, and what it leaves blank is blank, so no figure of the old
 * version is left beside new ones. What a quote never says (references, classification, how it
 * is packed, notes, the plate) is the item's.
 */
export const rebuiltDesign = (
  old: RebuiltSpec,
  made: SpecDesignPatch,
  how: {
    /** The quote is of a flat blank, so its size is the blank's, not the finished box's. */
    readonly flat: boolean;
    /** The title typed on the quote, which starts as the item's description. */
    readonly title: string;
    /** What stays the item's by choice. */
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
    palletQty: made.palletQty || old.palletQty,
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

/**
 * The quote's route with the item's own steps that were asked to stay, each after the step it
 * follows on the item.
 */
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

/** A version and the names of what it points at, for the comparison. */
export interface RebuildSide {
  readonly spec: RebuiltSpec;
  readonly style: string;
  readonly board: string;
  readonly innerBoard: string;
  readonly deliverTo: string;
  /** "2 × Long piece (ZZ1001)". */
  readonly components: ReadonlyArray<string>;
  /** Machine names by code. */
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

/** What is compared, by group, in the page's order. */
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

/** A row for each machine the item runs on now and would not, so a step isn't lost in a list. */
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

/** Lines that say nothing of a partition, whose pieces slot together. */
const NOT_OF_PARTITIONS: ReadonlyArray<string> = ["Joint", "Closure", "Glue flap"];

/** The item now against the version the quote would make it, line by line, in the page's order. */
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

export class ItemRebuildRpcs extends RpcGroup.make(
  /** What rebuilding the item would start from; the latest approved or live version by default. */
  Rpc.make("getItemRebuild", {
    payload: { specNo: ItemNo, versionNo: Schema.optionalKey(PositiveInt) },
    success: ItemRebuildStart,
    error: NotFound,
  }),
  /**
   * Starts a draft quote filled in from an item version, at its number's next version. Nothing
   * changes on the item until `applyItemRebuild`. One rebuild of an item is open at a time.
   * `discardNewer` marks the later versions nobody approved (`ItemRebuildStart.newer`) dead.
   */
  Rpc.make("startItemRebuild", {
    payload: {
      specNo: ItemNo,
      versionNo: PositiveInt,
      quoteType: QuoteTypeId,
      discardNewer: Schema.optionalKey(Schema.Boolean),
    },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /** Old against new, as `applyItemRebuild` with the same choices would leave the item. */
  Rpc.make("previewItemRebuild", {
    payload: ApplyItemRebuildInput,
    success: ItemRebuildPreview,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Makes the quote its item's next version, all or nothing: number, orders, stock and files
   * stay the item's. `approve` also needs `quotes.approve`, and `moveStock` `stock.edit`.
   */
  Rpc.make("applyItemRebuild", {
    payload: ApplyItemRebuildInput,
    success: ItemRebuilt,
    error: Schema.Union([
      NeedsConfirming,
      Forbidden,
      NotFound,
      InvalidState,
      UnknownReference,
      ValidationFailed,
    ]),
  }),
).middleware(Authentication) {}
