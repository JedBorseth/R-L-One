/**
 * Pieces of spec version `v`'s blank one box takes: the quantity of its style's first
 * component (OrderlineBOX PCKm003a), so 2 for a two-piece box (style 2201, "RSC 2-piece, 2 x
 * component", one component of quantity 2), else 1. The job sheet, the job's board, Board to
 * order and the stock screen's board demand all count sheets with it.
 */
export const PIECES_PER_BOX = `coalesce((
    SELECT sc.quantity FROM style_components sc
    WHERE sc.style_id = v.style_id AND sc.component_no = 1), 1)`;
