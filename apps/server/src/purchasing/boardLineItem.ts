/**
 * The customer's item a board sheet line is bought for, whose disguised code goes after the PO
 * number on the supplier's copy (Trello card 120, packages/domain/src/PoItemCode.ts), as plain
 * SQL over the line `l`, its part `pt` and its PO (`po` names the PO's alias): its sales order
 * line's item, else its job's, else, on a line with neither, the item of the PO's sales order
 * when every live line of that order is for the same item. Null for stock sheets, rolls and
 * every line of other POs.
 */
export const boardLineItemNo = (
  po: string,
) => `(CASE WHEN ${po}.type = 'board' AND pt.kind = 'board'
  THEN coalesce(
    (SELECT bis.item_no FROM sales_order_lines bix
     JOIN parts bip ON bip.id = bix.part_id
     JOIN spec_versions biv ON biv.id = bip.spec_version_id
     JOIN specs bis ON bis.id = biv.spec_id
     WHERE bix.id = l.sales_order_line_id),
    (SELECT bis.item_no FROM works_orders bix
     JOIN parts bip ON bip.id = bix.part_id
     JOIN spec_versions biv ON biv.id = bip.spec_version_id
     JOIN specs bis ON bis.id = biv.spec_id
     WHERE bix.wo_no = l.works_order_no),
    (SELECT min(bis.item_no) FROM sales_order_lines bix
     JOIN parts bip ON bip.id = bix.part_id
     JOIN spec_versions biv ON biv.id = bip.spec_version_id
     JOIN specs bis ON bis.id = biv.spec_id
     WHERE bix.order_no = ${po}.sales_order_no AND bix.status <> 'cancelled'
       AND l.sales_order_line_id IS NULL AND l.works_order_no IS NULL
     HAVING count(DISTINCT bis.id) = 1)) END)`;
