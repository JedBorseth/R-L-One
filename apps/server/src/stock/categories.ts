/**
 * The stock category (`stockCategories`, the Stock tabs) of part `p`: the one place it is
 * worked out. Overrun is not here: it is a pallet's (`OVERRUN_PALLET`), so a finished part
 * may have stock in both its own category and overrun.
 *
 * To split finished goods into stock the company holds and customers' own product, add the
 * new literal to `stockCategories` and a `WHEN` for it before the `finished` one.
 */
export const PART_CATEGORY = `(CASE
    WHEN p.kind = 'board' AND p.is_trim THEN 'trim'
    WHEN p.kind = 'board' AND p.is_stock_board THEN 'stockSheets'
    WHEN p.kind = 'board' THEN 'customSheets'
    WHEN p.kind = 'roll' THEN 'rolls'
    WHEN p.kind = 'finished' THEN 'finished'
    ELSE 'other' END)`;

/** Pallet `pl` holds overrun: a completed job's leftover finished goods released to stock. */
export const OVERRUN_PALLET = `EXISTS (SELECT 1 FROM job_leftovers jl
    WHERE jl.pallet_id = pl.id AND jl.disposition = 'stock')`;
