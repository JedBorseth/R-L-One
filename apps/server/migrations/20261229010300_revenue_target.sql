-- The morning numbers' revenue-per-labour-hour target (invoiced goods per hour booked, CAD),
-- edited by an admin on Setup > Company. NULL until set: the dashboard then shows no target.
ALTER TABLE company_settings
  ADD COLUMN revenue_per_labour_hour_target numeric(10, 2)
    CHECK (revenue_per_labour_hour_target > 0);

