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
