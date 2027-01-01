/*
 * What has come back of the goods a BOL shipped, and what they cost when they left. A return on the
 * BOL and a credit note's "Did the goods come back?" both go by these, so no box comes back twice.
 */

/**
 * SQL: how many of BOL line `dl` (an alias of `despatch_lines`) credit notes took back themselves,
 * into stock or to scrap. Not one linked to a return of the line: the return counts those.
 * `exceptCredit` (SQL, an invoice id) leaves out one credit note, the one being amended.
 */
export const BACK_ON_CREDITS = (dl: string, exceptCredit = "NULL::integer") => `
  coalesce((SELECT sum(gcl.quantity)
            FROM invoice_lines gbl
            JOIN invoice_lines gcl ON gcl.credited_line_id = gbl.id
            JOIN invoices gcn ON gcn.id = gcl.invoice_id
            WHERE gbl.despatch_line_id = ${dl}.id AND NOT gbl.is_charge AND NOT gcl.price_credit
              AND gcn.status <> 'void' AND gcn.goods_back IN ('restocked', 'scrapped')
              AND gcn.id IS DISTINCT FROM ${exceptCredit}
              AND NOT EXISTS (SELECT 1 FROM customer_returns glr
                              JOIN customer_return_lines gll ON gll.return_id = glr.id
                              WHERE glr.credit_note_id = gcn.id AND glr.cancelled_at IS NULL
                                AND gll.despatch_line_id = ${dl}.id)), 0)`;

/** SQL: how many of BOL line `dl` have come back, on returns and on credit notes. */
export const CAME_BACK = (dl: string, exceptCredit = "NULL::integer") => `(
  coalesce((SELECT sum(grl.quantity) FROM customer_return_lines grl
            JOIN customer_returns gr ON gr.id = grl.return_id
            WHERE grl.despatch_line_id = ${dl}.id AND gr.cancelled_at IS NULL), 0)
  + ${BACK_ON_CREDITS(dl, exceptCredit)})`;

/**
 * SQL: what one of BOL line `dl`'s goods cost when it went out: its pallets' cost, else (a
 * drop-shipped line) the cost on its invoice line. Null when neither says.
 */
export const COST_SHIPPED = (dl: string) => `coalesce(
  (SELECT sum(cdp.quantity * cp.unit_cost) / nullif(sum(cdp.quantity), 0)
   FROM despatch_pallets cdp JOIN pallets cp ON cp.id = cdp.pallet_id
   WHERE cdp.despatch_line_id = ${dl}.id),
  (SELECT max(cil.cost_price) FROM invoice_lines cil
   WHERE cil.despatch_line_id = ${dl}.id AND NOT cil.is_charge))`;

/** A cost as a pallet keeps it. */
export const palletCost = (cost: number) => Math.round(cost * 1e8) / 1e8;
