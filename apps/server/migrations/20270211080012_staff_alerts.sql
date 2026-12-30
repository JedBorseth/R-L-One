-- Alerts an admin sends to everyone who uses RL One (docs/notifications.md, "Alerts to
-- everyone"). Each reaches the bell as a notification whose record is its row here.
CREATE TABLE staff_alerts (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  message      text NOT NULL CHECK (message = btrim(message) AND message <> ''
                                    AND length(message) <= 500),
  -- Shown as from SYSTEM, not from whoever sent it. Admins still see who did.
  from_system  boolean NOT NULL,
  sent_by      text NOT NULL REFERENCES auth_user (id),
  sent_at      timestamptz NOT NULL DEFAULT now(),
  -- How many people it went to.
  sent_to      integer NOT NULL DEFAULT 0
);

-- One more reason to be told: an alert to everyone.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('mention', 'reply', 'watched', 'change', 'assigned', 'due', 'problem',
                  'approval', 'newJob', 'request', 'alert'));
-- How many have yet to read each alert.
CREATE INDEX notifications_alert_idx ON notifications (record_key)
  WHERE kind = 'alert' AND read_at IS NULL;

SELECT track_live_changes();
