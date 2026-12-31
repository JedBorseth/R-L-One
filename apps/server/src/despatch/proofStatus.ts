import { cameBackSql } from "../transport/stopDeliveries.ts";

/**
 * Where the signed proof of delivery of BOL `d` stands (`ProofStatus`): the one definition behind
 * the queue, the BOL list's filter and its column. A load that was refused or came back undelivered
 * was received by nobody, so nothing is missing.
 */
export const PROOF_STATUS = `
  CASE WHEN d.status <> 'confirmed' THEN 'not_needed'
       WHEN EXISTS (SELECT 1 FROM despatch_proofs psp WHERE psp.despatch_no = d.despatch_no)
         THEN 'uploaded'
       WHEN d.proof_on_file_at IS NOT NULL THEN 'on_file'
       WHEN EXISTS (SELECT 1 FROM stop_deliveries pss
                    WHERE pss.despatch_no = d.despatch_no AND pss.outcome = 'refused')
         OR EXISTS (SELECT 1 FROM ${cameBackSql("d.despatch_no")} pcb)
         THEN 'not_needed'
       ELSE 'missing' END`;

/** BOL `d` still wants its signed proof of delivery. */
export const PROOF_MISSING = `(${PROOF_STATUS} = 'missing')`;
