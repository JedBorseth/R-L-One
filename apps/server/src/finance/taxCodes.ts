import { TaxCodeAttributes } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TaxCodeInfo } from "../invoicing/taxBreakdown.ts";
import { rowsOf } from "../shared/rows.ts";

const readTaxCodes = rowsOf({
  code: Schema.String,
  description: Schema.String,
  attributes: Schema.Unknown,
});
const decodeTaxAttributes = Schema.decodeUnknownEffect(TaxCodeAttributes);

/** Every tax code, retired ones too, as `taxBreakdown` splits a line's tax by them. */
export const loadTaxCodes = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const rows = yield* sql`
      SELECT code, description, attributes FROM reference_codes WHERE kind = 'tax_code'
    `.pipe(readTaxCodes);
    const codes = new Map<string, TaxCodeInfo>();
    for (const row of rows) {
      // A code whose values do not read as a tax code is printed whole, never split.
      const attributes = yield* decodeTaxAttributes(row.attributes).pipe(
        Effect.orElseSucceed(() => ({ ratePct: -1 })),
      );
      codes.set(row.code, { code: row.code, description: row.description, attributes });
    }
    return codes;
  });
