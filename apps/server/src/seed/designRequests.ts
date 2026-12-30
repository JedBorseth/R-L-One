import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { customerCodes, seedUserId } from "./catalogue.ts";

/**
 * Made-up design requests, one at each step, for the seed's first customers. Picked from what was
 * loaded, so it draws nothing from the seed's shared random stream.
 */
export const seedDesignRequests = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    WITH picked AS (
      SELECT code, row_number() OVER (ORDER BY code) AS n FROM customers
      WHERE code IN ${sql.in(customerCodes)} ORDER BY code LIMIT 5
    ),
    asked (n, status, title, details, style, size, board, due, rush, cad) AS (VALUES
      (1, 'new', 'Display tray for jars', 'Holds 12 jars, 3 x 4. Front opens for the shelf.',
       'Die cut tray', '12 x 9 x 4', '32 ECT B kraft', 6, false, ''),
      (2, 'in_progress', 'Mailer with a tear strip', 'Prints one colour outside.',
       'Roll end tuck front', '10 x 8 x 3', '32 ECT E white', 2, true, ''),
      (3, 'on_hold', 'Insert for two bottles', 'Fits the shipper we already make.',
       'Die cut insert', '', '44 ECT C', 4, false, ''),
      (4, 'review', 'Shipper with hand holes', 'Same as last time, 1/2 inch taller.',
       'RSC with hand holes', '16 x 12 x 12.5', '44 ECT C kraft', 1, false, 'ZZ-CAD-104'),
      (5, 'done', 'Pizza box, 14 inch', '', 'Die cut', '14 x 14 x 2', '32 ECT B', -9, false,
       'ZZ-CAD-101')
    )
    INSERT INTO design_requests (customer_code, status, title, details, style, inside_size, board,
                                 due_on, rush, cad_no, created_by, moved_by)
    SELECT p.code, a.status, a.title, a.details, a.style, a.size, a.board, current_date + a.due,
           a.rush, a.cad, ${seedUserId}, ${seedUserId}
    FROM picked p JOIN asked a ON a.n = p.n
  `;
}).pipe(Effect.orDie);
