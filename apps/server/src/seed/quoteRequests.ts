import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { customerCodes, seedUserEmail, seedUserId } from "./catalogue.ts";

/** How the seed's requests from a company not on file are found again, to delete them. */
export const seedRequestCompany = "ZZ Riverside Foods";

/**
 * Four made-up quote requests: one waiting for somebody to take it, one late, one from a company
 * not on file and one closed, so the queue has something on it. Picked from what was loaded, so
 * it draws nothing from the seed's shared random stream.
 */
export const seedQuoteRequests = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    WITH picked AS (
      SELECT code, row_number() OVER (ORDER BY code) AS n FROM customers
      WHERE code IN ${sql.in(customerCodes)} ORDER BY code LIMIT 3
    ),
    asked (n, title, details, due, assigned, closed, note) AS (VALUES
      (1, 'Shipper for 12 bottles', '1,000 and 5,000. Kraft, one colour print. Partitions inside.',
       2, false, false, ''),
      (2, 'Pads, 40 x 48', '500 a month. Whatever board is on the floor.', -1, true, false, ''),
      (3, 'Tray with lid', 'Wanted a price by phone only.', -5, true, true, 'Priced by phone.')
    )
    INSERT INTO quote_requests (customer_code, title, details, due_on, assigned_to, closed_at,
                                closed_by, close_note, created_by)
    SELECT p.code, a.title, a.details, current_date + a.due,
           CASE WHEN a.assigned THEN ${seedUserEmail} END,
           CASE WHEN a.closed THEN now() END, CASE WHEN a.closed THEN ${seedUserId} END,
           a.note, ${seedUserId}
    FROM picked p JOIN asked a ON a.n = p.n
  `;
  yield* sql`
    INSERT INTO quote_requests ${sql.insert({
      company: seedRequestCompany,
      contact_name: "Robin Example",
      contact_email: "robin@example.com",
      title: "Mailer for a gift set",
      details: "About 9 x 6 x 3, printed inside. 250 to start.",
      created_by: seedUserId,
    })}
  `;
}).pipe(Effect.orDie);
