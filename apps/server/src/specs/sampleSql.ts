/**
 * How far making sample `sa` has got, from its job `w` that is not cancelled (domain
 * `SpecSampleMaking`).
 */
export const SAMPLE_MAKING = `CASE
  WHEN sa.sent_on IS NOT NULL THEN 'sent'
  WHEN w.status = 'complete' THEN 'made'
  WHEN w.wo_no IS NOT NULL THEN 'being_made'
  WHEN sa.status = 'pending' THEN 'to_make' END`;
