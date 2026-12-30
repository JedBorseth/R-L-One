/**
 * The special instructions of the orders `orderNos` (a subquery giving `order_no`s) as a JSON
 * array of `OrderInstructions`, lowest order first; an order with none is left out.
 */
export const orderInstructionsSql = (orderNos: string): string => `
  coalesce((SELECT json_agg(json_build_object('orderNo', io.order_no,
                                              'text', btrim(io.special_instructions))
                            ORDER BY io.order_no)
            FROM sales_orders io
            WHERE io.special_instructions ~ '\\S' AND io.order_no IN (${orderNos})),
           '[]'::json)`;

/** The orders on BOL `despatchNo` (an SQL expression), for `orderInstructionsSql`. */
export const ordersOnBol = (despatchNo: string): string => `
  SELECT isol.order_no FROM despatch_lines idl
  JOIN sales_order_lines isol ON isol.id = idl.sales_order_line_id
  WHERE idl.despatch_no = ${despatchNo}`;
