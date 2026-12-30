import type { quoteChargeKinds } from "@rl-one/domain/literals";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decode = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String, kind: Schema.String })),
);

/**
 * The charge item each kind of one-time charge on a quote is billed as (Setup > Codes > Charge
 * items, "One-time charges of a quote"), so its line goes to that item's income account. Null
 * for a kind no active item takes: the account for an order's charges then applies.
 */
export const quoteChargeItems = (sql: SqlClient.SqlClient) =>
  sql`
    SELECT code, jsonb_array_elements_text(attributes -> 'quoteCharges') AS kind
    FROM reference_codes
    WHERE kind = 'charge_type' AND active AND jsonb_typeof(attributes -> 'quoteCharges') = 'array'
    ORDER BY sort_order DESC, code DESC
  `.pipe(
    Effect.flatMap(decode),
    Effect.orDie,
    Effect.map((rows) => {
      const items = new Map(rows.map((r) => [r.kind, r.code]));
      return (kind: (typeof quoteChargeKinds)[number]) => items.get(kind) ?? null;
    }),
  );
