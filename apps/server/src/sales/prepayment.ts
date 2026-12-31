/**
 * Orders paid for before they ship (docs/sales.md, "Prepayment"): the one definition behind the
 * order page's banner, the order book's filter, the queue, the shipping list and the check that
 * refuses the BOL. `order_prepays` (whether the customer pays first) and `order_payment_asked`
 * (how much) are database functions, since an invoice's terms go by the first as well.
 */

const LIVE = (o: string) => `op.order_no = ${o}.order_no AND op.removed_at IS NULL`;

/**
 * Whether open order `o` waits for its customer's payment, so nothing on it ships: nothing is
 * paid, or less than was asked, and nobody let it ship anyway. Cash is rounded to the nickel.
 */
export const PREPAYMENT_DUE = (o: string) => `(
  ${o}.status = 'open' AND order_prepays(${o}.order_no, ${o}.customer_code)
  AND NOT EXISTS (SELECT 1 FROM order_payments op WHERE ${LIVE(o)} AND op.releases)
  AND coalesce((SELECT sum(op.amount) FROM order_payments op WHERE ${LIVE(o)})
               < order_payment_asked(${o}.order_no) - 0.05, true))`;

/** Whether order `o` waits still with some of it paid. */
export const PART_PAID = (o: string) => `(
  EXISTS (SELECT 1 FROM order_payments op WHERE ${LIVE(o)}) AND ${PREPAYMENT_DUE(o)})`;

/** `SalesOrder.prepayment` of order `o`: null when it is not prepaid and nothing was paid ahead. */
export const PREPAYMENT_JSON = (o: string) => `(
  SELECT CASE WHEN r.required OR json_array_length(r.payments) > 0 THEN json_build_object(
           'required', r.required, 'due', ${PREPAYMENT_DUE(o)},
           'asked', order_payment_asked(${o}.order_no)::float8,
           'paid', (SELECT coalesce(sum(op.amount), 0)::float8 FROM order_payments op
                    WHERE ${LIVE(o)}),
           'payments', r.payments) END
  FROM (SELECT ${o}.status <> 'cancelled' AND order_prepays(${o}.order_no, ${o}.customer_code)
                 AS required,
               (SELECT coalesce(json_agg(json_build_object(
                         'id', op.id, 'receivedOn', op.received_on::text,
                         'amount', op.amount::float8, 'releases', op.releases,
                         'reference', op.reference, 'note', op.note,
                         'recordedAt', op.created_at,
                         'recordedBy', (SELECT coalesce(nullif(pu.name, ''), pu.email)
                                        FROM auth_user pu WHERE pu.id = op.created_by))
                       ORDER BY op.received_on, op.id), '[]'::json)
                FROM order_payments op WHERE ${LIVE(o)}) AS payments) r)`;
