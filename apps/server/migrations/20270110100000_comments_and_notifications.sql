-- Comments on records, @mentions, the notification bell and push notifications
-- (docs/notifications.md).

-- A conversation kept with a record. `record_key` is the key the record's page has: a customer
-- or supplier code, an item number, or a quote, order, job, PO, BOL, invoice or trip number.
CREATE TABLE comments (
  id           bigserial PRIMARY KEY,
  record_kind  text NOT NULL CHECK (record_kind IN (
                 'customer', 'supplier', 'spec', 'quote', 'salesOrder', 'job',
                 'purchaseOrder', 'despatch', 'invoice', 'trip'
               )),
  record_key   text NOT NULL CHECK (length(record_key) BETWEEN 1 AND 40),
  author_id    text NOT NULL REFERENCES auth_user (id),
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  edited_at    timestamptz
);
CREATE INDEX comments_record_idx ON comments (record_kind, record_key, id);

-- Who each comment mentions.
CREATE TABLE comment_mentions (
  comment_id  bigint NOT NULL REFERENCES comments (id) ON DELETE CASCADE,
  user_id     text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  PRIMARY KEY (comment_id, user_id)
);
CREATE INDEX comment_mentions_user_idx ON comment_mentions (user_id);

-- What the bell shows each member of staff. The record's label and address are kept as they
-- were when it was sent, so the list reads without a lookup per kind of record.
CREATE TABLE notifications (
  id            bigserial PRIMARY KEY,
  user_id       text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('mention', 'reply')),
  actor_id      text REFERENCES auth_user (id) ON DELETE SET NULL,
  record_kind   text NOT NULL,
  record_key    text NOT NULL,
  record_label  text NOT NULL,
  path          text NOT NULL,
  comment_id    bigint REFERENCES comments (id) ON DELETE CASCADE,
  excerpt       text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  read_at       timestamptz
);
CREATE INDEX notifications_user_idx ON notifications (user_id, id DESC);
CREATE INDEX notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;

-- The browsers each member of staff turned push notifications on in. The push service gives
-- the endpoint; `p256dh` and `auth` are the browser's key and secret to encrypt for it.
CREATE TABLE push_subscriptions (
  endpoint      text PRIMARY KEY CHECK (endpoint LIKE 'https://%'),
  user_id       text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  p256dh        text NOT NULL,
  auth          text NOT NULL,
  device        text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_sent_at  timestamptz
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id);

-- RL One's own VAPID key pair, which signs every push (RFC 8292). Made by the backend the
-- first time a browser asks for it, so no deploy needs a secret set; a new database gets a new
-- pair, and browsers subscribed with the old one subscribe again when next opened.
CREATE TABLE push_vapid_keys (
  id           int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  public_key   text NOT NULL,
  private_jwk  jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- A customer's or supplier's new code takes its comments and notifications along.
CREATE FUNCTION comments_follow_code() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rec_kind text := CASE TG_TABLE_NAME WHEN 'customers' THEN 'customer' ELSE 'supplier' END;
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code THEN
    UPDATE comments SET record_key = NEW.code
    WHERE record_kind = rec_kind AND record_key = OLD.code;
    UPDATE notifications
    SET record_key = NEW.code,
        path = replace(path, '/' || OLD.code, '/' || NEW.code)
    WHERE record_kind = rec_kind AND record_key = OLD.code;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER comments_follow_code AFTER UPDATE OF code ON customers
  FOR EACH ROW EXECUTE FUNCTION comments_follow_code();
CREATE TRIGGER comments_follow_code AFTER UPDATE OF code ON suppliers
  FOR EACH ROW EXECUTE FUNCTION comments_follow_code();

-- No screen shows subscriptions or the key pair.
CREATE OR REPLACE FUNCTION live_changes_ignores(table_name text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT table_name IN (
    'live_changes', '__alchemy_migrations', 'auth_account', 'auth_session',
    'auth_verification', 'orderline_import_keys', 'search_documents',
    'change_history', 'change_history_tables',
    'auth_jwks', 'auth_oauth_client', 'auth_oauth_resource', 'auth_oauth_client_resource',
    'auth_oauth_refresh_token', 'auth_oauth_access_token', 'auth_oauth_consent',
    'auth_oauth_client_assertion',
    'push_subscriptions', 'push_vapid_keys'
  )
$$;

SELECT track_live_changes();
