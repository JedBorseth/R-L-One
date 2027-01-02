import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AlreadyExists,
  atMost,
  InvalidState,
  IsoDate,
  NonNegativeInt,
  NotFound,
  RowId,
  Sixteenths,
  ValidationFailed,
} from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { toolingConditions } from "./literals.ts";

/**
 * The tooling register: every cutting die (OrderlineBOX "forme", PCKe021) and printing plate
 * ("stereo", PCKe022) RL Packaging keeps. A spec names its die and plate by number (`dieRef`,
 * `printRef`). They are bought on tooling purchase orders (Trello card 69): receiving one creates
 * or updates its record. A won quote that needs a new one proposes it on Tooling to order
 * (`ToolingNeed`).
 */

export const ToolingKind = Schema.Literals(["die", "plate"]);
export type ToolingKind = typeof ToolingKind.Type;

/**
 * A code from Setup > Die types (Trello card 88), e.g. "flatbed". It never changes; the type's name
 * ("66\" Rotary") can.
 */
export const DieType = Schema.String.check(Schema.isPattern(/^[a-z0-9_]{1,30}$/));

export const DieTypeName = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(40));

/** A retired type stays on the dies that have it but can't be picked again. */
export class DieTypeSetup extends Schema.Class<DieTypeSetup>("DieTypeSetup")({
  code: DieType,
  name: Schema.String,
  /** From 1. */
  sortOrder: Schema.Int,
  retired: Schema.Boolean,
  /** Not retired. */
  dieCount: Schema.Int,
}) {}

/** A retired one is kept for the record only. */
export const ToolingCondition = Schema.Literals(toolingConditions);
export type ToolingCondition = typeof ToolingCondition.Type;

export const InUseCondition = Schema.Literals(["good", "worn", "damaged"]);
export type InUseCondition = typeof InUseCondition.Type;

/** As marked on the tool, e.g. "RL-0310-0". */
export const ToolingNumber = Schema.String.check(Schema.isPattern(/^\S(.{0,28}\S)?$/));

export const ToolingColours = Schema.Array(Schema.NonEmptyString).check(Schema.isMaxLength(6));

/** Its current version names the tool. */
export class ToolingSpecUse extends Schema.Class<ToolingSpecUse>("ToolingSpecUse")({
  specNo: ItemNo,
  customerCode: Schema.String,
  customerName: Schema.String,
  styleNo: Schema.NullOr(Schema.String),
  /** From the supplier material or the stock board. */
  grade: Schema.NullOr(Schema.String),
}) {}

/**
 * Marked as needing repair (Trello card 105). Closed when marked repaired by hand, back from a
 * tooling PO line (a repair, or a replacement), or retired. Open while `repairedAt` is null.
 */
export class ToolingRepair extends Schema.Class<ToolingRepair>("ToolingRepair")({
  id: RowId,
  note: Schema.String,
  flaggedAt: Schema.Date,
  /** Their name; null once that user is gone. */
  flaggedBy: Schema.NullOr(Schema.String),
  repairedAt: Schema.NullOr(Schema.Date),
  repairedBy: Schema.NullOr(Schema.String),
  /** e.g. "Rule replaced" or "Back from PO 123 line 1". */
  repairedNote: Schema.String,
  /** Its line came back with the tool repaired or replaced. */
  poNo: Schema.NullOr(Schema.Int),
}) {}

export const ToolingRepairNote = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500));

export class ToolingPurchase extends Schema.Class<ToolingPurchase>("ToolingPurchase")({
  poNo: Schema.Int,
  lineNo: Schema.Int,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  orderDate: IsoDate,
  /** Open, part_received, complete or cancelled. */
  status: Schema.String,
  /** In the home currency; `null` without `costs.view`. */
  cost: Schema.NullOr(Schema.Number),
  /** To customers (`PurchaseOrderLineTooling.charge`). */
  charge: Schema.NullOr(Schema.Number),
  /** Not a new one or a replacement. */
  repair: Schema.Boolean,
  /**
   * Whether it matched the CAD or artwork (Trello card 114); null until received, and for lines
   * received before this was asked.
   */
  matches: Schema.NullOr(Schema.Boolean),
  checkNote: Schema.String,
  checkedAt: Schema.NullOr(Schema.Date),
  checkedBy: Schema.NullOr(Schema.String),
}) {}

export class Tooling extends Schema.Class<Tooling>("Tooling")({
  id: RowId,
  kind: ToolingKind,
  number: Schema.String,
  description: Schema.String,
  dieType: Schema.NullOr(DieType),
  /** e.g. "66\" Rotary". */
  dieTypeName: Schema.NullOr(Schema.String),
  colours: Schema.Array(Schema.String),
  /** Sheet (die) or plate size; 0 when not recorded. */
  length16ths: Sixteenths,
  width16ths: Sixteenths,
  /** Dies only: blanks cut per sheet; 0 when not recorded. */
  numberUp: NonNegativeInt,
  maker: Schema.String,
  /** e.g. "Shelf 12 B". */
  location: Schema.String,
  condition: ToolingCondition,
  conditionNote: Schema.String,
  retiredOn: Schema.NullOr(IsoDate),
  /** Of its own details; sent back as `seenUpdatedAt` when saving it. */
  updatedAt: Schema.Date,
  /** Specs whose current version names it, newest first. */
  specNos: Schema.Array(ItemNo),
  /** The same specs. */
  specs: Schema.Array(ToolingSpecUse),
  /**
   * The latest production booking on a job (not cancelled) whose spec version names it, else the
   * latest such job's completion date.
   */
  lastUsedOn: Schema.NullOr(IsoDate),
  /**
   * Jobs (not cancelled) whose spec version names it that have a production booking or are
   * complete.
   */
  jobsRun: NonNegativeInt,
  purchases: Schema.Array(ToolingPurchase),
  /**
   * The home-currency value of its tooling PO lines that are not cancelled. `null` when none, and
   * without `costs.view`.
   */
  cost: Schema.NullOr(Schema.Number),
  /** To customers on those lines; `null` as `cost`. */
  charge: Schema.NullOr(Schema.Number),
  /** CAD drawings, PDFs, photos (Trello card 85). */
  fileCount: NonNegativeInt,
  /** Null when it needs none. */
  repair: Schema.NullOr(ToolingRepair),
  /** Newest first, the open one included. */
  repairs: Schema.Array(ToolingRepair),
}) {}

/**
 * An open order line or job whose item names a tool needing repair: that has to be done before the
 * job runs.
 */
export class ToolingRepairUse extends Schema.Class<ToolingRepairUse>("ToolingRepairUse")({
  /** The sales order and line; null for a job made for stock. */
  salesOrderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  /** Null while the line has none open. */
  woNo: Schema.NullOr(Schema.Int),
  specNo: ItemNo,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The job's, else the order line's. */
  dueOn: Schema.NullOr(IsoDate),
}) {}

/** Needed by open orders or jobs (Trello card 105), soonest due first. */
export class ToolingRepairNeed extends Schema.Class<ToolingRepairNeed>("ToolingRepairNeed")({
  toolingId: RowId,
  kind: ToolingKind,
  number: Schema.String,
  description: Schema.String,
  repair: ToolingRepair,
  uses: Schema.Array(ToolingRepairUse),
  /** The open tooling PO line for this tool, repair or replacement. */
  poNo: Schema.NullOr(Schema.Int),
  poDueOn: Schema.NullOr(IsoDate),
  /** Printed or marked sent. */
  poSentAt: Schema.NullOr(Schema.Date),
  /** The supplier of the latest tooling PO line for this tool. */
  suggestedSupplierCode: Schema.NullOr(Schema.String),
  suggestedSupplierName: Schema.NullOr(Schema.String),
}) {}

export const ListToolingRepairsQuery = Schema.Struct({
  /** Only uses on it. */
  salesOrderNo: Schema.optionalKey(Schema.Int),
  woNo: Schema.optionalKey(Schema.Int),
});
export type ListToolingRepairsQuery = typeof ListToolingRepairsQuery.Type;

/** `ordered` = on a tooling PO line (not cancelled); `dismissed` = not to be bought after all. */
export const ToolingNeedState = Schema.Literals(["to_order", "ordered", "dismissed"]);
export type ToolingNeedState = typeof ToolingNeedState.Type;

/**
 * A new die or plate set a won quote said it needs, proposed when the quote was converted. Nothing
 * is bought until someone raises the tooling PO.
 */
export class ToolingNeed extends Schema.Class<ToolingNeed>("ToolingNeed")({
  id: RowId,
  kind: ToolingKind,
  state: ToolingNeedState,
  specNo: ItemNo,
  itemDescription: Schema.String,
  customerCode: Schema.String,
  customerName: Schema.String,
  salesOrderNo: Schema.NullOr(Schema.Int),
  /** Null once that quote is gone. */
  quoteNo: Schema.NullOr(Schema.Int),
  quoteReference: Schema.NullOr(Schema.String),
  /** When the item already names it (a new die can have one); "" when not. */
  dieNumber: Schema.String,
  /** Plates only. */
  colours: Schema.Array(Schema.String),
  /** Home currency; `null` without `costs.view`. */
  charge: Schema.NullOr(Schema.Number),
  /**
   * The active supplier of the latest tooling PO line (not cancelled) for the same kind of tool on
   * this item, else for that kind on any item.
   */
  suggestedSupplierCode: Schema.NullOr(Schema.String),
  suggestedSupplierName: Schema.NullOr(Schema.String),
  poNo: Schema.NullOr(Schema.Int),
  poLineId: Schema.NullOr(RowId),
  poDueOn: Schema.NullOr(IsoDate),
  /** Printed or marked sent. */
  poSentAt: Schema.NullOr(Schema.Date),
  createdAt: Schema.Date,
  dismissedAt: Schema.NullOr(Schema.Date),
  dismissedBy: Schema.NullOr(Schema.String),
  dismissNote: Schema.String,
}) {}

export const ListToolingNeedsQuery = Schema.Struct({
  /** Omit for those to order. */
  state: Schema.optionalKey(ToolingNeedState),
  specNo: Schema.optionalKey(ItemNo),
  salesOrderNo: Schema.optionalKey(Schema.Int),
});
export type ListToolingNeedsQuery = typeof ListToolingNeedsQuery.Type;

const ToolingPatchFields = {
  description: Schema.optionalKey(Schema.String),
  dieType: Schema.optionalKey(Schema.NullOr(DieType)),
  colours: Schema.optionalKey(ToolingColours),
  length16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  width16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  numberUp: Schema.optionalKey(NonNegativeInt.check(atMost("few"))),
  maker: Schema.optionalKey(Schema.String),
  location: Schema.optionalKey(Schema.String),
  conditionNote: Schema.optionalKey(Schema.String),
};

export const CreateToolingInput = Schema.Struct({
  kind: ToolingKind,
  number: ToolingNumber,
  ...ToolingPatchFields,
  /** Defaults to good. */
  condition: Schema.optionalKey(InUseCondition),
});
export type CreateToolingInput = typeof CreateToolingInput.Type;

export const UpdateToolingInput = Schema.Struct({
  id: RowId,
  number: Schema.optionalKey(ToolingNumber),
  ...ToolingPatchFields,
  /** Setting one on a retired tool puts it back in use. */
  condition: Schema.optionalKey(InUseCondition),
  /**
   * `updatedAt` on the screen this change was made from: refused (`InvalidState`) when the tool has
   * changed since, as a colleague may have retired it.
   */
  seenUpdatedAt: Schema.optionalKey(Schema.Date),
});
export type UpdateToolingInput = typeof UpdateToolingInput.Type;

/** That a die or plate can be asked about, or kept for, without a job. */
export const MAX_TOOLING_MONTHS = 120;
const ToolingMonths = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: MAX_TOOLING_MONTHS }),
);

export const ListToolingQuery = Schema.Struct({
  kind: Schema.optionalKey(ToolingKind),
  /**
   * In the number, description, location, maker or note; or the number or customer of an item made
   * with it.
   */
  search: Schema.optionalKey(Schema.String),
  condition: Schema.optionalKey(ToolingCondition),
  /** Always included when `condition` is retired. */
  includeRetired: Schema.optionalKey(Schema.Boolean),
  /** Only the tools its current version names. */
  specNo: Schema.optionalKey(ItemNo),
  /** Only those flagged. */
  needsRepair: Schema.optionalKey(Schema.Boolean),
  /**
   * Sixteenths, the first two either way round: two sizes match the tool's own size or the inside
   * length × width of an item that uses it; a third is that item's depth, so three match items
   * only. Each may be `SPEC_SIZE_TOLERANCE_16THS` out.
   */
  size16ths: Schema.optionalKey(
    Schema.Array(Sixteenths.check(atMost("sixteenths"))).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(3),
    ),
  ),
  /**
   * To consider scrapping: no job has run with them for this many months (a tool never used counts
   * from the day it was added) and no open order or job needs them.
   */
  unusedMonths: Schema.optionalKey(ToolingMonths),
});
export type ListToolingQuery = typeof ListToolingQuery.Type;

/**
 * How long one is kept after a job last ran with it (Setup > Die types). The disposal list is those
 * unused for longer; nothing is retired by itself.
 */
export class ToolingSettings extends Schema.Class<ToolingSettings>("ToolingSettings")({
  keepMonths: ToolingMonths,
}) {}

/** A number items name that the register doesn't have. */
export class ToolingGap extends Schema.Class<ToolingGap>("ToolingGap")({
  /** As the items write it. */
  number: Schema.String,
  /** Their current version names it. */
  specNos: Schema.Array(ItemNo),
}) {}

export class ToolingRpcs extends RpcGroup.make(
  Rpc.make("listTooling", {
    payload: ListToolingQuery,
    success: Schema.Array(Tooling),
  }),
  Rpc.make("getTooling", {
    payload: { id: RowId },
    success: Tooling,
    error: NotFound,
  }),
  Rpc.make("createTooling", {
    payload: CreateToolingInput,
    success: Tooling,
    error: Schema.Union([AlreadyExists, ValidationFailed]),
  }),
  Rpc.make("updateTooling", {
    payload: UpdateToolingInput,
    success: Tooling,
    error: Schema.Union([NotFound, AlreadyExists, InvalidState, ValidationFailed]),
  }),
  Rpc.make("retireTooling", {
    payload: {
      id: RowId,
      /** Replaces the condition note when given. */
      note: Schema.optionalKey(Schema.String),
    },
    success: Tooling,
    error: NotFound,
  }),
  /**
   * Sets the current version's die or print reference to the tool's number, or clears it when it
   * names this tool.
   */
  Rpc.make("linkToolingSpec", {
    payload: { id: RowId, specNo: ItemNo, linked: Schema.Boolean },
    success: Tooling,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Flagging one already flagged changes the note. Refused for a retired tool. */
  Rpc.make("flagToolingRepair", {
    payload: { id: RowId, note: ToolingRepairNote },
    success: Tooling,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Refused when it is not flagged. */
  Rpc.make("markToolingRepaired", {
    payload: {
      id: RowId,
      note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
    },
    success: Tooling,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Filtered to an order or a job, only the tools it needs. */
  Rpc.make("listToolingRepairs", {
    payload: ListToolingRepairsQuery,
    success: Schema.Array(ToolingRepairNeed),
  }),
  /** Of items not archived. */
  Rpc.make("listToolingGaps", {
    payload: { kind: ToolingKind },
    success: Schema.Array(ToolingGap),
  }),
  Rpc.make("getToolingSettings", {
    success: ToolingSettings,
  }),
  Rpc.make("setToolingSettings", {
    payload: { keepMonths: ToolingMonths },
    success: ToolingSettings,
  }),
  Rpc.make("listDieTypes", {
    success: Schema.Array(DieTypeSetup),
  }),
  /** Adds one without a `code`, or renames it. Names are unique, ignoring case. */
  Rpc.make("saveDieType", {
    payload: { code: Schema.optionalKey(DieType), name: DieTypeName },
    success: DieTypeSetup,
    error: Schema.Union([NotFound, AlreadyExists]),
  }),
  /** `DieTypeSetup.retired`. */
  Rpc.make("setDieTypeRetired", {
    payload: { code: DieType, retired: Schema.Boolean },
    success: DieTypeSetup,
    error: NotFound,
  }),
  /** Every type, each once. */
  Rpc.make("reorderDieTypes", {
    payload: { codes: Schema.Array(DieType) },
    success: Schema.Array(DieTypeSetup),
    error: ValidationFailed,
  }),
  Rpc.make("listToolingNeeds", {
    payload: ListToolingNeedsQuery,
    success: Schema.Array(ToolingNeed),
  }),
  /** Refused once it is on a PO line. */
  Rpc.make("dismissToolingNeed", {
    payload: { id: RowId, note: Schema.optionalKey(Schema.String) },
    success: ToolingNeed,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("restoreToolingNeed", {
    payload: { id: RowId },
    success: ToolingNeed,
    error: NotFound,
  }),
).middleware(Authentication) {}
