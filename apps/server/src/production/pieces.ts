/**
 * The item's own count (a partition's long pieces, Trello card 121), else its style's first
 * component's quantity (OrderlineBOX PCKm003a; 2 for a two-piece box), else 1. Everything that
 * counts sheets counts with it.
 */
export const PIECES_PER_BOX = `coalesce(nullif(v.pieces_per_unit, 0), (
    SELECT sc.quantity FROM style_components sc
    WHERE sc.style_id = v.style_id AND sc.component_no = 1), 1)`;

/**
 * The item's own count (a partition's short pieces), else its style's second component's quantity,
 * else 1.
 */
export const PIECES2_PER_BOX = `coalesce(nullif(v.pieces2_per_unit, 0), (
    SELECT sc.quantity FROM style_components sc
    WHERE sc.style_id = v.style_id AND sc.component_no = 2), 1)`;

/**
 * Most often one brought over from the old system: its size is a cell's, its number out may count
 * cells or pieces, and it has no slots, so neither drawing nor sheets can be worked out. What makes
 * a partition is `docketTypeOf`'s rule. Known: one whose words give its cells ("Partition 4 × 3")
 * with a full size, one with a second component, a flat strip with its slots recorded.
 */
export const PARTITION_WITHOUT_PIECES = `coalesce((
  SELECT x.words ~* 'partition'
         OR (x.words ~* 'divider' AND x.words !~* '\\y(pads?|sheets?)\\y')
  FROM (SELECT coalesce((SELECT ps.description FROM styles ps WHERE ps.id = v.style_id), '')
               || ' ' || coalesce(v.description, '') AS words) x
  WHERE v.partition_pieces IS NULL AND NOT v.bought_in AND NOT coalesce(v.inner_sleeve, false)
    AND coalesce(v.blank2_width_16ths, 0) = 0
    AND (v.depth_16ths > 0
         OR (cardinality(v.mill_scores_16ths) = 0 AND x.words ~* 'partition'))
    AND NOT (v.length_16ths > 0 AND v.width_16ths > 0 AND v.depth_16ths > 0
             AND x.words ~* '(partition\\s+\\d+\\s*[×x]\\s*\\d+|\\d+\\s*[×x]\\s*\\d+\\s*cells?)')
    AND NOT EXISTS (SELECT 1 FROM spec_components pc WHERE pc.spec_version_id = v.id)), false)`;

/** 2 when it is joined from two sheets. */
export const SLEEVES_PER_BOX = "greatest(coalesce(v.inner_pieces, 1), 1)";

/**
 * One a sleeve, or one for the die's whole number out when the inner is bought at the outer's sheet
 * size and cut after laminating (`innerNumberOut`, the same rule); 0 for a job not laminated.
 */
export const INNER_SLEEVE_SHEETS = `(CASE WHEN coalesce(v.inner_sleeve, false) THEN
    ceil(w.quantity * ${SLEEVES_PER_BOX}
         / CASE WHEN v.die_cut AND v.inner_blank_width_16ths > 0
                 AND v.inner_blank_width_16ths = v.sheet_deckle_16ths
                 AND v.inner_blank_length_16ths = v.sheet_chop_16ths
                THEN greatest(v.number_out_deckle * v.number_out_chop, 1) ELSE 1 END)
  ELSE 0 END)`;

/** A blank of its own (OrderlineBOX `dimwidth2`). */
export const HAS_SECOND_COMPONENT = `(coalesce(v.blank2_width_16ths, 0) > 0
    AND coalesce(v.blank2_length_16ths, 0) > 0)`;

/**
 * Sixteenths: its own sheet when the item records one (Trello card 121), else its blank times its
 * number out, no trim. Migration 20270209182215 indexes these very expressions.
 */
export const SECOND_SHEET_DECKLE = `(CASE WHEN v.sheet2_deckle_16ths > 0 THEN v.sheet2_deckle_16ths
          ELSE v.blank2_width_16ths * v.number_out_deckle2 END)`;
export const SECOND_SHEET_CHOP = `(CASE WHEN v.sheet2_chop_16ths > 0 THEN v.sheet2_chop_16ths
          ELSE v.blank2_length_16ths * v.number_out_chop2 END)`;

/** As `SECOND_SHEET_DECKLE` and `SECOND_SHEET_CHOP` read it. */
export const secondSheetOf = (v: {
  readonly blank2Width16ths: number;
  readonly blank2Length16ths: number;
  readonly numberOutDeckle2: number;
  readonly numberOutChop2: number;
  readonly sheet2Deckle16ths: number;
  readonly sheet2Chop16ths: number;
}) =>
  v.sheet2Deckle16ths > 0 && v.sheet2Chop16ths > 0
    ? { deckle16ths: v.sheet2Deckle16ths, chop16ths: v.sheet2Chop16ths }
    : {
        deckle16ths: v.blank2Width16ths * v.numberOutDeckle2,
        chop16ths: v.blank2Length16ths * v.numberOutChop2,
      };

/** Square sixteenths; 0 when not known. */
export const BOX_BLANK_AREA = `(coalesce(v.blank_width_16ths * v.blank_length_16ths, 0)
      * ${PIECES_PER_BOX}
    + coalesce(v.blank2_width_16ths * v.blank2_length_16ths, 0) * ${PIECES2_PER_BOX})`;

/**
 * Its quantity times the component's pieces a box over its own number up, rounded up, no overs; 0
 * with no second component.
 */
export const SECOND_COMPONENT_SHEETS = `(CASE WHEN ${HAS_SECOND_COMPONENT} THEN
    ceil(w.quantity * ${PIECES2_PER_BOX}
         / greatest(v.number_out_deckle2 * v.number_out_chop2, 1))
  ELSE 0 END)`;
