import * as Schema from "effect/Schema";

/**
 * Building blocks shared by every RPC group.
 *
 * Wire conventions:
 * - Calendar dates are ISO strings (`IsoDate`, "2026-12-11"); instants are `Schema.Date`.
 * - Money and quantities are JSON numbers. Postgres keeps them as `numeric`.
 * - Dimensions are integer sixteenths of an inch (`Sixteenths`): 18 5/16" = 293.
 * - Optional inputs use `Schema.optionalKey`; nullable outputs use `Schema.NullOr`.
 */

/** A calendar date, "YYYY-MM-DD". */
export const IsoDate = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
  Schema.brand("IsoDate"),
);
export type IsoDate = typeof IsoDate.Type;

/** Integer sixteenths of an inch. */
export const Sixteenths = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

export const NonNegative = Schema.Number.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
export const Positive = Schema.Number.pipe(Schema.check(Schema.isGreaterThan(0)));
export const PositiveInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)));

/** Surrogate key of a database row. */
export const RowId = PositiveInt;

/** Account code for customers and suppliers: upper-case letters and digits, 1-10 chars. */
export const AccountCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z0-9]{1,10}$/)));

/** A code in one of the reference tables (rep, unit, tax code, ...). */
export const Code = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9 _./-]{1,20}$/)));

/** Up to `max` address lines. */
export const AddressLines = (max: number) =>
  Schema.Array(Schema.String).pipe(Schema.check(Schema.isMaxLength(max)));

/** Options for list endpoints. `limit` defaults to 100 and is capped at 500 by the server. */
export const Paging = {
  limit: Schema.optionalKey(PositiveInt),
  offset: Schema.optionalKey(Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)))),
};

/** A record the request names does not exist. */
export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  entity: Schema.String,
  key: Schema.String,
}) {}

/** A code given for a field is not in its reference table, or is inactive. */
export class UnknownReference extends Schema.TaggedError<UnknownReference>()("UnknownReference", {
  field: Schema.String,
  value: Schema.String,
}) {}

/** The record exists but is in a state that does not allow the change. */
export class InvalidState extends Schema.TaggedError<InvalidState>()("InvalidState", {
  entity: Schema.String,
  key: Schema.String,
  message: Schema.String,
}) {}

/** The request breaks a business rule that a schema cannot express. */
export class ValidationFailed extends Schema.TaggedError<ValidationFailed>()("ValidationFailed", {
  message: Schema.String,
}) {}

/** A record with this natural key already exists. */
export class AlreadyExists extends Schema.TaggedError<AlreadyExists>()("AlreadyExists", {
  entity: Schema.String,
  key: Schema.String,
}) {}

/** Not enough free stock on a pallet or part for the movement. */
export class InsufficientStock extends Schema.TaggedError<InsufficientStock>()(
  "InsufficientStock",
  {
    partNo: Schema.String,
    requested: Schema.Number,
    available: Schema.Number,
  },
) {}
