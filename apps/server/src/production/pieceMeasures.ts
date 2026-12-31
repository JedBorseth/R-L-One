import { LB_PER_KG } from "@rl-one/domain";
import { boardNameSql } from "../shared/boardName.ts";
import { BOX_BLANK_AREA } from "./pieces.ts";

/**
 * What one piece of a part comes to, as SQL for a LATERAL join, one row for the part whose id is
 * the SQL expression `partId`:
 *
 * - `sq_ft`: a finished item's blanks, a stock sheet's size;
 * - `weight_lb`: that area at its board grade's pounds per 1,000 ft² (Setup > Board grades). Null
 *   when the grade has none, and for a laminated item, whose inner board is another material;
 * - `no_weight`: why `weight_lb` is null (`DespatchableLine.noWeight`), and `board`, the grade and
 *   flute it would take its weight from;
 * - `pallet_qty`: the item's quantity per pallet;
 * - `pallet_type_code` and `pallet_lb`: its pallet type, and what one weighs empty (0 when not
 *   on file).
 *
 * Prices per area, weight or pallet (`sales/priceUnits.ts`) and the weights of shipments
 * (docs/transport.md, "Estimated weights") both read it.
 */
export const pieceMeasures = (partId: string) => `
  SELECT a.sq_ft,
         (CASE WHEN coalesce(v.inner_blank_width_16ths, 0) = 0
               THEN a.sq_ft * nullif(coalesce(sm.lbs_per_msf, bm.lbs_per_msf, m.lbs_per_msf), 0)
                    / 1000 END) AS weight_lb,
         CASE WHEN coalesce(v.inner_blank_width_16ths, 0) <> 0 THEN 'laminated'
              WHEN a.sq_ft IS NULL THEN 'no_size'
              WHEN coalesce(sm.id, bm.id, m.id) IS NULL THEN 'no_board'
              WHEN coalesce(nullif(coalesce(sm.lbs_per_msf, bm.lbs_per_msf, m.lbs_per_msf), 0), 0) = 0
              THEN 'board_weight' END AS no_weight,
         ${boardNameSql("coalesce(sm.grade, bm.grade, m.grade)", "coalesce(sm.flute_code, bm.flute_code, m.flute_code)")} AS board,
         nullif(v.pallet_qty, 0) AS pallet_qty,
         v.pallet_type_code,
         coalesce((SELECT (rc.attributes ->> 'weightKg')::numeric * ${LB_PER_KG}
                   FROM reference_codes rc
                   WHERE rc.kind = 'pallet_type' AND rc.code = v.pallet_type_code
                     AND jsonb_typeof(rc.attributes -> 'weightKg') = 'number'), 0) AS pallet_lb
  FROM parts p
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  LEFT JOIN supplier_materials s ON s.id = v.supplier_material_id
  LEFT JOIN materials sm ON sm.id = s.material_id
  LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
  LEFT JOIN materials bm ON bm.id = bp.material_id
  LEFT JOIN materials m ON m.id = p.material_id
  -- Square sixteenths of an inch to square feet: / (16 x 16 x 144).
  CROSS JOIN LATERAL (
    SELECT nullif(CASE WHEN v.id IS NOT NULL THEN ${BOX_BLANK_AREA}
                       ELSE coalesce(p.deckle_16ths::numeric * p.chop_16ths, 0) END, 0)
           / 36864.0 AS sq_ft
  ) a
  WHERE p.id = ${partId}`;
