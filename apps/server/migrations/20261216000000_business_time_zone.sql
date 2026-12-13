-- RL Packaging works on Vancouver time. Make the database's calendar match, so current_date,
-- now()::date and timestamps cast to dates follow the business day rather than UTC (a quote
-- started in the evening was dated tomorrow). Applies to sessions opened after this runs.
-- The same zone is BUSINESS_TIME_ZONE in packages/domain/src/Common.ts.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'America/Vancouver');
END
$$;
SET timezone TO 'America/Vancouver';
