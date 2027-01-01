import { ValidationFailed } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Whether a pallet is at a customer location: a stock location of a customer's own site (a `location`
 * code whose attributes name the customer). Despatch and invoice picking leave such pallets
 * alone unless staff choose them, as the stock is already at the customer.
 * `palletAlias` is the pallets table's alias in the query.
 */
export const AT_CUSTOMER_LOCATION = (palletAlias: string) => `EXISTS (
  SELECT 1 FROM reference_codes cl
  WHERE cl.kind = 'location' AND cl.code = ${palletAlias}.location_code
    AND cl.attributes ? 'customerCode'
)`;

/** `AT_CUSTOMER_LOCATION` as a fragment. */
export const atCustomerLocation = (sql: SqlClient.SqlClient, palletAlias: string) =>
  sql.literal(AT_CUSTOMER_LOCATION(palletAlias));

/** A customer location holds only that customer's finished stock. */
export const holdsPart = Effect.fn("holdsPart")(function* (
  sql: SqlClient.SqlClient,
  locationCode: string,
  part: { readonly kind: string; readonly customerCode: string | null },
) {
  const [owner] = yield* sql<{ customerCode: string | null }>`
    SELECT attributes ->> 'customerCode' AS "customerCode" FROM reference_codes
    WHERE kind = 'location' AND code = ${locationCode}
  `.pipe(Effect.orDie);
  const customer = owner?.customerCode ?? null;
  if (customer !== null && (part.kind !== "finished" || part.customerCode !== customer)) {
    return yield* new ValidationFailed({
      message: `${locationCode} is a location of customer ${customer}: it holds only that customer's finished stock`,
    });
  }
});
