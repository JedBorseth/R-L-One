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
import { ItemNo } from "./ItemNumber.ts";
import { ConvertQuoteInput, Quote, QuoteNo, QuoteTypeId } from "./Quote.ts";
import { SpecStatus } from "./Spec.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * An item made before RL One could quote it is quoted from what it has, and the quote becomes the
 * same item's next version (docs/quoting.md, "Rebuild an item from a quote"). Its number, orders
 * and stock stay.
 */

export class ItemRebuildStart extends Schema.Class<ItemRebuildStart>("ItemRebuildStart")({
  specNo: ItemNo,
  /** The one orders use, else the latest. */
  versionNo: PositiveInt,
  /** As the item reads, to change before starting. */
  quoteType: QuoteTypeId,
  /** Later versions nobody has approved: they may hold corrections the one above has not. */
  newer: Schema.Array(
    Schema.Struct({ versionNo: PositiveInt, status: SpecStatus, reason: Schema.String }),
  ),
  /** A rebuild already begun and not applied. */
  open: Schema.NullOr(Schema.Struct({ quoteNo: QuoteNo, reference: Schema.String })),
  /** null when it can be rebuilt. */
  refusal: Schema.NullOr(Schema.String),
}) {}

/**
 * "sheet": its sheet, trim, die size and number out, which only make sense together. "blank": its
 * blank and scores.
 */
export const RebuildKeep = Schema.Literals(["sheet", "blank"]);
export type RebuildKeep = typeof RebuildKeep.Type;

export const ApplyItemRebuildInput = Schema.Struct({
  quoteNo: QuoteNo,
  /**
   * "item" keeps its selling prices, charges and pallet price. "quote" takes the quote's, which
   * must be approved when the settings ask for it.
   */
  prices: Schema.Literals(["item", "quote"]),
  /** So orders use it; also needs `quotes.approve`. */
  approve: Schema.Boolean,
  /**
   * The free stock of `ItemRebuildPreview.stockVersionNo`, once approved; also needs `stock.edit`.
   */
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
  keep: Schema.optionalKey(Schema.Array(RebuildKeep)),
  /** The item's machine steps the quote has not got that stay on the route. */
  keepSteps: Schema.optionalKey(Schema.Array(MachineCode)),
});
export type ApplyItemRebuildInput = typeof ApplyItemRebuildInput.Type;

export const ItemRebuildRow = Schema.Struct({
  /** "Box", "Board and sheet", "Machine steps"... */
  group: Schema.String,
  label: Schema.String,
  /** Blank when the item has none. Several lines for a list. */
  before: Schema.String,
  after: Schema.String,
  /** "lost": the item has it now and the new version would not. */
  state: Schema.Literals(["same", "changed", "added", "lost"]),
  /** Only for staff who see prices, or costs. */
  sight: Schema.NullOr(Schema.Literals(["prices", "costs"])),
  /** For `ApplyItemRebuildInput.keep`; null when it can't be kept. */
  keep: Schema.NullOr(RebuildKeep),
  /** For `ApplyItemRebuildInput.keepSteps`. */
  keepStep: Schema.NullOr(MachineCode),
});
export type ItemRebuildRow = typeof ItemRebuildRow.Type;

/** Worked out and undone: nothing is saved. */
export class ItemRebuildPreview extends Schema.Class<ItemRebuildPreview>("ItemRebuildPreview")({
  specNo: ItemNo,
  fromVersionNo: PositiveInt,
  /** null when it can't be applied as asked. */
  toVersionNo: Schema.NullOr(PositiveInt),
  /** The rows are then empty. */
  refusal: Schema.NullOr(Schema.String),
  rows: Schema.Array(ItemRebuildRow),
  /** Empty for staff who don't see both prices and costs, and when it can't be applied. */
  breaks: Schema.Array(
    Schema.Struct({
      quantity: PositiveInt,
      totalCostPer1000: Schema.NullOr(Schema.Number),
      priceEach: Schema.NullOr(Schema.Number),
    }),
  ),
  /** The finished size or the blank is another one than the stock was made to. */
  sizeChanged: Schema.Boolean,
  /** The one rebuilt from, else the one orders use. */
  stockVersionNo: PositiveInt,
  freeStock: Schema.Number,
  /** They can be switched to the new version afterwards. */
  jobsToStart: Schema.Array(Schema.Int),
  /** They would stay off the route; "" for none. */
  stepsOff: Schema.String,
}) {}

export class ItemRebuilt extends Schema.Class<ItemRebuilt>("ItemRebuilt")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  quote: Quote,
  /** Still on the old version. */
  jobsToStart: Schema.Array(Schema.Int),
}) {}

export class ItemRebuildRpcs extends RpcGroup.make(
  /** The latest approved or live version by default. */
  Rpc.make("getItemRebuild", {
    payload: { specNo: ItemNo, versionNo: Schema.optionalKey(PositiveInt) },
    success: ItemRebuildStart,
    error: NotFound,
  }),
  /**
   * Nothing changes on the item until `applyItemRebuild`. One rebuild of an item is open at a time.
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
  Rpc.make("previewItemRebuild", {
    payload: ApplyItemRebuildInput,
    success: ItemRebuildPreview,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** All or nothing. `approve` also needs `quotes.approve`, and `moveStock` `stock.edit`. */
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
