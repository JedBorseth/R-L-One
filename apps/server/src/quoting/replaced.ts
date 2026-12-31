/**
 * Quote `f` has gone to the customer. A requote replaces the version before it from then on; until
 * then the customer holds the old one, which can still be won, lost or converted.
 */
export const wentOutSql = (f: string) =>
  `(${f}.sent_at IS NOT NULL OR ${f}.status IN ('sent', 'won'))`;

/** A newer version of quote `q` has gone to the customer. */
export const replacedSql = (q: string) =>
  `EXISTS (SELECT 1 FROM quotes nq WHERE nq.requote_of_id = ${q}.id AND ${wentOutSql("nq")})`;
