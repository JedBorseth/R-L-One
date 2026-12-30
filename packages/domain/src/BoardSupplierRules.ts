import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, NotFound, RowId, UnknownReference, ValidationFailed } from "./Common.ts";

/** What a rule is for: sheet sizes in sixteenths of an inch; null is no limit that way. */
interface RuleScope {
  readonly minWidth16ths: number | null;
  readonly maxWidth16ths: number | null;
  readonly minLength16ths: number | null;
  readonly maxLength16ths: number | null;
  /** MSF of the order: from `minMsf`, up to but not at `maxMsf`. */
  readonly minMsf: number | null;
  readonly maxMsf: number | null;
  /** Only for this customer's board; null for everyone's. */
  readonly customerCode: string | null;
}

const RuleScopeFields = {
  minWidth16ths: Schema.NullOr(Schema.Int),
  maxWidth16ths: Schema.NullOr(Schema.Int),
  minLength16ths: Schema.NullOr(Schema.Int),
  maxLength16ths: Schema.NullOr(Schema.Int),
  minMsf: Schema.NullOr(Schema.Number),
  maxMsf: Schema.NullOr(Schema.Number),
  customerCode: Schema.NullOr(AccountCode),
};

/**
 * Who board of a grade (which names its flute) is bought from first: for every sheet, or for
 * sheets of a size range, orders of an MSF range or one customer's board. Width runs across the flutes' way and length along, as on an order
 * sheet; the two never swap.
 */
export class BoardSupplierRule extends Schema.Class<BoardSupplierRule>("BoardSupplierRule")({
  id: RowId,
  materialId: RowId,
  grade: Schema.String,
  supplierCode: AccountCode,
  supplierName: Schema.String,
  ...RuleScopeFields,
  customerName: Schema.NullOr(Schema.String),
  notes: Schema.String,
  /** The supplier still sells the grade; when it does not, the rule is passed over. */
  sells: Schema.Boolean,
  /** Who last changed it, and when (ISO timestamp); null when nobody is recorded. */
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
}) {}

/** A rule as the quoting engine reads it: its board by name, and the supplier. */
export const BoardSupplierPreference = Schema.Struct({
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  supplierCode: AccountCode,
  ...RuleScopeFields,
});
export type BoardSupplierPreference = typeof BoardSupplierPreference.Type;

type SheetScope = Omit<RuleScope, "minMsf" | "maxMsf" | "customerCode">;

/** Whether a rule is for some sheets only. */
export const isSizedRule = (r: SheetScope): boolean =>
  r.minWidth16ths !== null ||
  r.maxWidth16ths !== null ||
  r.minLength16ths !== null ||
  r.maxLength16ths !== null;

/** Whether a rule is for orders of some MSF only. */
export const isMsfRule = (r: Pick<RuleScope, "minMsf" | "maxMsf">): boolean =>
  r.minMsf !== null || r.maxMsf !== null;

const within = (size: number, min: number | null, max: number | null) =>
  size > 0 && size >= (min ?? 0) && size <= (max ?? Number.POSITIVE_INFINITY);

/** Whether some order for board falls under both of two rules for one grade. */
export const rulesOverlap = (a: RuleScope, b: RuleScope): boolean => {
  const meet = (
    min1: number | null,
    max1: number | null,
    min2: number | null,
    max2: number | null,
  ) =>
    (min1 ?? 0) <= (max2 ?? Number.POSITIVE_INFINITY) &&
    (min2 ?? 0) <= (max1 ?? Number.POSITIVE_INFINITY);
  return (
    a.customerCode === b.customerCode &&
    meet(a.minWidth16ths, a.maxWidth16ths, b.minWidth16ths, b.maxWidth16ths) &&
    meet(a.minLength16ths, a.maxLength16ths, b.minLength16ths, b.maxLength16ths) &&
    // One band ends where the next starts.
    (a.minMsf ?? 0) < (b.maxMsf ?? Number.POSITIVE_INFINITY) &&
    (b.minMsf ?? 0) < (a.maxMsf ?? Number.POSITIVE_INFINITY)
  );
};

/**
 * Whether two rules are limited in the same way, so that neither goes before the other: a rule
 * for one customer goes before one for everyone, then one for some sizes, then one for some MSF.
 */
export const sameRuleRank = (a: RuleScope, b: RuleScope): boolean => rankOf(a) === rankOf(b);
const rankOf = (r: RuleScope) =>
  (r.customerCode === null ? 0 : 4) + (isSizedRule(r) ? 2 : 0) + (isMsfRule(r) ? 1 : 0);

/** The board about to be bought or quoted, for `boardSupplierRuleFor`. */
export interface BoardNeed {
  readonly width16ths: number;
  readonly length16ths: number;
  /** The order's MSF; left out when it isn't known, and rules for some MSF are passed over. */
  readonly msf?: number;
  /** Whose board it is; left out for stock. */
  readonly customerCode?: string | null;
}

/**
 * The rule for a sheet among one grade's: this customer's before everyone's, one for its size
 * before one for every size, one for its MSF before one for any. A rule whose supplier `sells`
 * nothing of the grade now is passed over; null when none is left.
 */
export const boardSupplierRuleFor = <R extends RuleScope & { readonly supplierCode: string }>(
  rules: ReadonlyArray<R>,
  need: BoardNeed,
  sells: (supplierCode: string) => boolean,
): R | null => {
  const msf = need.msf ?? 0;
  const fits = rules.filter(
    (r) =>
      sells(r.supplierCode) &&
      (r.customerCode === null || r.customerCode === need.customerCode) &&
      (!isSizedRule(r) ||
        (within(need.width16ths, r.minWidth16ths, r.maxWidth16ths) &&
          within(need.length16ths, r.minLength16ths, r.maxLength16ths))) &&
      (!isMsfRule(r) ||
        (msf > 0 && msf >= (r.minMsf ?? 0) && msf < (r.maxMsf ?? Number.POSITIVE_INFINITY))),
  );
  return fits.reduce<R | null>(
    (best, r) => (best === null || rankOf(r) > rankOf(best) ? r : best),
    null,
  );
};

/** The supplier to propose for a sheet of a grade (`boardSupplierRuleFor`); null for none. */
export const preferredBoardSupplier = (
  rules: ReadonlyArray<RuleScope & { readonly materialId: number; readonly supplierCode: string }>,
  sheet: BoardNeed & { readonly materialId: number },
  sells: (supplierCode: string) => boolean,
): string | null =>
  boardSupplierRuleFor(
    rules.filter((r) => r.materialId === sheet.materialId),
    sheet,
    sells,
  )?.supplierCode ?? null;

/** Up to 300". */
const SheetLimit = Schema.NullOr(
  Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(4800)),
);

const MsfLimit = Schema.NullOr(
  Schema.Number.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(100_000)),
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
  /** The rule is for orders from this many MSF, up to but not at the next. */
  minMsf: MsfLimit,
  maxMsf: MsfLimit,
  /** Only for this customer's board; null for everyone's. */
  customerCode: Schema.NullOr(AccountCode),
  notes: Schema.String.check(Schema.isMaxLength(500)),
});
export type SaveBoardSupplierRulePayload = typeof SaveBoardSupplierRulePayload.Type;

/** Setup > Board grades > Preferred suppliers. */
export class BoardSupplierRuleRpcs extends RpcGroup.make(
  Rpc.make("listBoardSupplierRules", { success: Schema.Array(BoardSupplierRule) }),
  /**
   * Adds or changes a rule. Refused (ValidationFailed) when the supplier does not sell the
   * grade, or the grade has a rule limited the same way for some of the same sheets.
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
