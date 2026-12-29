-- Who is editing which page right now, for the "… is editing" label (docs/live-updates.md,
-- "Who else is editing"). One row for each browser tab with unsaved changes, deleted when they
-- are saved or thrown away. Working data, not business data: no change history. No existing
-- rows change.
CREATE TABLE page_editors (
  page       text NOT NULL,
  -- Made up by the browser: one user may have the same page open twice.
  tab        text NOT NULL,
  user_id    text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  -- The tab says it is still editing every so often; a row not heard from lately has lapsed.
  seen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (page, tab)
);
CREATE INDEX page_editors_seen_at_idx ON page_editors (seen_at);

-- Someone starting or stopping goes in the same feed as every other change, marked, so browsers
-- look only at who is editing and don't fetch everything on their screens again.
ALTER TABLE live_changes ADD COLUMN editing boolean NOT NULL DEFAULT false;

-- Nothing else is saved in the transaction (`setPageEditing`), so the row's `editing` never
-- hides a change to a record.
CREATE FUNCTION note_editing_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO live_changes (txid, editing)
  VALUES (pg_current_xact_id()::text::bigint, true)
  ON CONFLICT (txid) DO NOTHING;
  RETURN NULL;
END $$;

-- For each row, so an INSERT that finds the tab already there and only moves `seen_at` on is not
-- a change.
CREATE TRIGGER editing_change AFTER INSERT OR DELETE ON page_editors
  FOR EACH ROW EXECUTE FUNCTION note_editing_change();

CREATE OR REPLACE FUNCTION live_changes_ignores(table_name text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT table_name IN (
    'live_changes', '__alchemy_migrations', 'auth_account', 'auth_session',
    'auth_verification', 'orderline_import_keys', 'search_documents',
    'change_history', 'change_history_tables',
    'auth_jwks', 'auth_oauth_client', 'auth_oauth_resource', 'auth_oauth_client_resource',
    'auth_oauth_refresh_token', 'auth_oauth_access_token', 'auth_oauth_consent',
    'auth_oauth_client_assertion',
    'push_subscriptions', 'push_vapid_keys', 'saved_answers', 'page_editors'
  )
$$;

SELECT track_live_changes();
