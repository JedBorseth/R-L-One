/**
 * A finished part is created the first time something is made or sold to its spec version:
 * with its first order, or when a sample of it is made (`specs/SampleJobs.ts`). A part that only
 * samples have used does not count as ordered: changing its version asks for no reason, and it opens
 * nothing that waits for approval.
 */

/**
 * Part `<part>` exists only because samples of it were made. One that has taken stock from
 * another part (`FROM <part>` in the stock audit: an older version's stock, or a stock
 * transfer) holds goods to sell, so it no longer counts as made for samples only.
 */
export const SAMPLE_ONLY_PART = (part: string) => `(
  EXISTS (SELECT 1 FROM works_orders sj
          WHERE sj.part_id = ${part}.id AND sj.spec_sample_id IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM works_orders oj
                  WHERE oj.part_id = ${part}.id AND oj.spec_sample_id IS NULL)
  AND NOT EXISTS (SELECT 1 FROM sales_order_lines ol WHERE ol.part_id = ${part}.id)
  AND NOT EXISTS (SELECT 1 FROM purchase_order_lines bl WHERE bl.part_id = ${part}.id)
  AND NOT EXISTS (SELECT 1 FROM stock_movements tm
                  WHERE tm.part_id = ${part}.id AND tm.type = 'transfer_in'
                    AND tm.reference LIKE 'FROM %'))`;

/** Spec version `<version>` has been ordered: it has a finished part used for more than samples. */
export const VERSION_ORDERED = (version: string) => `EXISTS (
  SELECT 1 FROM parts vp
  WHERE vp.spec_version_id = ${version}.id AND NOT ${SAMPLE_ONLY_PART("vp")})`;
