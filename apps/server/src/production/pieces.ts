/**
 * Pieces of spec version `v`'s blank one box takes: the quantity of its style's first
 * component (OrderlineBOX PCKm003a), so 2 for a two-piece box (style 2201, "RSC 2-piece, 2 x
 * component", one component of quantity 2), else 1. The job sheet, the job's board, Board to
 * order and the stock screen's board demand all count sheets with it.
 */
export const PIECES_PER_BOX = `coalesce((
    SELECT sc.quantity FROM style_components sc
    WHERE sc.style_id = v.style_id AND sc.component_no = 1), 1)`;

/**
 * Pieces of spec version `v`'s second component one box takes: its style's second component's
 * quantity, else 1.
 */
export const PIECES2_PER_BOX = `coalesce((
    SELECT sc.quantity FROM style_components sc
    WHERE sc.style_id = v.style_id AND sc.component_no = 2), 1)`;

/** Spec version `v` has a second component: a blank of its own (OrderlineBOX `dimwidth2`). */
export const HAS_SECOND_COMPONENT = `(coalesce(v.blank2_width_16ths, 0) > 0
    AND coalesce(v.blank2_length_16ths, 0) > 0)`;

/**
 * The second component's sheet, sixteenths: its blank times its number out (no trim), as the
 * job sheet's Component 2 band works it out (`JobSheetRepo`).
 */
export const SECOND_SHEET_DECKLE = `(v.blank2_width_16ths * v.number_out_deckle2)`;
export const SECOND_SHEET_CHOP = `(v.blank2_length_16ths * v.number_out_chop2)`;

/** The blanks one box of spec version `v` is made of, square sixteenths; 0 when not known. */
export const BOX_BLANK_AREA = `(coalesce(v.blank_width_16ths * v.blank_length_16ths, 0)
      * ${PIECES_PER_BOX}
    + coalesce(v.blank2_width_16ths * v.blank2_length_16ths, 0) * ${PIECES2_PER_BOX})`;

/**
 * Sheets of the second component job `w` (spec version `v`) needs: its quantity times the
 * component's pieces a box over its own number up, rounded up, no overs; 0 when the spec has no
 * second component. The job's board, the Production Plan's sheets and the stock screen's board
 * demand add it to the first component's.
 */
export const SECOND_COMPONENT_SHEETS = `(CASE WHEN ${HAS_SECOND_COMPONENT} THEN
    ceil(w.quantity * ${PIECES2_PER_BOX}
         / greatest(v.number_out_deckle2 * v.number_out_chop2, 1))
  ELSE 0 END)`;
