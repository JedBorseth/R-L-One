/** BOL `d` is a customer pickup packed and waiting: marked ready, and not collected yet. */
export const PICKUP_WAITING = `(d.status = 'confirmed' AND d.delivery_method = 'pickup'
  AND d.ready_for_pickup_at IS NOT NULL AND d.proof_on_file_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM stop_deliveries sd WHERE sd.despatch_no = d.despatch_no)
  AND NOT EXISTS (SELECT 1 FROM despatch_proofs pp WHERE pp.despatch_no = d.despatch_no))`;
