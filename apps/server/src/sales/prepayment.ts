/**
 * Orders paid for before they ship (docs/sales.md, "Prepayment"): the one definition behind the
 * order page's banner, the order book's filter, the queue, the shipping list and the check that
 * refuses the BOL.
 */

/**
 * Whether order `o` is one its customer pays for first: a pro forma account's every order, or one
 * of its first few (`prepay_orders`).
 * Cancelled orders don't count towards the first few.
 */
export const PREPAYS = (o: string) => `EXISTS (
  SELECT 1 FROM customers pc
  WHERE pc.code = ${o}.customer_code
    AND pc.credit_status = 'pro_forma'
    AND (pc.prepay_orders IS NULL
         OR (SELECT count(*) FROM sales_orders po
             WHERE po.customer_code = pc.code AND po.status <> 'cancelled'
               AND po.order_no < ${o}.order_no) < pc.prepay_orders))`;

/** Whether open order `o` waits for its customer's payment, so nothing on it ships. */
export const PREPAYMENT_DUE = (o: string) => `(
  ${o}.status = 'open' AND ${PREPAYS(o)}
  AND NOT EXISTS (SELECT 1 FROM order_payments op
                  WHERE op.order_no = ${o}.order_no AND op.removed_at IS NULL))`;

/** `SalesOrder.prepayment` of order `o`: null when it is not prepaid and nothing was paid ahead. */
export const PREPAYMENT_JSON = (o: string) => `(
  SELECT CASE WHEN r.required OR json_array_length(r.payments) > 0 THEN json_build_object(
           'required', r.required, 'due', ${PREPAYMENT_DUE(o)}, 'payments', r.payments) END
  FROM (SELECT ${o}.status <> 'cancelled' AND ${PREPAYS(o)} AS required,
               (SELECT coalesce(json_agg(json_build_object(
                         'id', op.id, 'receivedOn', op.received_on::text,
                         'amount', op.amount::float8, 'reference', op.reference, 'note', op.note,
                         'recordedAt', op.created_at,
                         'recordedBy', (SELECT coalesce(nullif(pu.name, ''), pu.email)
                                        FROM auth_user pu WHERE pu.id = op.created_by))
                       ORDER BY op.received_on, op.id), '[]'::json)
                FROM order_payments op
                WHERE op.order_no = ${o}.order_no AND op.removed_at IS NULL) AS payments) r)`;
