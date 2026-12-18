-- The Jumbo and the AOPACK are one machine each, costed in three sizes: JSP, JMP and JLP (small,
-- medium and large plain) and AOS, AOM and AOL. Each size came over from the old system as a
-- machine of its own, so the planning board showed the same machine up to three times. Put
-- the sizes on one planning line each (JSP for the Jumbo and AOL for the AOPACK, as
-- 20261217000200_planning_crew.sql planned), so their jobs share one run order, one day's
-- hours and one crew. Setup → Machines can change it back.
-- Only the codes that exist and are not on another line already are touched.

UPDATE machines SET is_planning_resource = true
WHERE code IN ('JSP', 'AOL') AND planning_resource_code IS NULL;

UPDATE machines SET planning_resource_code = 'JSP'
WHERE code IN ('JMP', 'JLP') AND planning_resource_code IS NULL
  AND EXISTS (SELECT 1 FROM machines WHERE code = 'JSP');

UPDATE machines SET planning_resource_code = 'AOL'
WHERE code IN ('AOS', 'AOM') AND planning_resource_code IS NULL
  AND EXISTS (SELECT 1 FROM machines WHERE code = 'AOL');

-- A crew already put on one of the sizes moves to the line's machine, where the board shows it.
INSERT INTO crew_assignments (week_of, machine_code, operator_code, created_by, created_at)
SELECT c.week_of, m.planning_resource_code, c.operator_code, c.created_by, c.created_at
FROM crew_assignments c
JOIN machines m ON m.code = c.machine_code
WHERE m.code IN ('JMP', 'JLP', 'AOS', 'AOM') AND m.planning_resource_code IS NOT NULL
ON CONFLICT (week_of, machine_code, operator_code) DO NOTHING;

DELETE FROM crew_assignments c
USING machines m
WHERE m.code = c.machine_code
  AND m.code IN ('JMP', 'JLP', 'AOS', 'AOM') AND m.planning_resource_code IS NOT NULL;
