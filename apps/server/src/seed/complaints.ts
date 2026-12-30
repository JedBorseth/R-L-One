import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { customerCodes, seedUserId } from "./catalogue.ts";

/**
 * Three complaints about made-up shipments, two open and one closed, so the Complaints screen
 * has something on it. Picked from what was loaded, so it draws nothing from the seed's shared
 * random stream.
 */
export const seedComplaints = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    WITH shipped AS (
      SELECT DISTINCT ON (n.customer_code) n.despatch_no, n.customer_code, n.despatch_date
      FROM despatch_notes n
      WHERE n.customer_code IN ${sql.in(customerCodes)} AND n.status = 'confirmed'
        AND n.despatch_date < current_date
      ORDER BY n.customer_code, n.despatch_no DESC
    ),
    picked AS (
      SELECT *, row_number() OVER (ORDER BY despatch_no DESC) AS n FROM shipped
      ORDER BY despatch_no DESC LIMIT 3
    ),
    said (n, reason_code, notes, outcome) AS (VALUES
      (1, 'DAMAGED', 'Bottom layer of one pallet crushed. Photos to follow.', ''),
      (2, 'PRINT', 'Logo prints too dark on about a third of the boxes.', ''),
      (3, 'SHORT', 'One bundle short against the BOL.', 'Bundle sent on the next delivery.')
    )
    INSERT INTO complaints (customer_code, despatch_no, reason_code, notes, outcome, raised_on,
                            status, closed_at, closed_by, created_by)
    SELECT p.customer_code, p.despatch_no, s.reason_code, s.notes, s.outcome,
           p.despatch_date + 1, CASE WHEN s.outcome = '' THEN 'open' ELSE 'closed' END,
           CASE WHEN s.outcome <> '' THEN now() END,
           CASE WHEN s.outcome <> '' THEN ${seedUserId} END, ${seedUserId}
    FROM picked p JOIN said s ON s.n = p.n
  `;
}).pipe(Effect.orDie);
