import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AlreadyExists, IsoDate, NotFound, RowId, Sixteenths, ValidationFailed } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { toolingConditions } from "./literals.ts";

/**
 * The tooling register: every cutting die (OrderlineBOX "forme", PCKe021) and printing plate
 * (OrderlineBOX "stereo", PCKe022) RL Packaging keeps, with where it is and what state it is
 * in. The owner's go-live answer (Q8) asked for number, location and condition only: who owns
 * a tool, charging for it and tooling purchase orders are left out. A spec names its die and
 * plate by number (`dieRef`, `printRef`), so the register shows which specs use each tool.
 */

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

export const ToolingKind = Schema.Literals(["die", "plate"]);
export type ToolingKind = typeof ToolingKind.Type;

/** How a die cuts: on a flatbed die cutter, a rotary die cutter, or the Jumbo. */
export const DieType = Schema.Literals(["flatbed", "rotary", "jumbo"]);
export type DieType = typeof DieType.Type;

/** A tool still in use is good, worn or damaged; a retired one is kept for the record only. */
export const ToolingCondition = Schema.Literals(toolingConditions);
export type ToolingCondition = typeof ToolingCondition.Type;

/** The conditions a tool in use can be put in. Retiring has its own RPC. */
export const InUseCondition = Schema.Literals(["good", "worn", "damaged"]);
export type InUseCondition = typeof InUseCondition.Type;

/** A die or plate number as marked on the tool, e.g. "RL-0310-0". 1-30 characters, trimmed. */
export const ToolingNumber = Schema.String.pipe(Schema.check(Schema.isPattern(/^\S(.{0,28}\S)?$/)));

const Colours = Schema.Array(Schema.NonEmptyString).pipe(Schema.check(Schema.isMaxLength(6)));

/** A spec whose current version names a tool, with what OrderlineBOX's lists show of it. */
export class ToolingSpecUse extends Schema.Class<ToolingSpecUse>("ToolingSpecUse")({
  specNo: ItemNo,
  customerCode: Schema.String,
  customerName: Schema.String,
  styleNo: Schema.NullOr(Schema.String),
  /** Board grade, from the supplier material or the stock board. */
  grade: Schema.NullOr(Schema.String),
}) {}

export class Tooling extends Schema.Class<Tooling>("Tooling")({
  id: RowId,
  kind: ToolingKind,
  number: Schema.String,
  description: Schema.String,
  /** Dies only. */
  dieType: Schema.NullOr(DieType),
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
}) {}

const ToolingPatchFields = {
  description: Schema.optionalKey(Schema.String),
  dieType: Schema.optionalKey(Schema.NullOr(DieType)),
  colours: Schema.optionalKey(Colours),
  length16ths: Schema.optionalKey(Sixteenths),
  width16ths: Schema.optionalKey(Sixteenths),
  numberUp: Schema.optionalKey(NonNegativeInt),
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
});
export type UpdateToolingInput = typeof UpdateToolingInput.Type;

export const ListToolingQuery = Schema.Struct({
  kind: Schema.optionalKey(ToolingKind),
  /** Number, description, location, maker or note contains. */
  search: Schema.optionalKey(Schema.String),
  condition: Schema.optionalKey(ToolingCondition),
  /** Include retired tools (always included when `condition` is retired). */
  includeRetired: Schema.optionalKey(Schema.Boolean),
});
export type ListToolingQuery = typeof ListToolingQuery.Type;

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
    error: Schema.Union([NotFound, AlreadyExists, ValidationFailed]),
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
).middleware(Authentication) {}
