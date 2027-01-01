/**
 * What a cancelled BOL leaves behind. Its pallet rows and its stock movements stay on file, and
 * the goods are back where they were: a check that asks whether a pallet has shipped, or been
 * touched, must look past them, or cancelling the BOL never lets anything go on.
 */

/** Pallet `pallet` (a `pallets` alias) is on a BOL that stands. */
export const ON_LIVE_BOL = (pallet: string) => `EXISTS (
  SELECT 1 FROM despatch_pallets lbp
  JOIN despatch_lines lbl ON lbl.id = lbp.despatch_line_id
  JOIN despatch_notes lbn ON lbn.despatch_no = lbl.despatch_no
  WHERE lbp.pallet_id = ${pallet}.id AND lbn.status <> 'cancelled')`;

/** Goods left on pallet `pallet`: on a BOL that stands, or a manual invoice not void. */
export const HAS_SHIPPED = (pallet: string) => `(${ON_LIVE_BOL(pallet)} OR EXISTS (
  SELECT 1 FROM invoice_line_pallets lip
  JOIN invoice_lines lil ON lil.id = lip.invoice_line_id
  JOIN invoices li ON li.id = lil.invoice_id
  WHERE lip.pallet_id = ${pallet}.id AND li.type <> 'credit_note' AND li.status <> 'void'))`;

/**
 * Stock movement `movement` is a cancelled BOL's: it took the goods, put them back, or let go and
 * held again what was made over the order (`DespatchService`).
 */
export const BY_CANCELLED_BOL = (movement: string) => `(
  ${movement}.type IN ('despatch_issue', 'adjustment', 'allocation')
  AND EXISTS (
    SELECT 1 FROM despatch_notes cbn
    WHERE cbn.status = 'cancelled' AND cbn.despatch_no =
      substring(${movement}.reference from '^(?:Cancel )?BOL ([0-9]{1,9})(?:$|:)')::integer))`;
