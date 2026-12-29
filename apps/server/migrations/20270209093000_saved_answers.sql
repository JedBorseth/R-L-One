-- What a save answered, kept for a day under the key the browser sent with it, so pressing the
-- button again after the answer was lost returns it instead of saving twice
-- (docs/saves-once.md). Working data, not business data: no change history, no live updates.
CREATE TABLE saved_answers (
  user_id text NOT NULL,
  rpc text NOT NULL,
  save_key text NOT NULL,
  -- The answer as the RPC encodes it, JSON; null until the save commits, and for a save that
  -- answers nothing.
  answer text,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, rpc, save_key)
);
CREATE INDEX saved_answers_saved_at_idx ON saved_answers (saved_at);

CREATE OR REPLACE FUNCTION live_changes_ignores(table_name text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT table_name IN (
    'live_changes', '__alchemy_migrations', 'auth_account', 'auth_session',
    'auth_verification', 'orderline_import_keys', 'search_documents',
    'change_history', 'change_history_tables',
    'auth_jwks', 'auth_oauth_client', 'auth_oauth_resource', 'auth_oauth_client_resource',
    'auth_oauth_refresh_token', 'auth_oauth_access_token', 'auth_oauth_consent',
    'auth_oauth_client_assertion',
    'push_subscriptions', 'push_vapid_keys', 'saved_answers'
  )
$$;

SELECT track_live_changes();
