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
 * (OrderlineBOX "stereo", PCKe022) RL Packaging keeps, with where it is and what state it is
 * in. A spec names its die and plate by number (`dieRef`, `printRef`), so the register shows
 * which specs use each tool. Dies and plates are bought on tooling purchase orders (Trello card
 * 69): receiving one creates or updates its record, and the record shows what it cost next to
 * what the customer was charged for it. A won quote that needs a new die or plate proposes it
 * on Tooling to order (`ToolingNeed`).
 */

export const ToolingKind = Schema.Literals(["die", "plate"]);
export type ToolingKind = typeof ToolingKind.Type;

/**
 * A die's type: the code of one of the die types Setup > Die types keeps (Trello card 88), e.g.
 * "flatbed" or "rotary". The code never changes; the type's name ("66\" Rotary") can.
 */
export const DieType = Schema.String.check(Schema.isPattern(/^[a-z0-9_]{1,30}$/));
export type DieType = typeof DieType.Type;

/** A die type's name as staff see it: 1-40 characters, trimmed. */
export const DieTypeName = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(40));

/**
 * A type of cutting die (Setup > Die types): Flatbed, 66" Rotary, Pioneer and the rest. A
 * retired type stays on the dies that have it but can't be picked again.
 */
export class DieTypeSetup extends Schema.Class<DieTypeSetup>("DieTypeSetup")({
  code: DieType,
  name: Schema.String,
  /** Its place in pickers and lists, from 1. */
  sortOrder: Schema.Int,
  retired: Schema.Boolean,
  /** Dies in use (not retired) of this type. */
  dieCount: Schema.Int,
}) {}

/** A tool still in use is good, worn or damaged; a retired one is kept for the record only. */
export const ToolingCondition = Schema.Literals(toolingConditions);
export type ToolingCondition = typeof ToolingCondition.Type;

/** The conditions a tool in use can be put in. Retiring has its own RPC. */
export const InUseCondition = Schema.Literals(["good", "worn", "damaged"]);
export type InUseCondition = typeof InUseCondition.Type;

/** A die or plate number as marked on the tool, e.g. "RL-0310-0". 1-30 characters, trimmed. */
export const ToolingNumber = Schema.String.pipe(Schema.check(Schema.isPattern(/^\S(.{0,28}\S)?$/)));

/** A plate set's ink colours: at most six. */
export const ToolingColours = Schema.Array(Schema.NonEmptyString).pipe(
  Schema.check(Schema.isMaxLength(6)),
);
const Colours = ToolingColours;

/** A spec whose current version names a tool, with what OrderlineBOX's lists show of it. */
export class ToolingSpecUse extends Schema.Class<ToolingSpecUse>("ToolingSpecUse")({
  specNo: ItemNo,
  customerCode: Schema.String,
  customerName: Schema.String,
  styleNo: Schema.NullOr(Schema.String),
  /** Board grade, from the supplier material or the stock board. */
  grade: Schema.NullOr(Schema.String),
}) {}

/**
 * A die or plate set marked as needing repair (Trello card 105), and how it was put right:
 * marked repaired by hand, back from a tooling PO line (a repair, or a replacement), or retired.
 * Open while `repairedAt` is null.
 */
export class ToolingRepair extends Schema.Class<ToolingRepair>("ToolingRepair")({
  id: RowId,
  /** What is wrong, as staff wrote it. */
  note: Schema.String,
  flaggedAt: Schema.Date,
  /** Who flagged it (their name); null once that user is gone. */
  flaggedBy: Schema.NullOr(Schema.String),
  repairedAt: Schema.NullOr(Schema.Date),
  repairedBy: Schema.NullOr(Schema.String),
  /** How it was put right, e.g. "Rule replaced" or "Back from PO 123 line 1". */
  repairedNote: Schema.String,
  /** The tooling PO whose line came back with it repaired or replaced. */
  poNo: Schema.NullOr(Schema.Int),
}) {}

/** What is wrong with a tool needing repair: 1-500 characters, trimmed. */
export const ToolingRepairNote = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500));

/** A tooling PO line that bought (or is buying) a tool: a new one, a replacement or a spare. */
export class ToolingPurchase extends Schema.Class<ToolingPurchase>("ToolingPurchase")({
  poNo: Schema.Int,
  lineNo: Schema.Int,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  orderDate: IsoDate,
  /** The PO line's status: open, part_received, complete or cancelled. */
  status: Schema.String,
  /** Its value in the home currency; `null` without `costs.view`. */
  cost: Schema.NullOr(Schema.Number),
  /** What customers were charged for it (`PurchaseOrderLineTooling.charge`). */
  charge: Schema.NullOr(Schema.Number),
  /** A repair of the tool, not a new one or a replacement. */
  repair: Schema.Boolean,
  /**
   * What the receiver found (Trello card 114): whether it matched the CAD or artwork; null until
   * it was received, and for lines received before this was asked.
   */
  matches: Schema.NullOr(Schema.Boolean),
  /** What did not match, as the receiver wrote it. */
  checkNote: Schema.String,
  checkedAt: Schema.NullOr(Schema.Date),
  checkedBy: Schema.NullOr(Schema.String),
}) {}

export class Tooling extends Schema.Class<Tooling>("Tooling")({
  id: RowId,
  kind: ToolingKind,
  number: Schema.String,
  description: Schema.String,
  /** Dies only. */
  dieType: Schema.NullOr(DieType),
  /** The die type's name, e.g. "66\" Rotary"; null without a type. */
  dieTypeName: Schema.NullOr(Schema.String),
  /** Plates only: the ink colours the plate set prints. */
  colours: Schema.Array(Schema.String),
  /** Sheet (die) or plate size; 0 when not recorded. */
  length16ths: Sixteenths,
  width16ths: Sixteenths,
  /** Dies only: blanks cut per sheet; 0 when not recorded. */
  numberUp: NonNegativeInt,
  /** Who made it, as free text. */
  maker: Schema.String,
  /** Where it is kept, e.g. "Shelf 12 B". */
  location: Schema.String,
  condition: ToolingCondition,
  conditionNote: Schema.String,
  retiredOn: Schema.NullOr(IsoDate),
  /** When its own details last changed; sent back as `seenUpdatedAt` when saving it. */
  updatedAt: Schema.Date,
  /** Specs whose current version names this tool (`dieRef` or `printRef`), newest first. */
  specNos: Schema.Array(ItemNo),
  /** The same specs with their customer, style and board grade. */
  specs: Schema.Array(ToolingSpecUse),
  /**
   * When a job last ran with this tool: the latest production booking on a job (not
   * cancelled) whose spec version names it, else the latest such job's completion date.
   * Null when no job has used it.
   */
  lastUsedOn: Schema.NullOr(IsoDate),
  /**
   * How many jobs have run with it: jobs (not cancelled) whose spec version names it that have a
   * production booking or are complete.
   */
  jobsRun: NonNegativeInt,
  /** The tooling PO lines for it, newest first. */
  purchases: Schema.Array(ToolingPurchase),
  /**
   * What it cost: the home-currency value of its tooling PO lines that are not cancelled.
   * `null` when none, and without `costs.view`.
   */
  cost: Schema.NullOr(Schema.Number),
  /** What customers were charged for it on those lines; `null` as `cost`. */
  charge: Schema.NullOr(Schema.Number),
  /** How many files (CAD drawings, PDFs, photos) are kept with it (Trello card 85). */
  fileCount: NonNegativeInt,
  /** Its open repair flag: it needs repair (Trello card 105). Null when it does not. */
  repair: Schema.NullOr(ToolingRepair),
  /** Every repair flag it has had, newest first, the open one included. */
  repairs: Schema.Array(ToolingRepair),
}) {}

/**
 * An open order line or job whose item (the version it is for) names a tool needing repair:
 * the repair has to be done before that job runs.
 */
export class ToolingRepairUse extends Schema.Class<ToolingRepairUse>("ToolingRepairUse")({
  /** The sales order and line; null for a job made for stock. */
  salesOrderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  /** Its open or in-progress job; null while the line has none. */
  woNo: Schema.NullOr(Schema.Int),
  specNo: ItemNo,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The job's due date, else the order line's. */
  dueOn: Schema.NullOr(IsoDate),
}) {}

/**
 * A die or plate set needing repair that open orders or jobs need (Trello card 105), with them,
 * soonest due first, and the open tooling PO line sending it for repair (or replacing it).
 */
export class ToolingRepairNeed extends Schema.Class<ToolingRepairNeed>("ToolingRepairNeed")({
  toolingId: RowId,
  kind: ToolingKind,
  number: Schema.String,
  description: Schema.String,
  /** The open repair flag. */
  repair: ToolingRepair,
  uses: Schema.Array(ToolingRepairUse),
  /**
   * The open tooling PO line (not received, not cancelled) for this tool, repair or
   * replacement; null while none is raised.
   */
  poNo: Schema.NullOr(Schema.Int),
  poDueOn: Schema.NullOr(IsoDate),
  /** When that PO went to the supplier (printed or marked sent); null while it has not. */
  poSentAt: Schema.NullOr(Schema.Date),
  /** Who to send it to: the supplier of the latest tooling PO line for this tool. */
  suggestedSupplierCode: Schema.NullOr(Schema.String),
  suggestedSupplierName: Schema.NullOr(Schema.String),
}) {}

export const ListToolingRepairsQuery = Schema.Struct({
  /** Only uses on this sales order. */
  salesOrderNo: Schema.optionalKey(Schema.Int),
  /** Only this job. */
  woNo: Schema.optionalKey(Schema.Int),
});
export type ListToolingRepairsQuery = typeof ListToolingRepairsQuery.Type;

/**
 * Where a proposed die or plate is: still to order, on a tooling PO line (not cancelled), or
 * dismissed (not to be bought after all).
 */
export const ToolingNeedState = Schema.Literals(["to_order", "ordered", "dismissed"]);
export type ToolingNeedState = typeof ToolingNeedState.Type;

/**
 * Tooling to order: a new die or plate set a won quote said it needs ("New die needed", "New
 * print plate needed"), proposed when the quote was converted, the way Board to order proposes
 * board. Nothing is bought until someone raises the tooling PO.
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
  /** The quote it came from; null once that quote is gone. */
  quoteNo: Schema.NullOr(Schema.Int),
  quoteReference: Schema.NullOr(Schema.String),
  /** The die's number when the item already names it (a new die can have one); "" when not. */
  dieNumber: Schema.String,
  /** Plates only. */
  colours: Schema.Array(Schema.String),
  /** The quote's die or plate charge, home currency; `null` without `costs.view`. */
  charge: Schema.NullOr(Schema.Number),
  /**
   * Who to buy it from, as on file: the active supplier of the latest tooling PO line (not
   * cancelled) for the same kind of tool on this item, else for that kind on any item. Raising
   * its PO starts with this supplier picked. Null when no die or plate was bought yet.
   */
  suggestedSupplierCode: Schema.NullOr(Schema.String),
  suggestedSupplierName: Schema.NullOr(Schema.String),
  /** The tooling PO line it is on, with that line's due date and status. */
  poNo: Schema.NullOr(Schema.Int),
  poLineId: Schema.NullOr(RowId),
  poDueOn: Schema.NullOr(IsoDate),
  /** When that PO went to the supplier (printed or marked sent); null while it has not. */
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
  colours: Schema.optionalKey(Colours),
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
  /** Setting a condition on a retired tool puts it back in use. */
  condition: Schema.optionalKey(InUseCondition),
  /**
   * `updatedAt` on the screen this change was made from. Given, the save is refused
   * (`InvalidState`) when the tool has changed since: a colleague may have retired it.
   */
  seenUpdatedAt: Schema.optionalKey(Schema.Date),
});
export type UpdateToolingInput = typeof UpdateToolingInput.Type;

/** The most months a die or plate can be asked about, or kept for, without a job. */
export const MAX_TOOLING_MONTHS = 120;
const ToolingMonths = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: MAX_TOOLING_MONTHS }),
);

export const ListToolingQuery = Schema.Struct({
  kind: Schema.optionalKey(ToolingKind),
  /**
   * Number, description, location, maker or note contains; or the number or customer of an item
   * made with it.
   */
  search: Schema.optionalKey(Schema.String),
  condition: Schema.optionalKey(ToolingCondition),
  /** Include retired tools (always included when `condition` is retired). */
  includeRetired: Schema.optionalKey(Schema.Boolean),
  /** Only the tools this item's current version names (its die and plate references). */
  specNo: Schema.optionalKey(ItemNo),
  /** Only tools flagged as needing repair. */
  needsRepair: Schema.optionalKey(Schema.Boolean),
  /**
   * Only tools of about this size, in sixteenths, the first two either way round: two sizes match
   * the tool's own size or the inside length × width of an item that uses it; a third is that
   * item's depth, so three match items only. Each may be `SPEC_SIZE_TOLERANCE_16THS` out.
   */
  size16ths: Schema.optionalKey(
    Schema.Array(Sixteenths.check(atMost("sixteenths"))).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(3),
    ),
  ),
  /**
   * Only tools to consider scrapping: no job has run with them for this many months (a tool never
   * used counts from the day it was added) and no open order or job needs them.
   */
  unusedMonths: Schema.optionalKey(ToolingMonths),
});
export type ListToolingQuery = typeof ListToolingQuery.Type;

/**
 * How long a die or plate is kept after a job last ran with it, in months (Setup > Die types).
 * The disposal list is those unused for longer; nothing is retired by itself.
 */
export class ToolingSettings extends Schema.Class<ToolingSettings>("ToolingSettings")({
  keepMonths: ToolingMonths,
}) {}

/** A die or plate number items name that the register doesn't have. */
export class ToolingGap extends Schema.Class<ToolingGap>("ToolingGap")({
  /** As the items write it. */
  number: Schema.String,
  /** The items whose current version names it, by number. */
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
      /** Why it was retired; replaces the condition note when given. */
      note: Schema.optionalKey(Schema.String),
    },
    success: Tooling,
    error: NotFound,
  }),
  /**
   * Names the tool on an item (`linked`), or takes it off: sets the current version's die or
   * print reference to the tool's number, or clears it when it names this tool.
   */
  Rpc.make("linkToolingSpec", {
    payload: { id: RowId, specNo: ItemNo, linked: Schema.Boolean },
    success: Tooling,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Flags a die or plate set as needing repair, with what is wrong (Trello card 105). Flagging
   * one already flagged changes the note. Refused for a retired tool.
   */
  Rpc.make("flagToolingRepair", {
    payload: { id: RowId, note: ToolingRepairNote },
    success: Tooling,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Clears a tool's repair flag: it is fixed. Refused when it is not flagged. */
  Rpc.make("markToolingRepaired", {
    payload: {
      id: RowId,
      /** How it was put right. */
      note: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(500)))),
    },
    success: Tooling,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Dies and plates needing repair that open order lines or jobs need (their item's version
   * names the tool), each with those lines and jobs. Filtered to an order or a job, only the
   * tools it needs.
   */
  Rpc.make("listToolingRepairs", {
    payload: ListToolingRepairsQuery,
    success: Schema.Array(ToolingRepairNeed),
  }),
  /** Numbers that items not archived name as their die or plates and the register lacks. */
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
  /** Every die type, in order, retired ones included. */
  Rpc.make("listDieTypes", {
    success: Schema.Array(DieTypeSetup),
  }),
  /** Adds a die type (no `code`), or renames one. Names are unique, ignoring case. */
  Rpc.make("saveDieType", {
    payload: { code: Schema.optionalKey(DieType), name: DieTypeName },
    success: DieTypeSetup,
    error: Schema.Union([NotFound, AlreadyExists]),
  }),
  /** Retires a die type (it can't be picked for a die again) or brings it back. */
  Rpc.make("setDieTypeRetired", {
    payload: { code: DieType, retired: Schema.Boolean },
    success: DieTypeSetup,
    error: NotFound,
  }),
  /** Puts the die types in this order; every type, each once. */
  Rpc.make("reorderDieTypes", {
    payload: { codes: Schema.Array(DieType) },
    success: Schema.Array(DieTypeSetup),
    error: ValidationFailed,
  }),
  Rpc.make("listToolingNeeds", {
    payload: ListToolingNeedsQuery,
    success: Schema.Array(ToolingNeed),
  }),
  /** Not to be bought after all; refused once it is on a PO line. */
  Rpc.make("dismissToolingNeed", {
    payload: { id: RowId, note: Schema.optionalKey(Schema.String) },
    success: ToolingNeed,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Puts a dismissed proposal back to order. */
  Rpc.make("restoreToolingNeed", {
    payload: { id: RowId },
    success: ToolingNeed,
    error: NotFound,
  }),
).middleware(Authentication) {}
