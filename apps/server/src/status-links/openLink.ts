import { StatusLinkInvalid } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { hashToken, isTokenShaped } from "./token.ts";

/** The link still opens its page: neither revoked nor past its last day. */
export const LINK_OPENS =
  "revoked_at IS NULL AND (expires_on IS NULL OR expires_on >= current_date)";

const readLinks = rowsOf({
  id: Schema.Int,
  customerCode: Schema.String,
  orderNo: Schema.NullOr(Schema.Int),
  allowRequests: Schema.Boolean,
});

/** The live link `token` opens; one neutral refusal for a revoked, expired or unknown one. */
export const openLink = Effect.fn("openLink")(function* (sql: SqlClient.SqlClient, token: string) {
  const invalid = new StatusLinkInvalid();
  if (!isTokenShaped(token)) return yield* invalid;
  const tokenHash = yield* hashToken(token);
  return yield* sql`
    SELECT id, customer_code AS "customerCode", order_no AS "orderNo",
           allow_requests AS "allowRequests"
    FROM status_links WHERE token_hash = ${tokenHash} AND ${sql.literal(LINK_OPENS)}
  `.pipe(readLinks, oneOr(invalid));
});
