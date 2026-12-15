/**
 * The acknowledgement of order `alias` (a `sales_orders` row) was marked sent and the order no
 * longer matches it: what it prints now (`order_ack_digest`) differs from what was sent
 * (`ack_sent_digest`). False when it was never sent.
 */
export const ACK_CHANGED = (alias: string) =>
  `(${alias}.ack_sent_at IS NOT NULL
    AND ${alias}.ack_sent_digest IS DISTINCT FROM order_ack_digest(${alias}.order_no))`;
