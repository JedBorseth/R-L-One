-- The Bank of Canada's daily US dollar rate (Valet series FXUSDCAD, CA$ per US$), one row per
-- business day the bank published one (docs/quoting.md, "Rates and settings"). A daily job on
-- the backend, and the Refresh button on Quoting settings, fetch the latest rate and save it
-- here; while the `fxAuto` quoting setting is on, the buying exchange rate (`fxUSDCAD`)
-- follows it.
CREATE TABLE fx_rates (
  rate_date   date PRIMARY KEY,
  rate        numeric(12, 6) NOT NULL CHECK (rate > 0),
  -- When RL One last fetched the row (a fetch of the same day again updates it).
  fetched_at  timestamptz NOT NULL DEFAULT now()
);

SELECT track_live_changes();
