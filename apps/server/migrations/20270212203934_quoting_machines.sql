-- The machine each quoting rate's work runs on, where the rate names none and RL One has the
-- machine: a step whose rate names no machine is left off the route when its quote is converted
-- (docs/quoting.md, "Machines for quoted steps").
--
-- Only blank machine codes are filled, and only with a machine that exists and is active. A rate
-- staff gave a machine keeps it, and no other figure changes. A database without these machines
-- (every one but RL's) is left as it is. Rates whose machine differs by job or is not known
-- (stapling, hand stripping, hand assembly, CNC, laser) stay blank: the convert dialog asks.

CREATE FUNCTION pg_temp.with_machine(rates jsonb, place text, rate_key text, code text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  rows jsonb := rates -> place;
  at integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM machines m WHERE m.code = with_machine.code AND m.active) THEN
    RETURN rates;
  END IF;
  -- One field of the table.
  IF rate_key IS NULL THEN
    IF btrim(coalesce(rates ->> place, '')) <> '' THEN RETURN rates; END IF;
    RETURN rates || jsonb_build_object(place, code);
  END IF;
  -- A table of rows by name.
  IF jsonb_typeof(rows) = 'object' THEN
    IF jsonb_typeof(rows -> rate_key) IS DISTINCT FROM 'object'
       OR btrim(coalesce(rows -> rate_key ->> 'machineCode', '')) <> '' THEN
      RETURN rates;
    END IF;
    RETURN jsonb_set(rates, ARRAY[place, rate_key, 'machineCode'], to_jsonb(code), true);
  END IF;
  -- A list of rows, each with its key.
  IF jsonb_typeof(rows) IS DISTINCT FROM 'array' THEN RETURN rates; END IF;
  SELECT r.n - 1 INTO at FROM jsonb_array_elements(rows) WITH ORDINALITY AS r(value, n)
  WHERE r.value ->> 'key' = rate_key LIMIT 1;
  IF at IS NULL OR btrim(coalesce(rows -> at ->> 'machineCode', '')) <> '' THEN
    RETURN rates;
  END IF;
  RETURN jsonb_set(rates, ARRAY[place, at::text, 'machineCode'], to_jsonb(code), true);
END $$;

DO $$
DECLARE
  slot record;
BEGIN
  FOR slot IN
    SELECT * FROM (VALUES
      -- Slotted boxes, pads, sleeves, trays, wraps and die cutting; every gluing difficulty and
      -- both colours of Jumbo work are one rate each.
      ('boxes', 'machines', 'gluing', 'GL1'),
      ('boxes', 'machines', 'aopack', 'AOL'),
      ('boxes', 'machines', 'jumbo', 'JSP'),
      ('boxes', 'machines', 'jumboprint', 'JSP'),
      ('boxes', 'machines', 'guillotine', 'GUL'),
      ('boxes', 'machines', 'slitter', 'SLI'),
      ('boxes', 'machines', 'laminator', 'LAM'),
      ('boxes', 'machines', 'sheeter', 'SHE'),
      ('boxes', 'machines', 'rotary', 'ROT'),
      ('boxes', 'machines', 'flatbed', 'PFB'),
      ('boxes', 'machines', 'handfed', 'HDC'),
      ('partition', 'machines', 'slotter', 'SLO'),
      ('partition', 'machines', 'guillotine', 'GUL'),
      ('partition', 'machines', 'sheeter', 'SHE'),
      ('partition', 'machines', 'rotary', 'ROT'),
      ('partition', 'machines', 'flatbed', 'PFB'),
      ('partition', 'machines', 'handfed', 'HDC'),
      ('lamination', 'machineCode', NULL, 'LAM'),
      ('sheeter', 'sheeterMachineCode', NULL, 'SHE'),
      ('sheeter', 'laminatorMachineCode', NULL, 'LAM'),
      ('custom', 'workcenters', 'wc_flatbed', 'PFB'),
      ('custom', 'workcenters', 'wc_rotary', 'ROT'),
      ('custom', 'workcenters', 'wc_slitter', 'SLI')
    ) AS s (rates_key, place, rate_key, code)
  LOOP
    UPDATE quoting_rates r
    SET value = pg_temp.with_machine(r.value, slot.place, slot.rate_key, slot.code)
    -- An empty table is priced on the placeholder figures, and says so until staff save it.
    WHERE r.rates_key = slot.rates_key AND jsonb_typeof(r.value) = 'object' AND r.value <> '{}'
      AND r.value IS DISTINCT FROM
          pg_temp.with_machine(r.value, slot.place, slot.rate_key, slot.code);
    -- A change waiting for its day replaces the parts it holds, blank machines and all.
    UPDATE quoting_rates_scheduled r
    SET changes = pg_temp.with_machine(r.changes, slot.place, slot.rate_key, slot.code)
    WHERE r.rates_key = slot.rates_key AND r.changes ? slot.place
      AND r.changes IS DISTINCT FROM
          pg_temp.with_machine(r.changes, slot.place, slot.rate_key, slot.code);
  END LOOP;
END $$;

DROP FUNCTION pg_temp.with_machine(jsonb, text, text, text);
