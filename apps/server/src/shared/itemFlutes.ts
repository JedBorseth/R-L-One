/** The style's flute and the board's of spec version `<v>`, as SQL giving a domain `ItemFlutes`. */
export const itemFlutes = (v: string) => `json_build_object(
  'style', (SELECT st.flute_code FROM styles st WHERE st.id = ${v}.style_id
            AND NOT st.non_corrugated),
  'board', coalesce(
    (SELECT m.flute_code FROM supplier_materials sm JOIN materials m ON m.id = sm.material_id
     WHERE sm.id = ${v}.supplier_material_id),
    (SELECT m.flute_code FROM parts bp JOIN materials m ON m.id = bp.material_id
     WHERE bp.id = ${v}.stock_board_part_id)))`;
