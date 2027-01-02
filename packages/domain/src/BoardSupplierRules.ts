import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, NotFound, RowId, UnknownReference, ValidationFailed } from "./Common.ts";

type RuleScope = Schema.Struct.Type<typeof RuleScopeFields>;

/** What a rule is for; null is no limit that way. */
const RuleScopeFields = {
  minWidth16ths: Schema.NullOr(Schema.Int),
  maxWidth16ths: Schema.NullOr(Schema.Int),
  minLength16ths: Schema.NullOr(Schema.Int),
  maxLength16ths: Schema.NullOr(Schema.Int),
  /** The order's: from `minMsf`, up to but not at `maxMsf`. */
  minMsf: Schema.NullOr(Schema.Number),
  maxMsf: Schema.NullOr(Schema.Number),
  /** Null for everyone's board. */
  customerCode: Schema.NullOr(AccountCode),
};

/**
 * Who board of a grade (which names its flute) is bought from first. Width runs across the flutes'
 * way and length along, as on an order sheet; the two never swap.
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
  /** When the supplier no longer sells the grade, the rule is passed over. */
  sells: Schema.Boolean,
  /** ISO timestamp; who is null when nobody is recorded. */
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
}) {}

/** As the quoting engine reads it. */
export const BoardSupplierPreference = Schema.Struct({
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  supplierCode: AccountCode,
  ...RuleScopeFields,
});
export type BoardSupplierPreference = typeof BoardSupplierPreference.Type;

type SheetScope = Omit<RuleScope, "minMsf" | "maxMsf" | "customerCode">;

/** For some sheets only. */
export const isSizedRule = (r: SheetScope): boolean =>
  r.minWidth16ths !== null ||
  r.maxWidth16ths !== null ||
  r.minLength16ths !== null ||
  r.maxLength16ths !== null;

/** For orders of some MSF only. */
export const isMsfRule = (r: Pick<RuleScope, "minMsf" | "maxMsf">): boolean =>
  r.minMsf !== null || r.maxMsf !== null;

const within = (size: number, min: number | null, max: number | null) =>
  size > 0 && size >= (min ?? 0) && size <= (max ?? Number.POSITIVE_INFINITY);

/** Two rules for one grade that some order falls under. */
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
 * Neither goes before the other: a rule for one customer goes before one for everyone, then one for
 * some sizes, then one for some MSF.
 */
export const sameRuleRank = (a: RuleScope, b: RuleScope): boolean => rankOf(a) === rankOf(b);
const rankOf = (r: RuleScope) =>
  (r.customerCode === null ? 0 : 4) + (isSizedRule(r) ? 2 : 0) + (isMsfRule(r) ? 1 : 0);

/** About to be bought or quoted. */
export interface BoardNeed {
  readonly width16ths: number;
  readonly length16ths: number;
  /** Left out when it isn't known, and rules for some MSF are passed over. */
  readonly msf?: number;
  /** Left out for stock. */
  readonly customerCode?: string | null;
}

/**
 * Among one grade's rules, by `rankOf`. One whose supplier `sells` nothing of the grade now is
 * passed over; null when none is left.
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
  /** Left out to add one. */
  id: Schema.optionalKey(RowId),
  materialId: RowId,
  supplierCode: AccountCode,
  minWidth16ths: SheetLimit,
  maxWidth16ths: SheetLimit,
  minLength16ths: SheetLimit,
  maxLength16ths: SheetLimit,
  /** From this many MSF, up to but not at the next. */
  minMsf: MsfLimit,
  maxMsf: MsfLimit,
  /** Null for everyone's. */
  customerCode: Schema.NullOr(AccountCode),
  notes: Schema.String.check(Schema.isMaxLength(500)),
});
export type SaveBoardSupplierRulePayload = typeof SaveBoardSupplierRulePayload.Type;

/** Setup > Board grades > Preferred suppliers. */
export class BoardSupplierRuleRpcs extends RpcGroup.make(
  Rpc.make("listBoardSupplierRules", { success: Schema.Array(BoardSupplierRule) }),
  /**
   * Refused (ValidationFailed) when the supplier does not sell the grade, or the grade has a rule
   * limited the same way for some of the same sheets.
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
