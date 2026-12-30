import type { StaffUser } from "@rl-one/domain";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Startup settings for a script's database connections (the importer, the seed), so the
 * record of changes (docs/change-history.md) shows their writes as theirs. `brief` records
 * that a row was made or removed without copying every field: a bulk load would otherwise
 * write each row twice. Updates keep their before and after values.
 */
export const historySession = (actor: string): Readonly<Record<string, string>> => ({
  "rlone.user_id": actor,
  "rlone.history_brief": "on",
});

/** How a member of staff made a call: on screen, or through an AI connected to RL One. */
export type CallerVia = "screen" | "claude";

/** What `x-rl-one-via` (`CALLER_HEADER`) says; only the MCP endpoint and its file links set it. */
export const callerVia = (header: string | undefined): CallerVia =>
  header === "claude" ? "claude" : "screen";

/**
 * Names who makes the rest of the transaction's changes, for the record of changes, and whether
 * an AI made them for that person. Only inside a transaction: the settings end with it.
 */
export const nameActor = (sql: SqlClient.SqlClient, user: StaffUser, via: CallerVia) =>
  sql`SELECT set_config('rlone.user_id', ${user.id}, true),
             set_config('rlone.via_ai', ${via === "claude" ? "on" : ""}, true)`;
