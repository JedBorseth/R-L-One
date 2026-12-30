import { StaffEmail } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decodeEmails = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ email: Schema.String })),
);
const isStaffEmail = Schema.is(StaffEmail);

/**
 * The email of the member of staff who is customer `code`'s rep (Setup › Users and roles), when
 * one can sign in: `prefer` when they are one of several, else the first by name. Null when the
 * account has no rep, or nobody is that rep.
 */
export const accountRepEmail = (sql: SqlClient.SqlClient, code: string, prefer = "") =>
  sql`
    SELECT lower(u.email) AS email
    FROM customers c
    JOIN staff_preferences p ON p.rep_code = c.rep_code
    JOIN auth_user u ON u.id = p.user_id
    WHERE c.code = ${code}
      AND NOT EXISTS (SELECT 1 FROM staff_disabled d WHERE d.user_id = u.id)
    ORDER BY lower(u.email) = ${prefer.trim().toLowerCase()} DESC, u.name, u.id
  `.pipe(
    Effect.flatMap(decodeEmails),
    Effect.orDie,
    Effect.map((rows) => rows.map((r) => r.email).find((e) => isStaffEmail(e)) ?? null),
  );
