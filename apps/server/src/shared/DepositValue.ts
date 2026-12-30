/**
 * What a deposit (an `invoices` row with a `deposit_order_no`) has been used for and has left
 * (docs/departures.md, "Deposits"). Nothing is stored: an invoice voided, or a shipment
 * cancelled, gives back what it took off by no longer counting.
 *
 * Every change locks the deposit's invoice (`FOR UPDATE`) and then reads what is left in a
 * statement of its own, so two invoices can't both take the same money.
 */

const used = (id: string, column: "goods_value" | "tax_value") => `
  coalesce((SELECT -sum(ul.${column}) FROM invoice_lines ul
            JOIN invoices ui ON ui.id = ul.invoice_id
            WHERE ul.deposit_invoice_id = ${id} AND ui.status <> 'void'), 0)`;
const credited = (id: string, column: "goods_total" | "tax_total") => `
  coalesce((SELECT sum(cn.${column}) FROM invoices cn
            WHERE cn.credited_invoice_id = ${id} AND cn.status <> 'void'), 0)`;

/** What invoices not void have taken off the deposit invoice `id`, before tax. */
export const DEPOSIT_USED = (id: string) => `(${used(id, "goods_value")})`;
/** The tax they took off with it. */
export const DEPOSIT_USED_TAX = (id: string) => `(${used(id, "tax_value")})`;
/** What credit notes not void gave back of it, before tax. */
export const DEPOSIT_CREDITED = (id: string) => `(${credited(id, "goods_total")})`;

/** What is left of the deposit `d` (an `invoices` alias) to take off, before tax. */
export const DEPOSIT_LEFT = (d: string) =>
  `(${d}.goods_total - ${used(`${d}.id`, "goods_value")} - ${credited(`${d}.id`, "goods_total")})`;
/** The tax left with it. */
export const DEPOSIT_LEFT_TAX = (d: string) =>
  `(${d}.tax_total - ${used(`${d}.id`, "tax_value")} - ${credited(`${d}.id`, "tax_total")})`;
