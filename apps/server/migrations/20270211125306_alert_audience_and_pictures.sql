-- An alert can go to some roles and people, not only to everyone, and can carry pictures
-- (docs/notifications.md, "Alerts"). Alerts already sent were all to everyone, and stay so.

-- Who was picked. `to_roles` and `to_people` are empty for an alert to everyone.
ALTER TABLE staff_alerts
  ADD COLUMN to_everyone boolean NOT NULL DEFAULT true,
  ADD COLUMN to_roles    text[]  NOT NULL DEFAULT '{}',
  -- How many people were picked by name.
  ADD COLUMN to_people   integer NOT NULL DEFAULT 0 CHECK (to_people >= 0);

-- Exactly who each alert went to. A read notification is deleted in time, so the bell's rows
-- can't say.
CREATE TABLE staff_alert_recipients (
  alert_id  integer NOT NULL REFERENCES staff_alerts (id) ON DELETE CASCADE,
  user_id   text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  PRIMARY KEY (alert_id, user_id)
);
CREATE INDEX staff_alert_recipients_user_idx ON staff_alert_recipients (user_id);

-- Alerts sent before this: whoever still has the notification. One read more than a week ago
-- has gone, so an old alert can list fewer people than it counts in `sent_to`.
INSERT INTO staff_alert_recipients (alert_id, user_id)
SELECT DISTINCT a.id, n.user_id
FROM notifications n
JOIN staff_alerts a ON a.id::text = n.record_key
WHERE n.kind = 'alert';

-- An alert's pictures, in the order they show. The content is in file storage (`storage_key`),
-- or in the row where there is none, as a proof of delivery's is.
CREATE TABLE staff_alert_images (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  alert_id      integer NOT NULL REFERENCES staff_alerts (id) ON DELETE CASCADE,
  position      integer NOT NULL CHECK (position >= 0),
  file_name     text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  content_type  text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes    integer NOT NULL CHECK (size_bytes > 0),
  content       bytea,
  storage_key   text UNIQUE CHECK (length(storage_key) BETWEEN 1 AND 200),
  CONSTRAINT staff_alert_images_one_copy CHECK (num_nonnulls(content, storage_key) = 1),
  UNIQUE (alert_id, position)
);
ALTER TABLE staff_alert_images ALTER COLUMN content SET STORAGE EXTERNAL;

SELECT track_live_changes();
