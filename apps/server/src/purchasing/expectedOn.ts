/**
 * The day PO line `<alias>` is expected, as Expected deliveries gives it (`ExpectedDeliveries`):
 * the ETA the office set from what the supplier said, else the day of the trip of ours that
 * fetches it, else its due date. The due date itself is locked once the PO is sent, so everything
 * that asks "when will it be here?" or "is it late?" reads this.
 */
export const EXPECTED_ON = (alias: string) => `coalesce(
  (SELECT eta.eta_on FROM po_line_etas eta WHERE eta.po_line_id = ${alias}.id),
  (SELECT ect.trip_date FROM trip_collections etc JOIN trips ect ON ect.trip_no = etc.trip_no
   WHERE etc.purchase_order_line_id = ${alias}.id
   ORDER BY etc.collected_qty IS NULL DESC, ect.trip_date DESC, ect.trip_no DESC LIMIT 1),
  ${alias}.due_on)`;
