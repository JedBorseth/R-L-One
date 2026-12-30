import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, NotFound, RowId, UnknownReference, ValidationFailed } from "./Common.ts";

/** The sheets a rule is for, in sixteenths of an inch; null is no limit that way. */
interface SheetRange {
  readonly minWidth16ths: number | null;
  readonly maxWidth16ths: number | null;
  readonly minLength16ths: number | null;
  readonly maxLength16ths: number | null;
}

/**
 * Who board of a grade (which names its flute) is bought from first: for every sheet, or for
 * sheets of a size range. Width runs across the flutes' way and length along, as on an order
 * sheet; the two never swap.
 */
export class BoardSupplierRule extends Schema.Class<BoardSupplierRule>("BoardSupplierRule")({
  id: RowId,
  materialId: RowId,
  grade: Schema.String,
  supplierCode: AccountCode,
  supplierName: Schema.String,
  minWidth16ths: Schema.NullOr(Schema.Int),
  maxWidth16ths: Schema.NullOr(Schema.Int),
  minLength16ths: Schema.NullOr(Schema.Int),
  maxLength16ths: Schema.NullOr(Schema.Int),
  notes: Schema.String,
  /** The supplier still sells the grade; when it does not, the rule is passed over. */
  sells: Schema.Boolean,
  /** Who last changed it, and when (ISO timestamp); null when nobody is recorded. */
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
}) {}

/** Whether a rule is for some sheets only. */
export const isSizedRule = (r: SheetRange): boolean =>
  r.minWidth16ths !== null ||
  r.maxWidth16ths !== null ||
  r.minLength16ths !== null ||
  r.maxLength16ths !== null;

const within = (size: number, min: number | null, max: number | null) =>
  size > 0 && size >= (min ?? 0) && size <= (max ?? Number.POSITIVE_INFINITY);

/** Whether some sheet falls under both of two rules for one grade. */
export const rulesOverlap = (a: SheetRange, b: SheetRange): boolean => {
  const meet = (
    min1: number | null,
    max1: number | null,
    min2: number | null,
    max2: number | null,
  ) =>
    (min1 ?? 0) <= (max2 ?? Number.POSITIVE_INFINITY) &&
    (min2 ?? 0) <= (max1 ?? Number.POSITIVE_INFINITY);
  return (
    meet(a.minWidth16ths, a.maxWidth16ths, b.minWidth16ths, b.maxWidth16ths) &&
    meet(a.minLength16ths, a.maxLength16ths, b.minLength16ths, b.maxLength16ths)
  );
};

/**
 * The supplier to propose for a sheet of a grade: the one of the rule for its size, else of the
 * grade's rule for every size. A rule whose supplier `sells` nothing of the grade now is passed
 * over; null when none is left.
 */
export const preferredBoardSupplier = (
  rules: ReadonlyArray<SheetRange & { readonly materialId: number; readonly supplierCode: string }>,
  sheet: {
    readonly materialId: number;
    readonly width16ths: number;
    readonly length16ths: number;
  },
  sells: (supplierCode: string) => boolean,
): string | null => {
  const open = rules.filter((r) => r.materialId === sheet.materialId && sells(r.supplierCode));
  const sized = open.find(
    (r) =>
      isSizedRule(r) &&
      within(sheet.width16ths, r.minWidth16ths, r.maxWidth16ths) &&
      within(sheet.length16ths, r.minLength16ths, r.maxLength16ths),
  );
  return (sized ?? open.find((r) => !isSizedRule(r)))?.supplierCode ?? null;
};

/** Up to 300". */
const SheetLimit = Schema.NullOr(
  Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(4800)),
);

export const SaveBoardSupplierRulePayload = Schema.Struct({
  /** The rule to change; left out to add one. */
  id: Schema.optionalKey(RowId),
  materialId: RowId,
  supplierCode: AccountCode,
  minWidth16ths: SheetLimit,
  maxWidth16ths: SheetLimit,
  minLength16ths: SheetLimit,
  maxLength16ths: SheetLimit,
  notes: Schema.String.check(Schema.isMaxLength(500)),
});
export type SaveBoardSupplierRulePayload = typeof SaveBoardSupplierRulePayload.Type;

/** Setup > Board grades > Preferred suppliers. */
export class BoardSupplierRuleRpcs extends RpcGroup.make(
  Rpc.make("listBoardSupplierRules", { success: Schema.Array(BoardSupplierRule) }),
  /**
   * Adds or changes a rule. Refused (ValidationFailed) when the supplier does not sell the
   * grade, or the grade has a rule for some of the same sheets.
   */
  Rpc.make("saveBoardSupplierRule", {
    payload: SaveBoardSupplierRulePayload,
    success: BoardSupplierRule,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("removeBoardSupplierRule", {
    payload: { id: RowId },
    error: NotFound,
  }),
).middleware(Authentication) {}
