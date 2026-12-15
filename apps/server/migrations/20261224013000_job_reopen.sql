-- Completing and reopening jobs (docs/quote-to-invoice-gaps.md 4.2, 4.4, 4.7).
--
-- completion_reason: why a job was completed with its board not issued or nothing booked
--   (the job screen asks); empty otherwise, and cleared when the job is reopened.
-- auto_completed: the job completed itself when its last operation's good quantity reached
--   the planned quantity. A booking correction that takes it back below reopens such a job;
--   a job completed by hand stays complete.
--
-- Existing jobs get an empty reason and count as completed by hand.
ALTER TABLE works_orders
  ADD COLUMN completion_reason text NOT NULL DEFAULT '',
  ADD COLUMN auto_completed boolean NOT NULL DEFAULT false;
