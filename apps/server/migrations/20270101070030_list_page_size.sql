-- How many rows a list shows a page for this user (OrderlineBOX UTLm001 "Max Search Results",
-- 10 to 1000): the page size every list starts at, 10, 25, 50 or 100. Null: each list's own.
ALTER TABLE staff_preferences
  ADD COLUMN list_page_size integer CHECK (list_page_size IN (10, 25, 50, 100));
