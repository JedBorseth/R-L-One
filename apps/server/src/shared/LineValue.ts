/**
 * SQL fragments for what a sales order line is worth. `l` is the alias of a
 * `sales_order_lines` row.
 */

/** Whether price unit `code` is a lot: one sum whatever the quantity (per-value 0). */
export const IS_LOT_UNIT = (code: string) => `
  EXISTS (SELECT 1 FROM reference_codes u
          WHERE u.kind = 'unit' AND u.code = ${code}
            AND (u.attributes->>'perValue')::numeric = 0)`;

/** The line's value, to the cent (`priced_value`). */
export const LINE_VALUE = (l = "l") =>
  `round(priced_value(${l}.quantity, ${l}.price, ${l}.price_unit_code), 2)`;

/**
 * The value of `qty` of the line still to ship: its share of the line's value by quantity.
 * A lot price is billed whole on the line's first despatch (docs/orderline-departures.md,
 * "Lot prices"), so a lot line is worth all of its value until anything ships, then nothing.
 */
export const VALUE_TO_SHIP = (qty: string, l = "l") => `
  (CASE WHEN ${l}.quantity <= 0 THEN 0
        WHEN ${IS_LOT_UNIT(`${l}.price_unit_code`)}
          THEN CASE WHEN ${l}.despatched_qty > 0 OR (${qty}) <= 0 THEN 0 ELSE ${LINE_VALUE(l)} END
        ELSE ${LINE_VALUE(l)} * (${qty}) / ${l}.quantity END)`;

/** The value of what is left to ship on the line. */
export const OUTSTANDING_VALUE = (l = "l") =>
  VALUE_TO_SHIP(`greatest(${l}.quantity - ${l}.despatched_qty, 0)`, l);
