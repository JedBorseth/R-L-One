import { handWorkCapabilities } from "@rl-one/domain/literals";
import { BOUGHT_TO_SIZE } from "@rl-one/domain/quoting";
import { PARTITION_WITHOUT_PIECES } from "../production/pieces.ts";

/** Everything on spec version `v`'s route is hand work, so it needs no blank and no board. */
const HAND_WORK_ONLY = `(SELECT count(*) > 0 AND bool_and(coalesce(
    gm.capabilities <> '{}'
      AND gm.capabilities <@ ARRAY[${handWorkCapabilities.map((c) => `'${c}'`).join(", ")}]::text[],
    false))
  FROM spec_route_ops gr LEFT JOIN machines gm ON gm.code = gr.machine_code
  WHERE gr.spec_version_id = v.id)`;

/**
 * What spec version `v` has no record of (domain `ItemGap`), as a text array in that order; empty
 * for a kit and a bought-in item. A piece bought cut to size has no route on purpose.
 */
export const ITEM_GAPS = `(
  SELECT CASE
    WHEN v.id IS NULL OR v.bought_in
         OR EXISTS (SELECT 1 FROM spec_components gc WHERE gc.spec_version_id = v.id)
      THEN '{}'::text[]
    ELSE array_remove(ARRAY[
      CASE WHEN g.pieces THEN 'pieces' END,
      CASE WHEN NOT g.pieces AND NOT g.hand AND (v.blank_width_16ths = 0 OR v.blank_length_16ths = 0)
           THEN 'blank' END,
      CASE WHEN NOT g.hand AND v.supplier_material_id IS NULL AND v.stock_board_part_id IS NULL
           THEN 'board' END,
      CASE WHEN position('${BOUGHT_TO_SIZE}' IN v.job_notes) = 0
                AND NOT EXISTS (SELECT 1 FROM spec_route_ops gr WHERE gr.spec_version_id = v.id)
           THEN 'route' END], NULL) END
  FROM (SELECT ${PARTITION_WITHOUT_PIECES} AS pieces, ${HAND_WORK_ONLY} AS hand) g)`;
