import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { Fragment } from "effect/sql/Statement";

/**
 * The machine a supplier's step stands on until somebody brings it in-house: ours that does the
 * work, by its code, operation, name or capability; else the one that `near` (SQL over machine
 * `m`, null for none) puts first. `does` says which. Null with no machine at all.
 */
export const outsideMachine = Effect.fn("outsideMachine")(function* (
  sql: SqlClient.SqlClient,
  process: string,
  near: Fragment,
) {
  const [found] = yield* sql<{ code: string; does: boolean }>`
    WITH work AS (
      SELECT code, lower(code || ' ' || coalesce(description, '')) AS words
      FROM reference_codes WHERE kind = 'outside_process' AND code = ${process}
    )
    SELECT code, does FROM (
      SELECT m.code,
             coalesce(m.code = w.code OR m.operation_code = w.code
               OR (w.words LIKE '%lamin%' AND m.description ILIKE '%lamin%')
               OR (w.words ~ 'die ?cut' AND 'die_cutter' = ANY (m.capabilities))
               OR (w.words LIKE '%glu%' AND 'gluer' = ANY (m.capabilities))
               OR (w.words LIKE '%print%' AND 'printer' = ANY (m.capabilities))
               OR (w.words LIKE '%assembl%' AND 'assembler' = ANY (m.capabilities)),
               false) AS does,
             ${near} AS near
      FROM machines m LEFT JOIN work w ON true
      WHERE m.active
    ) x
    ORDER BY does DESC, near DESC NULLS LAST, code LIMIT 1
  `;
  return found ?? null;
});
