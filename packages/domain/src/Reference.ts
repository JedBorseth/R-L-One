import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { Code, NonNegative, NotFound, Paging, PositiveInt, ValidationFailed } from "./Common.ts";

/**
 * The small code tables of OrderlineBOX (reps, units, tax codes, delivery codes, ...), kept
 * in one table keyed by `(kind, code)`, and the document number sequences.
 */

/** The `reference_codes.kind` values. Keep in step with the migration's CHECK list. */
export const ReferenceCodeKind = Schema.Literals([
  "rep",
  "sales_coordinator",
  "area",
  "classification",
  "market",
  "sector",
  "enquiry_source",
  "lapsed_reason",
  "lost_reason",
  "outcome",
  "delivery_code",
  "zone",
  "crm_task_type",
  "unit",
  "pallet_type",
  "currency",
  "tax_code",
  "operation_code",
  "cost_centre",
  "outside_process",
  "reason",
  "operator",
  "warehouse",
  "location",
  "standard_po_note",
  "charge_type",
]);
export type ReferenceCodeKind = typeof ReferenceCodeKind.Type;

/** A unit of sale or purchase: what it measures and how many it prices per (THO = 1000). */
export const UnitAttributes = Schema.Struct({
  unitType: Schema.Literals(["quantity", "measure", "weight", "pallet"]),
  /** Quantity one price covers: 1 each, 100, 1000. 0 = a lot price for the whole line. */
  perValue: NonNegative,
});

/** A sales or purchase tax rate. */
export const TaxCodeAttributes = Schema.Struct({ ratePct: NonNegative });

/** A customer classification with its target margin range. */
export const ClassificationAttributes = Schema.Struct({
  marginFromPct: Schema.Number,
  marginToPct: Schema.Number,
});

/** A delivery code or transport zone with its delivery price per unit. */
export const DeliveryPriceAttributes = Schema.Struct({
  price: Schema.optionalKey(NonNegative),
  /** Unit code the price is per (e.g. "PAL"). */
  priceUnit: Schema.optionalKey(Code),
});

/** Attributes of kinds that carry none in particular: any JSON object. */
export const LooseAttributes = Schema.Record(Schema.String, Schema.Unknown);

/** The attribute schema `upsertReferenceCode` checks each kind against. */
export const referenceAttributesSchema = (kind: ReferenceCodeKind) => {
  switch (kind) {
    case "unit":
      return UnitAttributes;
    case "tax_code":
      return TaxCodeAttributes;
    case "classification":
      return ClassificationAttributes;
    case "delivery_code":
    case "zone":
      return DeliveryPriceAttributes;
    default:
      return LooseAttributes;
  }
};

export class ReferenceCode extends Schema.Class<ReferenceCode>("ReferenceCode")({
  kind: ReferenceCodeKind,
  code: Code,
  description: Schema.String,
  /** Kind-specific values; see `referenceAttributesSchema`. */
  attributes: LooseAttributes,
  sortOrder: Schema.Int,
  active: Schema.Boolean,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
}) {}

/** A document number series and the number it hands out next. */
export class NumberSequence extends Schema.Class<NumberSequence>("NumberSequence")({
  name: Schema.String,
  nextValue: PositiveInt,
  /** The last number the series may hand out, so it never runs into another; null = none. */
  maxValue: Schema.NullOr(PositiveInt),
}) {}

export class ReferenceRpcs extends RpcGroup.make(
  /** Codes of one kind by sort order, active only unless `includeInactive`. */
  Rpc.make("listReferenceCodes", {
    payload: {
      kind: ReferenceCodeKind,
      includeInactive: Schema.optionalKey(Schema.Boolean),
      ...Paging,
    },
    success: Schema.Array(ReferenceCode),
  }),
  /**
   * Add a code or change one. Omitted fields keep their value (new codes get defaults).
   * `attributes` replaces the stored attributes and must match the kind's schema.
   */
  Rpc.make("upsertReferenceCode", {
    payload: {
      kind: ReferenceCodeKind,
      code: Code,
      description: Schema.optionalKey(Schema.String),
      attributes: Schema.optionalKey(LooseAttributes),
      sortOrder: Schema.optionalKey(Schema.Int),
    },
    success: ReferenceCode,
    error: ValidationFailed,
  }),
  /** Retire (`active: false`) or restore a code. Codes are never deleted. */
  Rpc.make("setReferenceCodeActive", {
    payload: { kind: ReferenceCodeKind, code: Code, active: Schema.Boolean },
    success: ReferenceCode,
    error: NotFound,
  }),
  Rpc.make("listNumberSequences", {
    success: Schema.Array(NumberSequence),
  }),
  /**
   * Raise the next number of a series (to continue OrderlineBOX's numbers). Never lowers,
   * and never past the series' `maxValue`.
   */
  Rpc.make("setNumberSequence", {
    payload: { name: Schema.String, nextValue: PositiveInt },
    success: NumberSequence,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
).middleware(Authentication) {}
