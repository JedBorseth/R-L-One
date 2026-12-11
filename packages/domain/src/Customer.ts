import * as Schema from "effect/Schema";

/** Account code, e.g. "ACME01". Upper-case letters and digits, 1–10 chars. */
export const CustomerCode = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Z0-9]{1,10}$/)),
  Schema.brand("CustomerCode"),
);
export type CustomerCode = typeof CustomerCode.Type;

export class Customer extends Schema.Class<Customer>("Customer")({
  code: CustomerCode,
  name: Schema.String,
  createdAt: Schema.Date,
}) {}

export class CustomerNotFound extends Schema.TaggedError<CustomerNotFound>()(
  "CustomerNotFound",
  { code: CustomerCode },
) {}

export class CustomerCodeTaken extends Schema.TaggedError<CustomerCodeTaken>()(
  "CustomerCodeTaken",
  { code: CustomerCode },
) {}
