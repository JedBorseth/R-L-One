import { isHouseAccount } from "../shared/houseAccount.ts";

/**
 * The stock category (`stockCategories`, the Stock tabs) of part `p`: the one place it is
 * worked out. Overrun is not here: it is a pallet's (`OVERRUN_PALLET`), so a finished part
 * may have stock in both its own category and overrun. A finished part of the house account
 * (RL's own generic boxes, any customer may order them) is finish stock; any other finished
 * part is its customer's own product.
 */
export const PART_CATEGORY = `(CASE
    WHEN p.kind = 'board' AND p.is_trim THEN 'trim'
    WHEN p.kind = 'board' AND p.is_stock_board THEN 'stockSheets'
    WHEN p.kind = 'board' THEN 'customSheets'
    WHEN p.kind = 'roll' THEN 'rolls'
    WHEN p.kind = 'finished' AND ${isHouseAccount("p.customer_code")} THEN 'finishedStock'
    WHEN p.kind = 'finished' THEN 'finished'
    WHEN EXISTS (SELECT 1 FROM ink_parts ik WHERE ik.part_id = p.id) THEN 'ink'
    ELSE 'other' END)`;

/**
 * Pallet `pl` holds overrun: a completed job's leftover finished goods released to stock, or
 * part of such a pallet split off it.
 */
export const OVERRUN_PALLET = `EXISTS (SELECT 1 FROM job_leftovers jl
    WHERE jl.pallet_id IN (pl.id, pl.split_from) AND jl.disposition = 'stock')`;
