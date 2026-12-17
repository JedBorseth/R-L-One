-- Global search (⌘K) at a million and more documents (apps/server/src/search/SearchRepo.ts).

-- `kind` in a trigram index: each kind is searched on its own, and without it each read every
-- kind's matches for a word and threw most away.
CREATE EXTENSION IF NOT EXISTS btree_gin;

DROP INDEX search_documents_haystack_idx;
-- Rare words. The small pending list keeps searches from reading a long unsorted tail after a
-- busy spell.
CREATE INDEX search_documents_haystack_idx
  ON search_documents USING gin (kind, haystack gin_trgm_ops)
  WITH (gin_pending_list_limit = 256);

-- Customers and suppliers with a name like the words typed, when nothing matched them.
CREATE INDEX search_documents_account_title_idx
  ON search_documents USING gin (kind, search_text(title) gin_trgm_ops)
  WITH (gin_pending_list_limit = 256)
  WHERE kind IN ('customer', 'supplier');

-- No JIT compiling. Its cost is judged from the planner's estimates, which pass its threshold
-- on queries that run in a few milliseconds (a search's branch that never runs counts too),
-- and compiling then takes longer than the query. New connections pick this up. Only the
-- database's owner may set it, and the owner runs migrations locally and on Neon (as for the
-- time zone, 20261216000000_business_time_zone.sql).
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET jit = off', current_database());
END
$$;
