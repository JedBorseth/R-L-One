import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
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

const { fields } = ConvertQuoteInput;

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
  breakSeqs: fields.breakSeqs,
  supplierMaterialId: fields.supplierMaterialId,
  stockBoardPartId: fields.stockBoardPartId,
  otherPrice: fields.otherPrice,
  styleId: fields.styleId,
  machines: fields.machines,
  palletQty: fields.palletQty,
  palletTypeCode: fields.palletTypeCode,
  dieRef: fields.dieRef,
  newTooling: fields.newTooling,
  components: fields.components,
  pieceBoards: fields.pieceBoards,
  innerBoard: fields.innerBoard,
  confirmedCharges: fields.confirmedCharges,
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

// ---------------------------------------------------------------------------------------
// The new version's design

/** An item version as the server reads it, unredacted. */
export type RebuiltSpec = Omit<
  typeof SpecDetail.Type,
  "lastOrder" | "priceHistory" | "lastPriced" | "usdPrices"
>;

const joined = (...texts: ReadonlyArray<string | undefined>): string => {
  const lines: Array<string> = [];
  for (const text of texts) {
    for (const line of (text ?? "").trim().split("\n")) {
      if (line.trim() !== "" && !lines.includes(line)) lines.push(line);
    }
  }
  return lines.join("\n");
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
  const box = how.flat && old.length16ths > 0;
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
      ? {
          blankWidth16ths: old.blankWidth16ths,
          blankLength16ths: old.blankLength16ths,
          blankManual: old.blankManual,
          millScores16ths: old.millScores16ths,
          crossScores16ths: old.crossScores16ths,
          crossReverseScores: old.crossReverseScores,
          scoresManual: old.scoresManual,
        }
      : {}),
    ...(keepsSheet
      ? {
          sheetDeckle16ths: old.sheetDeckle16ths,
          sheetChop16ths: old.sheetChop16ths,
          sheetCustom: old.sheetCustom,
          numberOutDeckle: old.numberOutDeckle,
          numberOutChop: old.numberOutChop,
          dieWidth16ths: old.dieWidth16ths,
          dieLength16ths: old.dieLength16ths,
          trimDeckle16ths: old.trimDeckle16ths,
          trimChop16ths: old.trimChop16ths,
        }
      : {}),
    ...(box
      ? { length16ths: old.length16ths, width16ths: old.width16ths, depth16ths: old.depth16ths }
      : {}),
    ...(made.dieCut && made.dieCutType === undefined ? { dieCutType: old.dieCutType } : {}),
    // Inks the quote leaves unnamed ("Colour 1") keep the item's names.
    ...(made.colours !== undefined &&
    made.colours.length === old.colours.length &&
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
      ? {
          orderAcross: old.orderAcross,
          orderAlong: old.orderAlong,
          orderTrimWidth16ths: old.orderTrimWidth16ths,
          orderTrimLength16ths: old.orderTrimLength16ths,
        }
      : {}),
    dieRef: made.dieCut ? made.dieRef?.trim() || old.dieRef : (made.dieRef ?? ""),
    printMethod: made.printed ? (made.printMethod ?? old.printMethod) : null,
    printRef: made.printed ? old.printRef : "",
    customerRef: made.customerRef?.trim() || old.customerRef,
    altRef: old.altRef || (made.altRef ?? ""),
    description: how.title.trim() || old.description || (made.description ?? ""),
    classificationCode: old.classificationCode,
    contactId: made.contactId ?? old.contactId,
    palletQty: (made.palletQty ?? 0) > 0 ? made.palletQty! : old.palletQty,
    palletQtyFixed: old.palletQtyFixed,
    bundled: bundled || old.bundled,
    bundleQty: bundled ? made.bundleQty! : old.bundleQty,
    labelsPerPallet: old.labelsPerPallet,
    straps: old.straps,
    maxPalletHeight16ths: old.maxPalletHeight16ths,
    overhang: old.overhang,
    shrinkWrap: old.shrinkWrap,
    shroud: old.shroud,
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
  old.forEach((op, i) => {
    if (!keepSteps.includes(op.machineCode)) return;
    if (route.some((s) => s.machineCode === op.machineCode)) return;
    const before = old.slice(0, i).map((s) => s.machineCode);
    const at = steps.findLastIndex((s) => before.includes(s.machineCode)) + 1;
    steps.splice(at, 0, { ...op });
  });
  return steps.map((op, i) => ({ ...op, seq: (i + 1) * 10 }));
};

// ---------------------------------------------------------------------------------------
// Old against new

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
const each = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const inches = (v: number) => inchesText(v / 16);
const by = (...sixteenths: ReadonlyArray<number>) => {
  const said = sixteenths.filter((v) => v > 0);
  return said.length === 0 ? "" : said.map(inches).join(" × ");
};
const words = (v: string) => (v === "none" ? "" : v.replaceAll("_", " "));

type Says = (side: RebuildSide) => string;
type Line = readonly [
  group: string,
  label: string,
  says: Says,
  how?: { readonly sight?: "prices" | "costs"; readonly keep?: RebuildKeep },
];
const KEEPS_SHEET = { keep: "sheet" } as const;
const KEEPS_BLANK = { keep: "blank" } as const;
const PRICES = { sight: "prices" } as const;

const LINES: ReadonlyArray<Line> = [
  ["Box", "Description", ({ spec }) => spec.description],
  ["Box", "Style", (s) => s.style],
  ["Box", "Finished size", ({ spec }) => by(spec.length16ths, spec.width16ths, spec.depth16ths)],
  ["Box", "Joint", ({ spec }) => words(spec.joint)],
  ["Box", "Closure", ({ spec }) => words(spec.closure)],
  ["Box", "Glue flap", ({ spec }) => by(spec.glueFlap16ths)],
  ["Box", "Hand holes", ({ spec }) => words(spec.handHoles)],
  [
    "Box",
    "Partition pieces",
    ({ spec: { partitionPieces: p } }) =>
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
  ["Board and sheet", "Board", (s) => s.board],
  [
    "Board and sheet",
    "Blank",
    ({ spec }) => by(spec.blankWidth16ths, spec.blankLength16ths),
    KEEPS_BLANK,
  ],
  [
    "Board and sheet",
    "Second blank",
    ({ spec }) => by(spec.blank2Width16ths, spec.blank2Length16ths),
  ],
  [
    "Board and sheet",
    "Scores across",
    ({ spec }) => spec.millScores16ths.map(inches).join(" | "),
    KEEPS_BLANK,
  ],
  [
    "Board and sheet",
    "Scores along",
    ({ spec }) => spec.crossScores16ths.map(inches).join(" | "),
    KEEPS_BLANK,
  ],
  [
    "Board and sheet",
    "Sheet",
    ({ spec }) => by(spec.sheetDeckle16ths, spec.sheetChop16ths),
    KEEPS_SHEET,
  ],
  [
    "Board and sheet",
    "Trim",
    ({ spec }) =>
      spec.trimDeckle16ths > 0 || spec.trimChop16ths > 0
        ? `${inches(spec.trimDeckle16ths)} × ${inches(spec.trimChop16ths)}`
        : "",
    KEEPS_SHEET,
  ],
  [
    "Board and sheet",
    "Number out",
    ({ spec }) =>
      `${spec.numberOutDeckle * spec.numberOutChop} (${spec.numberOutDeckle} × ${spec.numberOutChop})`,
    KEEPS_SHEET,
  ],
  [
    "Board and sheet",
    "Sheets for 1,000",
    ({ spec }) => {
      if (spec.partitionPieces !== null) {
        const sheets = partitionSheetsFor(spec.partitionPieces, 1000);
        return sheets
          .map(({ sheet, sheets: n }) =>
            sheets.length === 1 ? count.format(n) : `${sheet.label}: ${count.format(n)}`,
          )
          .join("\n");
      }
      const pieces = Math.max(1, spec.piecesPerUnit);
      return count.format(
        Math.ceil((1000 * pieces) / (spec.numberOutDeckle * spec.numberOutChop) - 1e-9),
      );
    },
  ],
  ["Board and sheet", "Inner sleeve", (s) => (s.spec.innerSleeve ? s.innerBoard || "Yes" : "")],
  ["Tools and print", "Cut", ({ spec }) => (spec.dieCut ? "Die cut" : "Not die cut")],
  ["Tools and print", "Die number", ({ spec }) => spec.dieRef],
  [
    "Tools and print",
    "Die size",
    ({ spec }) => by(spec.dieWidth16ths, spec.dieLength16ths),
    KEEPS_SHEET,
  ],
  [
    "Tools and print",
    "Print",
    ({ spec }) => (spec.printed ? spec.colours.join(", ") || "Printed" : ""),
  ],
  ["Tools and print", "Plate number", ({ spec }) => spec.printRef],
  [
    "Machine steps",
    "Steps, set-up and speed",
    ({ spec, machines }) =>
      spec.route
        .map(
          (op) =>
            `${machines.get(op.machineCode) || op.machineCode}: ${op.setupMinutes} min set-up, ${count.format(op.runSpeed)} an hour`,
        )
        .join("\n"),
  ],
  ["Machine steps", "Components", (s) => s.components.join("\n")],
  [
    "Packing",
    "Pallet",
    ({ spec }) =>
      [
        spec.palletQty > 0 ? `${count.format(spec.palletQty)} a pallet` : "",
        spec.palletTypeCode ?? "",
      ]
        .filter(Boolean)
        .join(", "),
  ],
  ["Packing", "Bundles", ({ spec }) => (spec.bundled ? `of ${count.format(spec.bundleQty)}` : "")],
  [
    "Packing",
    "Wrapping",
    ({ spec }) =>
      [
        spec.labelsPerPallet > 0 ? `${spec.labelsPerPallet} labels` : "",
        spec.straps > 0 ? `${spec.straps} straps` : "",
        spec.shrinkWrap ? "shrink wrap" : "",
        spec.shroud === "none" ? "" : `shroud ${spec.shroud}`,
        spec.overhang ? "may overhang" : "",
        spec.maxPalletHeight16ths > 0 ? `up to ${inches(spec.maxPalletHeight16ths)} high` : "",
      ]
        .filter(Boolean)
        .join(", "),
  ],
  ["References and notes", "Customer ref", ({ spec }) => spec.customerRef],
  ["References and notes", "Alternate ref", ({ spec }) => spec.altRef],
  ["References and notes", "Deliver to", (s) => s.deliverTo],
  ["References and notes", "Job notes", ({ spec }) => spec.jobNotes],
  ["References and notes", "Special requirements", ({ spec }) => spec.specialRequirements],
  ["References and notes", "Customer notes", ({ spec }) => spec.externalNotes],
  [
    "Prices",
    "Price each",
    ({ spec }) =>
      spec.qtyBreaks
        .map(
          (b) =>
            `${count.format(b.quantity)}: ${b.priceEach === null ? "no price" : each.format(b.priceEach)}`,
        )
        .join("\n"),
    PRICES,
  ],
  [
    "Prices",
    "Charges",
    ({ spec }) =>
      spec.charges
        .map((c) => `${c.description}${c.price === null ? "" : ` ${each.format(c.price)}`}`)
        .join("\n"),
    PRICES,
  ],
  [
    "Prices",
    "Pallet price",
    ({ spec }) => (spec.palletPrice === null ? "" : each.format(spec.palletPrice)),
    PRICES,
  ],
  [
    "Prices",
    "Cost of 1,000",
    ({ spec }) =>
      spec.qtyBreaks
        .flatMap((b) =>
          b.totalCostPer1000 === null
            ? []
            : [`${count.format(b.quantity)}: ${each.format(b.totalCostPer1000)}`],
        )
        .join("\n"),
    { sight: "costs" },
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
  ...LINES.flatMap(([group, label, says, how]) => {
    if (after.spec.partitionPieces !== null && NOT_OF_PARTITIONS.includes(label)) return [];
    const [was, is] = [says(before).trim(), says(after).trim()];
    if (was === "" && is === "") return [];
    const state =
      was === is
        ? ("same" as const)
        : was === ""
          ? ("added" as const)
          : is === ""
            ? ("lost" as const)
            : ("changed" as const);
    // A partition's sheet follows its pieces, so it is not the item's to keep.
    const own = before.spec.partitionPieces === null && after.spec.partitionPieces === null;
    const keep = own && (state === "changed" || state === "lost") ? (how?.keep ?? null) : null;
    return [
      {
        group,
        label,
        before: was,
        after: is,
        state,
        sight: how?.sight ?? null,
        keep,
        keepStep: null,
      },
    ];
  }),
  ...stepsLost(before, after),
];

/** The stock of one is not the size of the other. */
export const rebuildChangesSize = (before: RebuiltSpec, after: RebuiltSpec): boolean =>
  before.length16ths !== after.length16ths ||
  before.width16ths !== after.width16ths ||
  before.depth16ths !== after.depth16ths;

// ---------------------------------------------------------------------------------------
// RPCs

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
