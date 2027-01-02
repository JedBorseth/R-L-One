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
import { ItemNo } from "./ItemNumber.ts";
import { ConvertQuoteInput, Quote, QuoteNo, QuoteTypeId } from "./Quote.ts";
import { SpecStatus } from "./Spec.ts";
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

// ---------------------------------------------------------------------------------------
// Old against new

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
