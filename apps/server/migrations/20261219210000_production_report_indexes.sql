-- The production reports (Production Report, Production Efficiency, Production Valuation)
-- read the bookings made in a date range, then the corrections made to them since.
CREATE INDEX production_bookings_booked_at_idx
  ON production_bookings (booked_at) WHERE corrects_id IS NULL;
CREATE INDEX production_bookings_corrects_idx
  ON production_bookings (corrects_id) WHERE corrects_id IS NOT NULL;
