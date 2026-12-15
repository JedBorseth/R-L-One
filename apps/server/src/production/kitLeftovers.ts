import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { StockLedger } from "../shared/StockLedger.ts";
import { HELD_PALLETS } from "./kitRows.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/**
 * Puts components still held for a finished or cancelled kit job (overs, or parts bought in
 * round quantities) back to free stock. Does nothing for any other job. Runs in the caller's
 * transaction.
 */
export const freeHeldComponents = Effect.fn("freeHeldComponents")(function* (
  sql: SqlClient.SqlClient,
  ledger: StockLedger["Service"],
  woNo: number,
  reference = `Kit job ${woNo} leftover component`,
) {
  const pallets = yield* sql`
    SELECT id FROM pallets
    WHERE id IN (SELECT held.id
                 FROM kit_job_components k
                 JOIN works_orders w ON w.wo_no = k.kit_wo_no
                 CROSS JOIN LATERAL (SELECT pl.id FROM ${sql.literal(HELD_PALLETS)}) held
                 WHERE k.kit_wo_no = ${woNo})
    ORDER BY id
    FOR UPDATE
  `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
  for (const pallet of pallets) {
    yield* ledger.allocate(pallet.id, null, reference).pipe(Effect.orDie);
  }
});
