-- The daily tasks sheet (Planning › Daily tasks): who does what on a day, temp labour, the
-- jobs to keep on track and what not to forget, as last changed. One per day; a new day's
-- sheet starts from the latest one before it. It never changes the plan or the crew.
CREATE TABLE daily_task_sheets (
  day         date PRIMARY KEY,
  sheet       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text REFERENCES auth_user (id)
);

SELECT track_live_changes();
